import { type PropsWithChildren, useEffect, useState } from 'react';
import { getSession, isConnectivityFailure, MobileAccessError, subscribeToSessionChange } from '../auth/session';
import { getOfflineDatabase } from './database';
import { completeDeliveryTrip, startDeliveryTrip, reportTripIncident, getTripDetails, prepareProofOfDelivery, prepareTransferProof, submitProofOfDelivery, submitTransferProof, uploadPODAttachment, type TransferProof } from '../features/trips/api';
import { createMaterialRequest } from '../features/requests/api';
import type { DeliveryTrip, ProofOfDeliveryDraft } from '../features/trips/types';
import { useConnectivity } from './connectivity';
import { readPODPhotoBase64, removePODPhoto } from './files';
import {
  getOfflineOperation,
  getEarlierTripOperation,
  getPendingOfflineOperations,
  type OfflineOperation,
  updateOfflineOperation,
} from './outbox';
import { cacheSynchronizedTrip } from './trip_repository';
import { getCachedValue, getOfflineScope, setCachedValue } from './cache';
import { acknowledgeOperation } from './acknowledgement';
import { beginSyncActivity } from './sync_activity';
import { subscribeToOfflineWorkspace } from '../auth/offline_workspace';
import type { EvidencePhoto, ServerEvidence } from '../features/evidence/types';
import { removeEvidencePhotos } from './evidence';
import { mergeEvidenceRows, uploadEvidencePhotos } from './evidence_upload';

export class DeferredSyncError extends Error {}
export type OfflineActionPayload = { tripName: string; occurredAt?: string; payload?: Record<string, unknown>; photoUri?: string; photoFilename?: string; evidencePhotos?: EvidencePhoto[] };

export type OfflineTransportPODPayload = {
  history?: { party?: string; reference?: string; proofType?: string; items?: { item_code: string; item_name?: string; uom?: string; ordered_qty?: number }[] };
  evidencePhotos?: EvidencePhoto[];
  uploadedEvidence?: ServerEvidence[];
  tripName: string;
  stopName: string;
  taskName: string;
  proof: Record<string, unknown>;
  signatureSvg?: string | null;
  photoUri?: string | null;
  photoFilename?: string | null;
  serverPodName?: string | null;
};

export type OfflinePODPayload = {
  history?: { party?: string; reference?: string; proofType?: string; items?: { item_code: string; item_name?: string; uom?: string; ordered_qty?: number }[] };
  submissionPayload?: ProofOfDeliveryDraft;
  evidencePhotos?: EvidencePhoto[];
  uploadedEvidence?: ServerEvidence[];
  tripName: string;
  stopName: string;
  pod: ProofOfDeliveryDraft;
  signatureSvg?: string | null;
  photoUri?: string | null;
  photoFilename?: string | null;
  serverPodName?: string | null;
};

const listeners = new Set<() => void>();
let syncPromise: Promise<void> | null = null;
const activeOperations = new Map<string, ReturnType<typeof synchronizeOperation>>();

export function requestOfflineSync() {
  for (const listener of listeners) listener();
}

export function OfflineSyncProvider({ children }: PropsWithChildren) {
  const { isOffline } = useConnectivity();
  const [requestVersion, setRequestVersion] = useState(0);

  useEffect(() => {
    const listener = () => setRequestVersion((current) => current + 1);
    listeners.add(listener);
    const unsubscribe = subscribeToSessionChange(listener);
    const unlockChange = subscribeToOfflineWorkspace(listener);
    return () => { listeners.delete(listener); unsubscribe(); unlockChange(); };
  }, []);

  useEffect(() => {
    if (!isOffline) void synchronizePendingOperations().catch(() => undefined);
  }, [isOffline, requestVersion]);

  return children;
}

export async function synchronizePendingOperations() {
  if (syncPromise) return syncPromise;
  syncPromise = runSynchronization().finally(() => { syncPromise = null; });
  return syncPromise;
}

export async function synchronizeOfflineOperation(operationId: string) {
  const running = activeOperations.get(operationId);
  if (running) return running;
  const pending = loadAndSynchronizeOperation(operationId);
  activeOperations.set(operationId, pending);
  try { return await pending; }
  finally { if (activeOperations.get(operationId) === pending) activeOperations.delete(operationId); }
}

