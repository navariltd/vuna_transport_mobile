import { getSession, isConnectivityFailure } from '../auth/session';
import { isOfflineNetwork } from '../auth/offline_workspace';
import { getDriverProofDetails, getDriverProofHistory } from '../features/proof-of-delivery/history_api';
import type { ProofHistoryDetail, ProofHistoryItem, ProofHistoryResult, ProofSummary, ServerProofRecord } from '../features/proof-of-delivery/history_types';
import type { ServerEvidence } from '../features/evidence/types';
import { getCachedValue, getOfflineScope, writeOfflineTransaction } from './cache';
import { getOfflineDatabase } from './database';
import { normalizeEvidencePhotos } from './evidence';
import { getOfflineOperation, type OfflineOperation } from './outbox';
import type { OfflinePODPayload, OfflineTransportPODPayload } from './sync';

type ProofPayload = (OfflinePODPayload | OfflineTransportPODPayload) & {
  server_result?: { name?: string; proof_of_delivery?: string };
  history?: { party?: string; reference?: string; proofType?: string; items?: Partial<ProofHistoryItem>[] };
};
const proofTypes = ['submit_pod', 'submit_transport_pod'];
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === 'string' ? value : undefined;
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;

async function owner() {
  const scope = await getOfflineScope();
  if (!scope) throw new Error('Unlock your saved work or sign in to view proofs.');
  return scope;
}
async function assertOwner(scope: string) {
  if (scope !== await getOfflineScope()) throw new Error('Your account or site changed. Reopen proof history.');
}
async function saveCache(scope: string, namespace: string, key: string, value: unknown) {
  await assertOwner(scope);
  await writeOfflineTransaction(async (db) => {
    await assertOwner(scope);
    await db.runAsync(
      'INSERT INTO offline_cache(scope,namespace,cache_key,payload,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(scope,namespace,cache_key) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at',
      scope, namespace, key, JSON.stringify(value), new Date().toISOString(),
    );
  });
}

export function serverProofSummary(proof: ServerProofRecord): ProofSummary {
  return {
    key: 'server:' + proof.name, name: proof.name, tripName: proof.delivery_trip,
    stopName: proof.delivery_stop, taskName: proof.transport_trip_task,
    proofType: proof.proof_type || (proof.transport_trip_task ? 'Pickup / transfer' : 'Delivery'),
    reference: proof.delivery_note || proof.dispatch_stock_entry || proof.return_request,
    party: proof.party_name || proof.customer, savedAt: proof.delivery_datetime || proof.modified || '',
    status: 'Synced',
  };
}

export function operationProofDetail(operation: OfflineOperation): ProofHistoryDetail {
  if (!proofTypes.includes(operation.operationType)) throw new Error('This saved action is not a proof.');
  const payload = operation.payload as unknown as ProofPayload;
  const customer = operation.operationType === 'submit_pod';
  const data = object(customer ? (payload as OfflinePODPayload).submissionPayload || (payload as OfflinePODPayload).pod : (payload as OfflineTransportPODPayload).proof);
  const name = payload.server_result?.proof_of_delivery || payload.server_result?.name || payload.serverPodName || undefined;
  const synced = operation.status === 'Completed';
  const items = Array.isArray(data.items) ? data.items.map((value, index): ProofHistoryItem => {
    const row = { ...object(payload.history?.items?.[index]), ...object(value) };
    return { item_code: text(row.item_code) || text(row.source_row) || '', item_name: text(row.item_name),
      uom: text(row.uom), ordered_qty: number(row.ordered_qty) ?? number(row.planned_qty),
      delivered_qty: number(row.delivered_qty) ?? number(row.qty), rejected_qty: number(row.rejected_qty),
      rejection_reason: text(row.rejection_reason), rejection_reason_remarks: text(row.rejection_reason_remarks) };
  }) : [];
  return {
    summary: { key: 'operation:' + operation.operationId, operationId: operation.operationId, name,
      tripName: payload.tripName, stopName: payload.stopName, taskName: 'taskName' in payload ? payload.taskName : undefined,
      proofType: payload.history?.proofType || (customer ? 'Delivery' : 'Pickup / transfer'),
      reference: payload.history?.reference || text(data.delivery_note) || text(data.dispatch_stock_entry) || text(data.return_request),
      party: payload.history?.party || text(data.customer),
      savedAt: operation.createdAt || operation.updatedAt,
      status: synced ? 'Synced' : operation.status === 'Needs Attention' ? 'Needs Attention'
        : operation.status === 'Syncing' ? 'Syncing' : 'Awaiting Sync', error: operation.lastError || undefined },
    receiverName: text(data.received_by), receiverPhone: text(data.receiver_phone), remarks: text(data.remarks) || text(data.notes),
    goodsLocation: text(data.goods_location), signatureSvg: payload.signatureSvg || undefined,
    signatureUrl: text(data.signature), legacyPhoto: synced ? text(data.delivery_photo) : undefined,
    photos: synced ? [] : normalizeEvidencePhotos(payload.evidencePhotos, payload.photoUri, payload.photoFilename),
    evidence: synced ? (Array.isArray(data.evidence) ? data.evidence : payload.uploadedEvidence || []) as ServerEvidence[] : [],
    items,
  };
}

