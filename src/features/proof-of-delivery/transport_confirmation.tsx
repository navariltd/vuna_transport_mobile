import { SafeScreen } from '../../shared/safe_screen';
import { randomUUID } from 'expo-crypto';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { EvidencePhotoPicker } from '../evidence/photo_picker';
import { SubmittedEvidence } from './submitted_evidence';
import { PODForm } from './pod_form';
import { TaskErrorBanner } from '../requests/components';
import { transportForm, transportPayload, type PODFormSubmission } from './form_model';
import type { TransferProof } from '../trips/api';
import { ScreenHeader, StateView } from '../trips/components';
import { captureDeviceLocation } from '../../shared/device_location';
import { taskStyles } from '../trips/task_components';
import { getOfflineScope } from '../../offline/cache';
import { normalizeEvidencePhotos } from '../../offline/evidence';
import { assertProofOwner } from './queue_evidence';
import { saveProofOnDevice } from './save_proof';
import type { OfflineTransportPODPayload } from '../../offline/sync';
import { loadTransportProof, pendingTransportProof } from '../../offline/transport_proof_repository';
import { loadTripDetails } from '../../offline/trip_repository';
import { afterProofSubmission } from './after_submit';

export default function TransportConfirmationScreen() {
  const { tripName, stopName, taskName } = useLocalSearchParams<{ tripName: string; stopName: string; taskName: string }>();
  const owner = useRef<string | null>(null);
  const [queuedPayload, setQueuedPayload] = useState<OfflineTransportPODPayload>();
  const [proof, setProof] = useState<TransferProof>();
  const [party, setParty] = useState('');
  const [loading, setLoading] = useState(true);
  const [queued, setQueued] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef<string>('');
  const load = useCallback(async () => {
    try {
      setError('');
      const scope = await getOfflineScope();
      await assertProofOwner(scope); owner.current = scope;
      const result = await loadTripDetails(tripName);
      const stop = result.data.trip.stops.find((row) => row.name === stopName);
      const task = stop?.tasks?.find((row) => row.name === taskName);
      if (!stop || !task) throw new Error('This action is no longer assigned to this stop.');
      const pending = await pendingTransportProof(taskName);
      if (pending) { await assertProofOwner(owner.current); setQueuedPayload(pending.payload as OfflineTransportPODPayload); setParty(task.party_name || stop.location_label || stop.customer || 'Depot'); setQueued(true); return; }
      const response = await loadTransportProof(taskName);
      if (response.data.task !== taskName) throw new Error('This proof is already submitted or no longer matches this action.');
      await assertProofOwner(scope);
      if (response.data.docstatus === 0 && (!task.can_record_proof || task.blocked_reason)) throw new Error(task.blocked_reason || 'This action is not available for confirmation.');
      setProof(response.data); setParty(task.party_name || stop.location_label || stop.customer || 'Depot');
      requestId.current = randomUUID();
    } catch (exception) { setError(exception instanceof Error ? exception.message : 'Could not prepare Proof of Delivery.'); }
    finally { setLoading(false); }
  }, [tripName, stopName, taskName]);
  useEffect(() => { void load(); }, [load]);
  const submit = async ({ draft, signatureSvg, photos }: PODFormSubmission) => {
    if (!proof) return;
    await assertProofOwner(owner.current);
    const existing = await pendingTransportProof(taskName);
    if (existing) {
      router.replace(await afterProofSubmission(tripName, stopName, owner.current, taskName) as never);
      return;
    }
    const location = await captureDeviceLocation();
    await saveProofOnDevice('submit_transport_pod', taskName, owner.current, photos,
      (evidencePhotos): OfflineTransportPODPayload => ({ tripName, stopName, taskName, proof: { ...transportPayload(proof, draft, requestId.current), device_location: location }, signatureSvg, evidencePhotos,
        history: { party, reference: proof.reference_name, proofType: proof.task_type,
          items: draft.items.map((item) => ({ item_code: item.itemCode, item_name: item.itemName, uom: item.uom, ordered_qty: item.planned })) } }));
    setQueued(true);
    router.replace(await afterProofSubmission(tripName, stopName, owner.current, taskName) as never);
  };
  if (loading) return <SafeScreen style={taskStyles.screen}><StateView loading /></SafeScreen>;
  if (queued && queuedPayload && proof) return <PODForm initial={transportForm(proof, party)} initialSignature={queuedPayload.signatureSvg} initialPhotos={normalizeEvidencePhotos(queuedPayload.evidencePhotos, queuedPayload.photoUri, queuedPayload.photoFilename)} queuedStatus="Saved" onSubmit={submit} />;
  if (queued) return <SafeScreen style={taskStyles.screen}><View style={taskStyles.content}><ScreenHeader back title="Proof of Delivery" />{error ? <TaskErrorBanner title="Proof needs attention" message={error} /> : null}<StateView empty="This handover is saved on the device. Review its status in Sync Center; do not record it again." /><EvidencePhotoPicker photos={normalizeEvidencePhotos(queuedPayload?.evidencePhotos, queuedPayload?.photoUri, queuedPayload?.photoFilename)} disabled onChange={() => undefined} onBusyChange={() => undefined} onError={() => undefined} /><Pressable style={taskStyles.primary} onPress={() => router.push('/sync-center')}><Text style={taskStyles.primaryText}>Open Sync Center</Text></Pressable></View></SafeScreen>;
  if (!proof || error) return <SafeScreen style={taskStyles.screen}><ScreenHeader back title="Proof of Delivery" /><StateView error={error || 'Proof unavailable.'} onRetry={load} /></SafeScreen>;
  if (proof.docstatus !== 0) return <SafeScreen style={taskStyles.screen}><ScreenHeader back title="Proof of Delivery" /><StateView empty="This proof has already been submitted." /><SubmittedEvidence evidence={proof.evidence} legacyPhoto={proof.delivery_photo} /></SafeScreen>;
  return <PODForm initial={transportForm(proof, party)} onSubmit={submit} />;
}
