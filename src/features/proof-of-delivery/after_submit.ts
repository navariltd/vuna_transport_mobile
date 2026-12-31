import type { DeliveryTrip } from '../trips/types';
import { stopActions, taskFinished } from '../trips/task_model';
import { getCachedValue } from '../../offline/cache';
import { getTripOfflineOperations } from '../../offline/outbox';
import { projectTripOperations } from '../../offline/trip_state';
import { assertProofOwner } from './queue_evidence';

export function routeAfterProof(trip: DeliveryTrip, stopName: string, taskName?: string) {
  const root = `/trips/${encodeURIComponent(trip.name)}`;
  const stop = trip.stops.find((row) => row.name === stopName);
  if (!stop) return root;
  const actions = stopActions(stop);
  const current = taskName || actions.find((task) => task.task_type === 'Customer Delivery')?.name || '';
  if (actions.find((task) => task.name === current)?.status === 'Needs Attention') return '/sync-center';
  // Let the driver choose remaining work at this stop rather than opening
  // another delivery/pickup form automatically.
  if (actions.some((task) => task.name !== current && !taskFinished(task) && !task.queued)) {
    return `${root}/transfers/${encodeURIComponent(stopName)}?completed=1`;
  }
  return root;
}

/** Local navigation only: do not hold up a saved proof waiting for the server. */
export async function afterProofSubmission(tripName: string, stopName: string, scope: string | null, taskName?: string) {
  await assertProofOwner(scope);
  let route = `/trips/${encodeURIComponent(tripName)}`;
  try {
    const cached = await getCachedValue<{ trip: DeliveryTrip }>('delivery-trip', tripName);
    if (cached?.value.trip.name === tripName) {
      const operations = await getTripOfflineOperations(tripName);
      route = routeAfterProof(projectTripOperations(cached.value.trip, operations), stopName, taskName);
    }
  } catch { /* The proof is durable; a missing snapshot must not invite resubmission. */ }
  await assertProofOwner(scope);
  return route;
}
