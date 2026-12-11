import { router, useLocalSearchParams } from 'expo-router';
import { SafeScreen } from '../../shared/safe_screen';
import { useCallback, useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { PODForm } from './pod_form';
import { captureDeviceLocation } from '../../shared/device_location';
import { applyCustomerForm, customerForm, type PODFormSubmission } from './form_model';
import { ScreenHeader, StateView } from '../trips/components';
import type { ProofOfDeliveryDraft } from '../trips/types';
import { isConnectivityFailure, MobileAccessError } from '../../auth/session';
import { enqueueOfflineOperation, getActiveOfflineOperation, getOfflineOperation, updateOfflineOperation, type OfflineOperationStatus } from '../../offline/outbox';
import { DeferredSyncError, requestOfflineSync, synchronizeOfflineOperation, type OfflinePODPayload } from '../../offline/sync';
import { loadProofOfDeliveryDraft } from '../../offline/trip_repository';

export default function CustomerConfirmationScreen() {
  const { tripName, stopName } = useLocalSearchParams<{ tripName: string; stopName: string }>();
  const [pod, setPod] = useState<ProofOfDeliveryDraft>();
  const [evidence, setEvidence] = useState<Pick<OfflinePODPayload, 'signatureSvg' | 'photoUri' | 'photoFilename'>>({});
  const [operationId, setOperationId] = useState<string>();
  const [status, setStatus] = useState<OfflineOperationStatus>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setError('');
      const queued = await getActiveOfflineOperation('submit_pod', `${tripName}:${stopName}`);
      if (queued) {
        const payload = queued.payload as OfflinePODPayload;
        setOperationId(queued.operationId); setStatus(queued.status); setEvidence(payload); setPod(payload.pod);
      } else setPod((await loadProofOfDeliveryDraft(tripName, stopName)).data);
    } catch (exception) { setError(exception instanceof Error ? exception.message : 'Could not prepare Proof of Delivery.'); }
    finally { setLoading(false); }
  }, [tripName, stopName]);
  useEffect(() => { void load(); }, [load]);
  const submit = async ({ draft, signatureSvg, photo }: PODFormSubmission) => {
    if (!pod) return;
    // Keep the original event evidence when editing/retrying an already queued proof.
    const previous = operationId ? await getOfflineOperation(operationId) : null;
    const location = (previous?.payload as OfflinePODPayload | undefined)?.pod.device_location || await captureDeviceLocation();
    const payload: OfflinePODPayload = { tripName, stopName, pod: { ...applyCustomerForm(pod, draft), device_location: location }, signatureSvg, photoUri: photo?.uri, photoFilename: photo?.filename };
    try {
      let id = operationId;
      if (id) {
        const existing = await getOfflineOperation(id);
        if (existing?.status === 'Syncing' || existing?.status === 'Completed') throw new Error('This proof is already syncing or submitted. Review it in Sync Center.');
        await updateOfflineOperation(id, { payload: { ...payload, serverPodName: (existing?.payload as OfflinePODPayload)?.serverPodName }, status: 'Pending', lastError: null });
      } else {
        id = await enqueueOfflineOperation('submit_pod', `${tripName}:${stopName}`, payload);
        setOperationId(id);
      }
      setStatus('Pending');
      const result = await synchronizeOfflineOperation(id);
      if (!('trip' in result)) throw new Error('Unexpected proof synchronization response.');
      const stop = result.trip.stops.find((row) => row.name === stopName);
      if (stop?.tasks?.some((task) => task.task_type !== 'Customer Delivery' && task.status !== 'Cancelled')) {
        router.replace(`/trips/${encodeURIComponent(tripName)}/transfers/${encodeURIComponent(stopName)}?completed=delivery` as never);
      } else {
        const focus = result.trip.next_stop ? `?focusStop=${encodeURIComponent(result.trip.next_stop)}` : '';
        router.replace(`/trips/${encodeURIComponent(tripName)}${focus}` as never);
      }
    } catch (exception) {
      if (exception instanceof MobileAccessError) { setStatus('Pending'); throw exception; }
      if (!isConnectivityFailure(exception) && !(exception instanceof DeferredSyncError)) { setStatus('Needs Attention'); throw exception; }
      setStatus(exception instanceof DeferredSyncError ? 'Pending' : 'Failed'); requestOfflineSync();
      Alert.alert('Saved for synchronization', 'This proof is saved on the device. Completion will be confirmed after synchronization.', [{ text: 'Continue', onPress: () => router.replace(`/trips/${encodeURIComponent(tripName)}` as never) }]);
    }
  };
  if (loading) return <SafeScreen><StateView loading /></SafeScreen>;
  if (!pod || error) return <SafeScreen><ScreenHeader back title="Proof of Delivery" /><StateView error={error || 'Proof unavailable.'} onRetry={load} /></SafeScreen>;
  if (pod.docstatus !== 0) return <SafeScreen><ScreenHeader back title="Proof of Delivery" /><StateView empty="This proof has already been submitted. Return to the delivery details to view it." /></SafeScreen>;
  return <PODForm initial={customerForm(pod)} initialSignature={evidence.signatureSvg} initialPhoto={evidence.photoUri && evidence.photoFilename ? { uri: evidence.photoUri, filename: evidence.photoFilename } : null} queuedStatus={status} onSubmit={submit} />;
}
