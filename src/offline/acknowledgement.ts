import type { DeliveryNoteDetails, DeliveryTrip } from '../features/trips/types';
import { writeOfflineTransaction } from './cache';
import { storeFrappeSnapshots } from './frappe_store';
import type { OfflineOperation } from './outbox';
import type { OfflineManifest } from './work_package';

type TripPatch = Partial<DeliveryTrip> & { name: string };

/** Fold server facts only. Outstanding operations are projected at read time. */
function foldTrip(base: TripPatch, patch: TripPatch): TripPatch {
  const trip = { ...base, ...patch, stops: patch.stops ?? base.stops };
  delete trip.offline_status;
  const started = Boolean(trip.actual_start);
  const closed = Boolean(trip.actual_completion) || trip.status === 'Cancelled';
  if (started || closed) {
    trip.actions = { ...base.actions, ...patch.actions, can_start: false, can_report_incident: started && !closed && trip.status !== 'Completed' };
    if (closed) trip.actions.can_complete = false;
    trip.stops = trip.stops?.map((stop) => ({
      ...stop,
      can_arrive: false,
      requires_trip_start: !started,
      can_complete_delivery: started && !closed && !stop.visited && Boolean(stop.delivery_note)
        && (!stop.tasks?.some((task) => task.task_type === 'Customer Delivery')
          || stop.tasks.some((task) => task.task_type === 'Customer Delivery'
            && !['Completed', 'Completed with Variance', 'Failed', 'Cancelled'].includes(task.status))),
      tasks: stop.tasks?.map((task) => ({ ...task, can_record_proof: started && !closed
        && ['Transfer Receipt', 'Return Pickup', 'Supplier Pickup'].includes(task.task_type)
        && task.status === 'Ready' && !task.blocked_reason })),
    }));
  }
  return trip;
}

/** Acceptance, cache state and refresh debt commit together, even after locking. */
export async function acknowledgeOperation(
  operation: OfflineOperation,
  response: Record<string, unknown>,
  tripPatch?: TripPatch,
): Promise<void> {
  const scope = operation.scope;
  if (!scope) throw new Error('An acknowledgement requires its captured owner.');
  const tripName = (operation.payload as { tripName?: string }).tripName;
  const responseTrip = response.trip as TripPatch | undefined;
  const patch = tripPatch ?? responseTrip;
  if (patch && (!tripName || patch.name !== tripName)) throw new Error('Acknowledged trip does not match the saved operation.');

  await writeOfflineTransaction(async (transaction) => {
    const current = await transaction.getFirstAsync<{ payload: string; status: string }>(
      'SELECT payload, status FROM offline_outbox WHERE scope = ? AND operation_id = ?', scope, operation.operationId,
    );
    if (!current) throw new Error('The saved operation no longer exists for this owner.');
    if (current.status === 'Completed') return;
    const now = new Date().toISOString();
    async function read<T>(namespace: string, key: string): Promise<T | undefined> {
      const row = await transaction.getFirstAsync<{ payload: string }>(
        'SELECT payload FROM offline_cache WHERE scope = ? AND namespace = ? AND cache_key = ?', scope, namespace, key,
      );
      return row ? JSON.parse(row.payload) as T : undefined;
    }
    async function write(namespace: string, key: string, value: unknown) {
      await transaction.runAsync(
        `INSERT INTO offline_cache (scope, namespace, cache_key, payload, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(scope, namespace, cache_key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
        scope, namespace, key, JSON.stringify(value), now,
      );
      await storeFrappeSnapshots(transaction, scope, namespace, value, now);
    }

    if (tripName) {
      const manifest = await read<OfflineManifest>('offline-manifest', 'current');
      const cached = await read<{ trip: DeliveryTrip }>('delivery-trip', tripName);
      const base = cached?.trip ?? manifest?.assigned.trips?.find((trip) => trip.name === tripName);
      const trip = patch ? foldTrip(base ?? { name: tripName }, patch) : undefined;
      if (trip) {
        await write('delivery-trip', tripName, { ...cached, trip });
        const detailsRows = await transaction.getAllAsync<{ cache_key: string; payload: string }>(
          "SELECT cache_key, payload FROM offline_cache WHERE scope = ? AND namespace = 'delivery-note'", scope,
        );
        const updateDetails = (details: DeliveryNoteDetails): DeliveryNoteDetails => {
          if (details.trip.name !== tripName) return details;
          const stop = trip.stops?.find((row) => row.name === details.stop.name)
            ?? foldTrip({ ...details.trip, stops: [details.stop] }, patch!).stops?.[0];
          const facts = { ...trip };
          delete facts.stops;
          return { ...details, trip: { ...details.trip, ...facts }, stop: stop ?? details.stop };
        };
        for (const row of detailsRows) {
          const details = JSON.parse(row.payload) as DeliveryNoteDetails;
          if (details.trip.name === tripName) await write('delivery-note', row.cache_key, updateDetails(details));
        }
        if (manifest) {
          await write('offline-manifest', 'current', {
            ...manifest,
            assigned: { ...manifest.assigned, trips: manifest.assigned.trips?.map((row) => row.name === tripName ? trip : row) },
            delivery_notes: manifest.delivery_notes.map(updateDetails),
          });
        }
      }
      const previous = await read<{ revision: number }>('trip-revision', tripName);
      await write('trip-revision', tripName, { revision: (previous?.revision ?? 0) + 1, needs_refresh: true });
    }
    const completedPayload = { ...JSON.parse(current.payload), server_result: response };
    if (['submit_pod', 'submit_transport_pod'].includes(operation.operationType)) {
      await write('proof-history-local', operation.operationId, {
        ...operation, payload: completedPayload, status: 'Completed', lastError: null, updatedAt: now,
      });
    }
    await transaction.runAsync(
      "UPDATE offline_outbox SET status = 'Completed', payload = ?, last_error = NULL, updated_at = ? WHERE scope = ? AND operation_id = ?",
      JSON.stringify(completedPayload), now, scope, operation.operationId,
    );
  });
}
