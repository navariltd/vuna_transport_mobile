import { MobileAccessError } from '../auth/session';
import { getDeliveryNoteDetails, prepareTransferProof } from '../features/trips/api';
import type { DeliveryNoteDetails, DeliveryTrip, ProofOfDeliveryDraft } from '../features/trips/types';
import { getCachedValue, getOfflineScope, setCachedValue } from './cache';
import { downloadDriverActionOptions } from './driver_request_repository';

export type OfflineManifest = {
  assigned: { linked: boolean; driver?: { full_name: string }; message?: string; trips?: DeliveryTrip[] };
  delivery_notes: DeliveryNoteDetails[];
  rejection_reasons?: string[];
  download_warnings?: string[];
  synced_at: string;
};

export type OfflinePackageStatus = {
  downloaded_at: string;
  data_complete: boolean;
  document_count: number;
  issues: { reference: string; message: string }[];
  action_issues?: { reference: string; message: string }[];
  action_notes?: { reference: string; message: string }[];
};

export function isCustomerProofSnapshot(value: unknown): value is ProofOfDeliveryDraft {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return ['name', 'status', 'delivery_trip', 'delivery_stop', 'delivery_note', 'customer', 'delivery_address'].every((key) => typeof record[key] === 'string')
    && typeof record.docstatus === 'number' && Array.isArray(record.items) && record.items.length > 0
    && record.items.every((item) => item && typeof item === 'object' && ['name', 'item_code', 'uom'].every((key) => typeof item[key] === 'string')
      && ['ordered_qty', 'delivered_qty', 'rejected_qty'].every((key) => typeof item[key] === 'number' && Number.isFinite(item[key])));
}

export function customerProofTemplate(details: DeliveryNoteDetails, rejectionReasons: string[]): ProofOfDeliveryDraft {
  if (details.proof_of_delivery) return details.proof_of_delivery;
  if (details.stop.proof_of_delivery?.docstatus === 1) throw new Error('Download the submitted proof before reviewing it offline.');
  return {
    name: `offline-${details.trip.name}-${details.stop.name}`, docstatus: 0, status: 'Pending',
    delivery_trip: details.trip.name, delivery_stop: details.stop.name,
    delivery_note: details.delivery_note.name, customer: details.delivery_note.customer,
    delivery_address: details.stop.address || details.stop.customer_address || '', rejection_reasons: rejectionReasons,
    items: details.delivery_note.items.map((item) => ({
      name: item.name, delivery_note_item: item.name, item_code: item.item_code, item_name: item.item_name,
      ordered_qty: item.qty, delivered_qty: item.qty, rejected_qty: 0, uom: item.uom, batch_no: item.batch_no,
    })),
  };
}

/** Warm read-only proof templates, not ERPNext draft documents or stock entries. */
export async function downloadTripPackage(manifest: OfflineManifest, expectedScope: string | null) {
  const issues: { reference: string; message: string }[] = (manifest.download_warnings || []).map((message) => ({ reference: 'download-limit', message }));
  const actionIssues: { reference: string; message: string }[] = [];
  const actionNotes: { reference: string; message: string }[] = [];
  const jobs: { reference: string; action?: boolean; run: () => Promise<void> }[] = [];
  const activeTrips = (manifest.assigned.trips || []).filter((trip) => !['Completed', 'Cancelled'].includes(trip.status));
  for (const trip of activeTrips) jobs.push({
    reference: `driver-options:${trip.name}`,
    action: true,
    run: async () => {
      const notes = await downloadDriverActionOptions(trip.name, expectedScope);
      for (const message of notes || []) actionNotes.push({ reference: trip.name, message });
    },
  });
  const expectedNotes = new Set(activeTrips.flatMap((trip) => trip.stops.filter((stop) => stop.delivery_note).map((stop) => `${trip.name}:${stop.name}`)));
  for (const details of manifest.delivery_notes) {
    const key = `${details.trip.name}:${details.stop.name}`;
    expectedNotes.delete(key);
    jobs.push({ reference: key, run: async () => {
      let complete = details;
      if (details.stop.proof_of_delivery?.docstatus === 1 && !details.proof_of_delivery) complete = await getDeliveryNoteDetails(details.trip.name, details.stop.name);
      if (!complete.delivery_note.items.length) throw new Error('Delivery items have not been downloaded.');
      const proof = customerProofTemplate(complete, manifest.rejection_reasons || []);
      await setCachedValue('delivery-note', key, complete, expectedScope);
      await setCachedValue('proof-of-delivery', key, proof, expectedScope);
    } });
  }
  for (const reference of expectedNotes) issues.push({ reference, message: 'Delivery details were not included in the download.' });
  const seen = new Set<string>();
  for (const trip of activeTrips) for (const stop of trip.stops) for (const task of stop.tasks || []) {
    if (seen.has(task.name) || !['Transfer Receipt', 'Return Pickup', 'Supplier Pickup'].includes(task.task_type) || ['Completed', 'Completed with Variance', 'Failed', 'Cancelled'].includes(task.status)) continue;
    seen.add(task.name);
    jobs.push({ reference: task.name, run: async () => {
      const version = await getCachedValue<{ modified?: string }>('task-download-version', task.name);
      const cached = await getCachedValue('transport-proof', task.name);
      if (task.modified && cached && version?.value.modified === task.modified) return;
      const proof = await prepareTransferProof(task.name, false);
      await setCachedValue('transport-proof', task.name, proof, expectedScope);
      await setCachedValue('task-download-version', task.name, { modified: task.modified }, expectedScope);
    } });
  }
  let next = 0;
  // Bounded concurrency keeps a large trip from flooding the server.
  const worker = async () => {
    while (next < jobs.length) {
      if (await getOfflineScope() !== expectedScope) throw new Error('Your signed-in account changed. Refresh your work.');
      const index = next++;
      if (index >= jobs.length) return;
      const job = jobs[index];
      try { await job.run(); }
      catch (error) {
        if (error instanceof MobileAccessError || await getOfflineScope() !== expectedScope) throw error;
        (job.action ? actionIssues : issues).push({ reference: job.reference, message: error instanceof Error ? error.message : 'This task could not be downloaded.' });
      }
    }
  };
  const results = await Promise.allSettled(Array.from({ length: Math.min(3, jobs.length) }, worker));
  const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failed) throw failed.reason;
  const result = {
    downloaded_at: new Date().toISOString(), data_complete: issues.length === 0,
    document_count: jobs.length, issues, action_issues: actionIssues, action_notes: actionNotes,
  };
  await setCachedValue('trip-package', 'current', result, expectedScope);
  return result;
}
