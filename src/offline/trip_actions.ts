import { isConnectivityFailure, MobileAccessError } from '../auth/session';
import { getOfflineScope } from './cache';
import { enqueueOfflineOperation, getActiveOfflineOperation } from './outbox';
import { DeferredSyncError, requestOfflineSync, synchronizeOfflineOperation } from './sync';
import { loadTripDetails } from './trip_repository';
import { canCompleteOfflineTrip } from './trip_state';

const submitting = new Map<string, Promise<{ queued: boolean }>>();
export async function recordTripAction(tripName: string, action: 'start_trip' | 'complete_trip') {
  const scope = await getOfflineScope();
  if (!scope) throw new Error('Unlock saved work or sign in before recording a trip action.');
  const key = `${scope}:${action}:${tripName}`;
  const running = submitting.get(key);
  if (running) return running;
  const promise = saveTripAction(tripName, action);
  submitting.set(key, promise);
  try { return await promise; }
  finally { if (submitting.get(key) === promise) submitting.delete(key); }
}

async function saveTripAction(tripName: string, action: 'start_trip' | 'complete_trip') {
  let operationId = (await getActiveOfflineOperation(action, tripName))?.operationId;
  if (!operationId) {
    const { data: { trip } } = await loadTripDetails(tripName);
    if (action === 'start_trip' && (!trip.actions?.can_start || trip.actual_start || trip.actual_completion)) throw new Error('This trip is not available to start.');
    if (action === 'complete_trip' && !canCompleteOfflineTrip(trip)) throw new Error('Complete every delivery and pickup before completing this trip.');
    operationId = await enqueueOfflineOperation(action, tripName, { tripName, occurredAt: new Date().toISOString() });
  }
  try {
    await synchronizeOfflineOperation(operationId);
    return { queued: false };
  } catch (error) {
    if (!isConnectivityFailure(error) && !(error instanceof MobileAccessError) && !(error instanceof DeferredSyncError)) throw error;
    requestOfflineSync();
    return { queued: true };
  }
}