async function loadAndSynchronizeOperation(operationId: string) {
  const operation = await getOfflineOperation(operationId);
  if (!operation) throw new Error('The saved offline operation could not be found.');
  return synchronizeOperation(operation);
}

async function runSynchronization() {
  // Local unlocking never authorizes network writes or restores an expired SID.
  if (!await getSession()) return;
  const attempted = new Set<string>();
  while (true) {
    const operations = await getPendingOfflineOperations(100, [...attempted]);
    if (!operations.length) return;
    for (const operation of operations) {
      attempted.add(operation.operationId);
      try {
        await synchronizeOfflineOperation(operation.operationId);
      } catch (error) {
        if (isConnectivityFailure(error) || error instanceof MobileAccessError) return;
      }
    }
  }
}

async function synchronizeOperation(operation: OfflineOperation) {
  const scope = await getOfflineScope();
  if (!scope) throw new MobileAccessError('expired', 'Please sign in again to sync saved work.');
  if (operation.scope !== scope) throw new MobileAccessError('expired', 'This saved operation belongs to another account or site.');
  if (operation.status === 'Completed') throw new Error('This operation is already synchronized.');
  let earlier = await getEarlierTripOperation(operation);
  while (earlier) {
    if (earlier.status === 'Needs Attention') throw new DeferredSyncError('An earlier action for this trip needs attention in Sync Center.');
    try { await synchronizeOfflineOperation(earlier.operationId); }
    catch (error) {
      if (isConnectivityFailure(error) || error instanceof MobileAccessError) throw error;
      throw new DeferredSyncError('Waiting for an earlier action on this trip. Review Sync Center.');
    }
    earlier = await getEarlierTripOperation(operation);
  }
  if (await getOfflineScope() !== operation.scope) throw new MobileAccessError('expired', 'Sign in to the original account to synchronize this work.');
  const finishSync = beginSyncActivity(scope, 'upload');
  try {
  await updateOfflineOperation(operation.operationId, {
    status: 'Syncing',
    lastError: null,
    incrementAttempts: true,
  }, scope);
  try {
    if (['start_trip', 'complete_trip', 'report_incident', 'create_material_request'].includes(operation.operationType)) {
      return await synchronizeDriverAction(operation as OfflineOperation<OfflineActionPayload>);
    }
    if (operation.operationType === 'submit_pod') {
      return await synchronizePOD(operation as OfflineOperation<OfflinePODPayload>);
    }
    if (operation.operationType === 'submit_transport_pod') {
      return await synchronizeTransportPOD(operation as OfflineOperation<OfflineTransportPODPayload>);
    }
    throw new Error(`Unsupported offline operation: ${operation.operationType}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Synchronization failed.';
    if (error instanceof MobileAccessError) {
      // Authentication may already have cleared the active session. Use only
      // the captured owner scope to pause this operation without losing it.
      const database = await getOfflineDatabase();
      await database.runAsync(
        "UPDATE offline_outbox SET status = 'Pending', last_error = ?, updated_at = ? WHERE scope = ? AND operation_id = ? AND status = 'Syncing'",
        message, new Date().toISOString(), scope, operation.operationId,
      );
      throw error;
    }
    await updateOfflineOperation(operation.operationId, {
      status: isConnectivityFailure(error) ? 'Failed' : 'Needs Attention',
      lastError: message,
    }, scope);
    throw error;
  }
  } finally {
    finishSync();
  }
}

async function synchronizeDriverAction(operation: OfflineOperation<OfflineActionPayload>) {
  const { tripName, occurredAt, payload = {}, photoUri, photoFilename } = operation.payload;
  let data = operation.operationType === 'report_incident' && photoUri && photoFilename
    ? { ...payload, attachment: { filename: photoFilename, content: await readPODPhotoBase64(photoUri), content_encoding: 'base64' } }
    : payload;
  if (operation.operationType === 'report_incident' && operation.payload.evidencePhotos?.length) {
    const attachments = [];
    for (const photo of operation.payload.evidencePhotos) attachments.push({
      evidence_id: photo.id, filename: photo.filename, content: await readPODPhotoBase64(photo.uri),
      content_encoding: 'base64', source: photo.source, caption: photo.caption || '',
    });
    data = { ...payload, attachments };
  }
  let response: Record<string, unknown>;
  if (operation.operationType === 'start_trip') response = await startDeliveryTrip(tripName, operation.operationId, occurredAt, operation.scope);
  else if (operation.operationType === 'complete_trip') response = await completeDeliveryTrip(tripName, operation.operationId, occurredAt || operation.createdAt, operation.scope);
  else if (operation.operationType === 'report_incident') response = await reportTripIncident(tripName, { ...data, request_id: operation.operationId }, operation.scope);
  else response = await createMaterialRequest(tripName, { ...payload, request_id: operation.operationId }, operation.scope);
  // Acknowledgement must survive lease expiry and failed follow-up downloads.
  await acknowledgeOperation(operation, response);
  try { removePODPhoto(photoUri); } catch { /* Accepted evidence is already attached on the server. */ }
  removeEvidencePhotos(operation.payload.evidencePhotos || []);
  if (await getOfflineScope() === operation.scope) {
    try { await cacheSynchronizedTrip((await getTripDetails(tripName, operation.scope)).trip); }
    catch { /* Server acceptance is final; refresh must never recreate an action. */ }
  }
  return { server_result: response };
}

async function synchronizeTransportPOD(operation: OfflineOperation<OfflineTransportPODPayload>) {
  let payload = operation.payload;
  const cached = await getCachedValue<{ trip: DeliveryTrip }>('delivery-trip', payload.tripName);
  let trip = cached?.value.trip || (await getTripDetails(payload.tripName, operation.scope)).trip;
  if (payload.signatureSvg || payload.photoUri || payload.evidencePhotos?.length) {
    // Only persist a draft when uploading evidence, never merely by viewing a
    // stop. Retrying a submitted proof must not attempt another file upload.
    const prepared = await prepareTransferProof(payload.taskName, true, operation.scope);
    if (!prepared.name || prepared.task !== payload.taskName) throw new Error('The evidence draft does not match this task.');
    if (prepared.docstatus === 0) {
      payload = { ...payload, serverPodName: prepared.name };
      await updateOfflineOperation(operation.operationId, { payload }, operation.scope);
      if (payload.signatureSvg) await uploadPODAttachment(payload.tripName, payload.stopName, prepared.name, 'signature', payload.signatureSvg, `signature-${prepared.name}.svg`, 'text', operation.scope);
      if (payload.photoUri && payload.photoFilename) await uploadPODAttachment(payload.tripName, payload.stopName, prepared.name, 'delivery_photo', await readPODPhotoBase64(payload.photoUri), payload.photoFilename, 'base64', operation.scope);
      if (payload.evidencePhotos?.length) {
        const rows = await uploadEvidencePhotos(operation.scope, payload, prepared.name, async (uploadedEvidence) => {
          payload = { ...payload, uploadedEvidence };
          await updateOfflineOperation(operation.operationId, { payload }, operation.scope);
        });
        payload = { ...payload, proof: { ...payload.proof, evidence: mergeEvidenceRows((payload.proof.evidence || []) as ServerEvidence[], rows) } };
        await updateOfflineOperation(operation.operationId, { payload }, operation.scope);
      }
    }
  }
  const result = await submitTransferProof(payload.taskName, payload.proof, operation.scope);
  await acknowledgeOperation(operation, result, {
    ...trip,
    stops: trip.stops.map((stop) => ({ ...stop, tasks: stop.tasks?.map((task) =>
      task.name === payload.taskName ? { ...task, status: 'Proof Submitted', can_record_proof: false } : task) })),
  });
  try { removePODPhoto(payload.photoUri); } catch { /* Local cleanup must not reopen a posted handover. */ }
  removeEvidencePhotos(payload.evidencePhotos || []);
  if (await getOfflineScope() !== operation.scope) return { ...result, trip };
  // Posting has succeeded. A failed refresh must never turn it into another
  // handover or cause a new request ID to be generated.
  try {
    const cachedProof = await getCachedValue<TransferProof>('transport-proof', payload.taskName);
    if (cachedProof) {
      const submitted = payload.proof.items as Record<string, unknown>[];
      await setCachedValue('transport-proof', payload.taskName, {
        ...cachedProof.value, name: result.name, docstatus: 1, outcome: result.outcome,
        received_by: payload.proof.received_by, receiver_phone: payload.proof.receiver_phone, remarks: payload.proof.remarks,
        items: cachedProof.value.items.map((row) => {
          const actual = submitted.find((item) => item.source_row === row.source_row && (item.batch_no || '') === (row.batch_no || ''));
          return actual ? { ...row, ...actual, qty: actual.delivered_qty } : row;
        }),
      });
    }
    trip = (await getTripDetails(payload.tripName, operation.scope)).trip;
    await cacheSynchronizedTrip(trip);
    const confirmed = await prepareTransferProof(payload.taskName, false, operation.scope);
    await setCachedValue('transport-proof', payload.taskName, confirmed);
  } catch { /* The submitted proof will be refreshed on the next online visit. */ }
  return { ...result, trip };
}

async function synchronizePOD(operation: OfflineOperation<OfflinePODPayload>) {
  let payload = operation.payload;
  if (payload.submissionPayload) return submitQueuedCustomerPOD(operation, payload, payload.submissionPayload);
  let serverPOD = await prepareProofOfDelivery(payload.tripName, payload.stopName, operation.scope);
  if (payload.serverPodName && serverPOD.name !== payload.serverPodName) {
    throw new Error('The saved evidence belongs to a different Proof of Delivery. Review this action before retrying.');
  }

  if (!payload.serverPodName) {
    payload = { ...payload, serverPodName: serverPOD.name };
    await updateOfflineOperation(operation.operationId, { payload }, operation.scope);
  }

  let signature: string | undefined;
  let deliveryPhoto: string | undefined;
  const alreadySubmitted = serverPOD.docstatus === 1;
  const uploads = await Promise.all([
    payload.signatureSvg && !alreadySubmitted
      ? uploadPODAttachment(
          payload.tripName,
          payload.stopName,
          serverPOD.name,
          'signature',
          payload.signatureSvg,
          `signature-${serverPOD.name}.svg`,
          'text',
          operation.scope,
        )
      : null,
    payload.photoUri && payload.photoFilename && !alreadySubmitted
      ? readPODPhotoBase64(payload.photoUri).then((content) =>
          uploadPODAttachment(
            payload.tripName,
            payload.stopName,
            serverPOD.name,
            'delivery_photo',
            content,
            payload.photoFilename!,
            'base64', operation.scope,
          ),
        )
      : null,
  ]);
  signature = uploads[0]?.file_url;
  deliveryPhoto = uploads[1]?.file_url;
  let evidence = serverPOD.evidence || payload.pod.evidence || [];
  if (payload.evidencePhotos?.length && !alreadySubmitted) {
    const rows = await uploadEvidencePhotos(operation.scope, payload, serverPOD.name, async (uploadedEvidence) => {
      payload = { ...payload, uploadedEvidence };
      await updateOfflineOperation(operation.operationId, { payload }, operation.scope);
    });
    evidence = mergeEvidenceRows(evidence, rows);
  }

  const localItems = new Map(
    payload.pod.items.map((item) => [item.delivery_note_item || item.name, item]),
  );
  serverPOD = {
    ...serverPOD,
    ...payload.pod,
    name: serverPOD.name,
    request_id: operation.operationId,
    signature: signature || payload.pod.signature,
    delivery_photo: deliveryPhoto || payload.pod.delivery_photo,
    ...(payload.evidencePhotos?.length ? { evidence } : {}),
    items: serverPOD.items.map((serverItem) => {
      const local = localItems.get(serverItem.delivery_note_item || serverItem.name);
      return local ? { ...serverItem, ...local, name: serverItem.name } : serverItem;
    }),
  };

  // Keep the exact finalized body: a refreshed server document has a different
  // modified timestamp after submission and must not change a retry's hash.
  payload = { ...payload, submissionPayload: serverPOD };
  await updateOfflineOperation(operation.operationId, { payload }, operation.scope);
  return submitQueuedCustomerPOD(operation, payload, serverPOD);
}

async function submitQueuedCustomerPOD(
  operation: OfflineOperation<OfflinePODPayload>,
  payload: OfflinePODPayload,
  proof: ProofOfDeliveryDraft,
) {
  const result = await submitProofOfDelivery(payload.tripName, payload.stopName, proof, operation.scope);
  await acknowledgeOperation(operation, result);
  try {
    if (await getOfflineScope() === operation.scope) await cacheSynchronizedTrip(result.trip);
    removePODPhoto(payload.photoUri);
    removeEvidencePhotos(payload.evidencePhotos || []);
  } catch { /* Local refresh/cleanup must not turn an accepted POD into a retry. */ }
  return result;
}
