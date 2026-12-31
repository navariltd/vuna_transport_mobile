import { router, useLocalSearchParams } from 'expo-router';
import { SafeScreen } from '../../shared/safe_screen';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SubmittedEvidence } from './submitted_evidence';
import { PODForm } from './pod_form';
import { captureDeviceLocation } from '../../shared/device_location';
import { applyCustomerForm, customerForm, type PODFormSubmission } from './form_model';
import { ScreenHeader, StateView } from '../trips/components';
import type { ProofOfDeliveryDraft } from '../trips/types';
import { getActiveOfflineOperation, type OfflineOperationStatus } from '../../offline/outbox';
import type { OfflinePODPayload } from '../../offline/sync';
import { getOfflineScope } from '../../offline/cache';
import { normalizeEvidencePhotos } from '../../offline/evidence';
import { assertProofOwner } from './queue_evidence';
import { saveProofOnDevice } from './save_proof';
import { loadProofOfDeliveryDraft } from '../../offline/trip_repository';
import { afterProofSubmission } from './after_submit';

export default function CustomerConfirmationScreen() {
  const { tripName, stopName } = useLocalSearchParams<{ tripName: string; stopName: string }>();
  const owner = useRef<string | null>(null);
  const [pod, setPod] = useState<ProofOfDeliveryDraft>();
  const [evidence, setEvidence] = useState<Pick<OfflinePODPayload, 'signatureSvg' | 'photoUri' | 'photoFilename' | 'evidencePhotos'>>({});
  const [, setOperationId] = useState<string>();
  const [status, setStatus] = useState<OfflineOperationStatus>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setError('');
      const scope = await getOfflineScope();
      await assertProofOwner(scope);
      owner.current = scope;
      const queued = await getActiveOfflineOperation('submit_pod', `${tripName}:${stopName}`);
      if (queued) {
        const payload = queued.payload as OfflinePODPayload;
        setOperationId(queued.operationId); setStatus(queued.status); setEvidence(payload); setPod(payload.pod);
      } else setPod((await loadProofOfDeliveryDraft(tripName, stopName)).data);
      await assertProofOwner(scope);
    } catch (exception) { setError(exception instanceof Error ? exception.message : 'Could not prepare Proof of Delivery.'); }
    finally { setLoading(false); }
  }, [tripName, stopName]);
  useEffect(() => { void load(); }, [load]);
  const submit = async ({ draft, signatureSvg, photos }: PODFormSubmission) => {
    if (!pod) return;
    await assertProofOwner(owner.current);
    const existing = await getActiveOfflineOperation('submit_pod', `${tripName}:${stopName}`);
    if (existing) {
      router.replace(await afterProofSubmission(tripName, stopName, owner.current) as never);
      return;
    }
    const location = await captureDeviceLocation();
    await saveProofOnDevice('submit_pod', `${tripName}:${stopName}`, owner.current, photos,
      (evidencePhotos): OfflinePODPayload => ({ tripName, stopName, pod: { ...applyCustomerForm(pod, draft), device_location: location }, signatureSvg, evidencePhotos,
        history: { party: draft.party, reference: pod.delivery_note, proofType: 'Delivery' } }));
    setStatus('Pending');
    router.replace(await afterProofSubmission(tripName, stopName, owner.current) as never);
  };
  if (loading) return <SafeScreen><StateView loading /></SafeScreen>;
  if (!pod || error) return <SafeScreen><ScreenHeader back title="Proof of Delivery" /><StateView error={error || 'Proof unavailable.'} onRetry={load} /></SafeScreen>;
  if (pod.docstatus !== 0) return <SafeScreen><ScreenHeader back title="Proof of Delivery" /><StateView empty="This proof has already been submitted." /><SubmittedEvidence evidence={pod.evidence} legacyPhoto={pod.delivery_photo} /></SafeScreen>;
  return <PODForm initial={customerForm(pod)} initialSignature={evidence.signatureSvg} initialPhotos={normalizeEvidencePhotos(evidence.evidencePhotos, evidence.photoUri, evidence.photoFilename)} queuedStatus={status} onSubmit={submit} />;
}