function serverDetail(proof: ServerProofRecord): ProofHistoryDetail {
  return { summary: serverProofSummary(proof), receiverName: proof.received_by, receiverPhone: proof.receiver_phone,
    remarks: proof.remarks || proof.notes, goodsLocation: proof.goods_location, signatureUrl: proof.signature,
    legacyPhoto: proof.delivery_photo, photos: [], evidence: proof.evidence || [], items: proof.items || [] };
}

async function localOperations(scope: string): Promise<OfflineOperation[]> {
  const db = await getOfflineDatabase();
  const rows = await db.getAllAsync<{ operation_id: string; operation_type: string; entity_key: string; payload: string; status: OfflineOperation['status']; created_at: string; updated_at: string; last_error: string | null; attempt_count: number }>(
    "SELECT * FROM offline_outbox WHERE scope=? AND operation_type IN ('submit_pod','submit_transport_pod') ORDER BY created_at DESC LIMIT 500", scope,
  );
  const archives = await db.getAllAsync<{ payload: string }>(
    "SELECT payload FROM offline_cache WHERE scope=? AND namespace='proof-history-local' ORDER BY updated_at DESC LIMIT 500", scope,
  );
  const operations = new Map(archives.map((row) => { const op = JSON.parse(row.payload) as OfflineOperation; return [op.operationId, op]; }));
  for (const row of rows) operations.set(row.operation_id, { scope, operationId: row.operation_id, operationType: row.operation_type,
    entityKey: row.entity_key, payload: JSON.parse(row.payload), status: row.status,
    createdAt: row.created_at, updatedAt: row.updated_at, lastError: row.last_error || undefined, attemptCount: row.attempt_count });
  return [...operations.values()];
}

export async function loadProofHistory(refresh = false, append = false): Promise<ProofHistoryResult> {
  const scope = await owner();
  const local = await localOperations(scope);
  let saved = (await getCachedValue<{ proofs: ServerProofRecord[]; has_more: boolean }>('proof-history-server', 'current'))?.value;
  let warning: string | undefined;
  if ((refresh || (append && saved?.has_more)) && !isOfflineNetwork() && await getSession()) {
    try {
      const page = await getDriverProofHistory(scope, append ? saved?.proofs.length || 0 : 0);
      saved = { proofs: append ? [...new Map([...(saved?.proofs || []), ...page.proofs].map((proof) => [proof.name, proof])).values()] : page.proofs, has_more: page.has_more };
      await saveCache(scope, 'proof-history-server', 'current', saved);
    } catch (error) {
      await assertOwner(scope);
      warning = isConnectivityFailure(error) ? 'Showing saved proofs. Connect to refresh history.'
        : error instanceof Error ? error.message : 'Could not refresh proof history.';
    }
  }
  await assertOwner(scope);
  const proofs = new Map<string, ProofSummary>((saved?.proofs || []).map((proof) => [proof.name, serverProofSummary(proof)]));
  for (const operation of local) {
    if (operation.scope !== scope) continue;
    const summary = operationProofDetail(operation).summary;
    proofs.set(summary.name || summary.key, summary);
  }
  return { proofs: [...proofs.values()].sort((a, b) => (Date.parse(b.savedAt) || 0) - (Date.parse(a.savedAt) || 0)),
    hasMore: Boolean(saved?.has_more), warning };
}

export async function loadProofHistoryDetail(key: string, refresh = false): Promise<ProofHistoryDetail> {
  const scope = await owner();
  if (key.startsWith('operation:')) {
    const id = key.slice('operation:'.length);
    const operation = await getOfflineOperation(id)
      || (await getCachedValue<OfflineOperation>('proof-history-local', id))?.value;
    await assertOwner(scope);
    if (!operation || operation.scope !== scope) throw new Error('This saved proof is unavailable for this account.');
    return operationProofDetail(operation);
  }
  if (!key.startsWith('server:')) throw new Error('Select a valid proof.');
  const name = key.slice('server:'.length);
  const cached = (await getCachedValue<ServerProofRecord>('proof-history-detail', name))?.value;
  let proof = cached;
  if ((refresh || !proof) && !isOfflineNetwork() && await getSession()) {
    proof = (await getDriverProofDetails(name, scope)).proof;
    if (proof.name !== name || proof.docstatus !== 1) throw new Error('The server returned a different or unavailable proof.');
    await saveCache(scope, 'proof-history-detail', name, proof);
  }
  await assertOwner(scope);
  if (!proof) throw new Error('This proof has not been downloaded. Connect to open it once, then review it offline.');
  return serverDetail(proof);
}
