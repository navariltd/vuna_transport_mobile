import type { EvidencePhoto } from '../evidence/types';
import type { TransferProof } from '../trips/api';
import type { ProofOfDeliveryDraft } from '../trips/types';

export type PODFormItem = {
  sourceDocument?: string;
  id: string; itemCode: string; itemName?: string; batch?: string; uom: string;
  planned: number; accepted: string; rejected: string; recordMissing?: boolean;
  reason?: string; reasonNotes?: string; serials?: string; availableSerials?: string;
  rejectedSerials?: string; custody?: string; depotRejected?: string; depotSerials?: string;
  captureBatch?: boolean; captureSerials?: boolean;
};
export type PODFormDraft = {
  goodsLocation?: string;
  mode: 'customer' | 'depot' | 'pickup'; party: string; reference: string;
  receivedBy: string; phone: string; remarks: string; rejectionReasons: string[];
  items: PODFormItem[];
};
export type PODFormSubmission = {
  draft: PODFormDraft; signatureSvg: string | null; photos: EvidencePhoto[]; photo?: { uri: string; filename: string } | null;
};

export const CUSTOMER_GOODS_LOCATIONS = [
  'Still With Vehicle', 'Left With Customer', 'Held By Transporter',
  'Returned To Depot', 'Transferred To Another Vehicle', 'Split Custody',
] as const;
export const DEFAULT_CUSTOMER_GOODS_LOCATION = 'Still With Vehicle';

export function rejectedQuantity(item: PODFormItem, mode: PODFormDraft['mode']) {
  return mode === 'pickup' ? 0 : mode === 'depot' && item.recordMissing ? Number(item.rejected) : Math.max(item.planned - Number(item.accepted), 0);
}

/** Balance ordinary deliveries; explicit depot shortages retain independent quantities. */
export function rejectedQuantityInputError(item: PODFormItem, value: string) {
  const amount = Number(value);
  return !value.trim() || !Number.isFinite(amount) || amount < 0 || amount > item.planned
    ? `Enter a rejected quantity between 0 and ${item.planned}.`
    : undefined;
}

export function editRejectedQuantity(item: PODFormItem, mode: PODFormDraft['mode'], value: string): PODFormItem {
  if (mode === 'pickup') return item;
  if (rejectedQuantityInputError(item, value)) return { ...item, rejected: '' };
  if (mode === 'depot' && item.recordMissing) return { ...item, rejected: value };
  const amount = Number(value);
  const accepted = String(Number((item.planned - amount).toPrecision(15)));
  return { ...item, rejected: value, accepted };
}
/** Explicit bulk action; each row retains its own reason for posting and later overrides. */
export function applySharedRejectionReason(draft: PODFormDraft, reason: string): PODFormDraft {
  if (!draft.rejectionReasons.includes(reason)) return draft;
  return { ...draft, items: draft.items.map((item) => rejectedQuantity(item, draft.mode) > 0 ? { ...item, reason } : item) };
}
export function depotRejectedQuantity(item: PODFormItem, rejected: number) {
  return rejected <= 0 ? 0 : item.custody === 'All received by depot' ? rejected : item.custody === 'Split between depot and vehicle' ? Number(item.depotRejected) : 0;
}
export function validatePODForm(draft: PODFormDraft) {
  const errors: Record<string, string> = {};
  if (draft.mode === 'customer' && draft.items.some((item) => rejectedQuantity(item, draft.mode) > 0)
    && !CUSTOMER_GOODS_LOCATIONS.some((location) => location === (draft.goodsLocation || DEFAULT_CUSTOMER_GOODS_LOCATION))) {
    errors.goodsLocation = 'Select Goods Location for the rejected goods.';
  }
  if (!draft.receivedBy.trim()) errors.receivedBy = draft.mode === 'pickup' ? 'Enter the name of the person releasing the goods.' : 'Enter the receiver name.';
  for (const item of draft.items) {
    const accepted = Number(item.accepted);
    const rejected = rejectedQuantity(item, draft.mode);
    if (!item.accepted.trim() || !Number.isFinite(accepted) || accepted < 0 || accepted > item.planned) errors[`quantity.${item.id}`] = `Enter a quantity between 0 and ${item.planned}.`;
    if (!Number.isFinite(rejected) || rejected < 0 || accepted + rejected > item.planned || (item.recordMissing && !item.rejected.trim())) errors[`rejected.${item.id}`] = 'Accepted plus rejected cannot exceed the planned quantity.';
    if (draft.mode !== 'pickup') {
      const inputError = rejectedQuantityInputError(item, item.rejected);
      if (inputError) errors[`rejected.${item.id}`] = inputError;
    }
    if (rejected > 0 && !item.reason && !item.reasonNotes?.trim() && !draft.remarks.trim()) errors[`rejection.${item.id}`] = 'Select a rejection reason or explain it in Remarks.';
    if (draft.mode === 'depot' && rejected > 0 && item.custody === 'Split between depot and vehicle') {
      const depot = depotRejectedQuantity(item, rejected);
      if (!item.depotRejected?.trim() || !Number.isFinite(depot) || depot <= 0 || depot >= rejected) errors[`custody.${item.id}`] = 'Enter a depot quantity greater than zero and less than the rejected quantity.';
    }
    if (item.planned - accepted - rejected > 0.000001 && !draft.remarks.trim()) errors.remarks = draft.mode === 'pickup' ? 'Explain the uncollected quantity.' : 'Explain the missing or unaccounted quantity.';
  }
  return errors;
}

