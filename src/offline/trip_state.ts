import type { DeliveryTrip } from '../features/trips/types';
import type { OfflineOperation } from './outbox';

const finished = (status: string) => ['Completed', 'Completed with Variance', 'Failed', 'Cancelled', 'Awaiting Sync'].includes(status);

/** Optimistic device state is explicit; it never claims server acceptance. */
export function projectTripOperations(source: DeliveryTrip, operations: OfflineOperation[]): DeliveryTrip {
  let trip = { ...source, stops: source.stops.map((stop) => ({ ...stop, tasks: stop.tasks?.map((task) => ({ ...task })) })) };
  for (const operation of operations) {
    if ((operation.payload as { tripName?: string }).tripName !== trip.name || operation.status === 'Completed') continue;
    trip = { ...trip, offline_status: operation.status === 'Needs Attention' ? 'Needs Attention' : trip.offline_status || 'Awaiting Sync' };
    const payload = operation.payload as { occurredAt?: string; stopName?: string; taskName?: string };
    if (operation.status === 'Needs Attention') {
      // A fresh assignment snapshot must not make an unresolved local proof
      // look recordable again. Keep it blocked until the outbox is resolved.
      if (operation.operationType === 'submit_pod' || operation.operationType === 'submit_transport_pod') {
        trip.stops = trip.stops.map((stop) => stop.name !== payload.stopName ? stop : {
          ...stop,
          can_complete_delivery: operation.operationType === 'submit_pod' ? false : stop.can_complete_delivery,
          tasks: stop.tasks?.map((task) => task.name === payload.taskName || (operation.operationType === 'submit_pod' && task.task_type === 'Customer Delivery')
            ? { ...task, status: 'Needs Attention', can_record_proof: false } : task),
          ...(operation.operationType === 'submit_pod' ? { proof_of_delivery: { name: `offline-${operation.operationId}`, status: 'Needs Attention', docstatus: 0 } } : {}),
        });
      }
      continue;
    }
    if (operation.operationType === 'start_trip') {
      trip.actual_start = trip.actual_start || payload.occurredAt;
      trip.status = 'In Transit';
      trip.actions = { ...trip.actions, can_start: false, can_report_incident: true };
      trip.stops = trip.stops.map((stop) => ({ ...stop, requires_trip_start: false,
        can_complete_delivery: Boolean(stop.delivery_note) && !stop.visited,
        tasks: stop.tasks?.map((task) => ({ ...task, can_record_proof: ['Transfer Receipt', 'Return Pickup', 'Supplier Pickup'].includes(task.task_type) && task.status === 'Ready' && !task.blocked_reason })),
      }));
    }
    if (operation.operationType === 'submit_pod' || operation.operationType === 'submit_transport_pod') {
      trip.stops = trip.stops.map((stop) => {
        if (stop.name !== payload.stopName) return stop;
        const customer = operation.operationType === 'submit_pod';
        const tasks = stop.tasks?.map((task) => task.name === payload.taskName || (customer && task.task_type === 'Customer Delivery')
          ? { ...task, status: 'Awaiting Sync', can_record_proof: false } : task);
        const proof = customer ? { name: `offline-${operation.operationId}`, status: 'Awaiting Sync', docstatus: 0 } : stop.proof_of_delivery;
        const customerDone = !stop.delivery_note || customer || Boolean(stop.visited) || proof?.docstatus === 1 || proof?.status === 'Awaiting Sync';
        const done = customerDone && (!tasks?.length || tasks.every((task) => finished(task.status)));
        return { ...stop, tasks, proof_of_delivery: proof, visited: done ? 1 : stop.visited,
          can_complete_delivery: customer ? false : stop.can_complete_delivery, delivery_status: done ? 'Awaiting Sync' : stop.delivery_status };
      });
    }
    if (operation.operationType === 'complete_trip') {
      trip.actual_completion = payload.occurredAt;
      trip.status = 'Completion Pending';
    }
  }
  trip.completed_stop_count = trip.stops.filter((stop) => stop.visited).length;
  trip.next_stop = trip.stops.find((stop) => !stop.visited)?.name;
  return trip;
}

export function canCompleteOfflineTrip(trip: DeliveryTrip) {
  return Boolean(trip.actual_start && !trip.actual_completion && trip.stops.length
    && trip.offline_status !== 'Needs Attention'
    && trip.stops.every((stop) => stop.visited && (!stop.tasks?.length || stop.tasks.every((task) => finished(task.status)))));
}