export function customerForm(pod: ProofOfDeliveryDraft): PODFormDraft {
  return { mode: 'customer', goodsLocation: pod.goods_location || DEFAULT_CUSTOMER_GOODS_LOCATION, party: pod.customer, reference: pod.delivery_note, receivedBy: pod.received_by || '', phone: pod.receiver_phone || '', remarks: pod.remarks || '', rejectionReasons: pod.rejection_reasons,
    items: pod.items.map((item) => ({ id: item.name, itemCode: item.item_code, itemName: item.item_name, batch: item.batch_no, uom: item.uom, planned: item.ordered_qty, accepted: String(item.delivered_qty), rejected: String(item.rejected_qty || 0), reason: item.rejection_reason, reasonNotes: item.rejection_reason_remarks })) };
}
export function applyCustomerForm(pod: ProofOfDeliveryDraft, draft: PODFormDraft): ProofOfDeliveryDraft {
  return { ...pod, goods_location: draft.items.some((item) => rejectedQuantity(item, draft.mode) > 0) ? draft.goodsLocation || DEFAULT_CUSTOMER_GOODS_LOCATION : '', received_by: draft.receivedBy.trim(), receiver_phone: draft.phone.trim(), remarks: draft.remarks.trim(), items: pod.items.map((item) => {
    const form = draft.items.find((row) => row.id === item.name)!;
    return { ...item, delivered_qty: Number(form.accepted), rejected_qty: rejectedQuantity(form, draft.mode), rejection_reason: form.reason, rejection_reason_remarks: form.reasonNotes || (!form.reason && rejectedQuantity(form, draft.mode) > 0 ? draft.remarks.trim() : undefined) };
  }) };
}
export function transportForm(proof: TransferProof, party: string): PODFormDraft {
  const mode = ['Return Pickup', 'Supplier Pickup'].includes(proof.task_type) ? 'pickup' : 'depot';
  return { mode, party, reference: proof.reference_name || proof.return_request || '', receivedBy: proof.received_by || '', phone: proof.receiver_phone || '', remarks: proof.remarks || '', rejectionReasons: proof.rejection_reasons || [],
    items: proof.items.map((item, index) => ({ id: String(index), itemCode: item.item_code, itemName: item.item_name, sourceDocument: item.source_document, batch: item.batch_no, uom: item.uom, planned: item.planned_qty, accepted: String(item.qty), rejected: String(item.rejected_qty || 0), recordMissing: mode === 'depot' && item.qty + (item.rejected_qty || 0) < item.planned_qty,
      captureBatch: Boolean(proof.capture_identity && item.has_batch_no), captureSerials: Boolean(proof.capture_identity && item.has_serial_no), reason: item.rejection_reason, reasonNotes: item.rejection_reason_remarks, serials: item.serial_no, availableSerials: item.serial_no || item.rejected_serial_no,
      rejectedSerials: item.rejected_serial_no, custody: item.rejected_goods_handling || 'All remain on vehicle', depotRejected: String(item.depot_received_rejected_qty || 0), depotSerials: item.depot_received_rejected_serial_no })) };
}
export function transportPayload(proof: TransferProof, draft: PODFormDraft, requestId: string) {
  return { request_id: requestId, received_by: draft.receivedBy.trim(), receiver_phone: draft.phone.trim(), remarks: draft.remarks.trim(), items: proof.items.map((row, index) => {
    const item = draft.items[index];
    const rejected = rejectedQuantity(item, draft.mode);
    return { source_row: row.source_row, batch_no: proof.capture_identity ? item.batch : row.batch_no, delivered_qty: Number(item.accepted), serial_no: item.serials,
      rejected_qty: rejected, rejected_serial_no: rejected ? item.rejectedSerials : '', rejected_goods_handling: item.custody,
      depot_received_rejected_qty: depotRejectedQuantity(item, rejected), depot_received_rejected_serial_no: rejected ? item.depotSerials : '',
      rejection_reason: item.reason, rejection_reason_remarks: item.reasonNotes?.trim() || draft.remarks.trim() };
  }) };
}
