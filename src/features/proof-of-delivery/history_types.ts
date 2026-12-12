import type { EvidencePhoto, ServerEvidence } from '../evidence/types';

export type ProofHistoryStatus = 'Awaiting Sync' | 'Syncing' | 'Synced' | 'Needs Attention';
export type ProofSummary = {
  key: string;
  operationId?: string;
  name?: string;
  tripName: string;
  stopName?: string;
  taskName?: string;
  proofType: string;
  reference?: string;
  party?: string;
  savedAt: string;
  status: ProofHistoryStatus;
  error?: string;
};
export type ProofHistoryItem = {
  item_code: string; item_name?: string; uom?: string;
  ordered_qty?: number; delivered_qty?: number; rejected_qty?: number;
  rejection_reason?: string; rejection_reason_remarks?: string;
};
export type ProofHistoryDetail = {
  summary: ProofSummary;
  receiverName?: string;
  receiverPhone?: string;
  goodsLocation?: string;
  remarks?: string;
  signatureSvg?: string;
  signatureUrl?: string;
  photos: EvidencePhoto[];
  evidence: ServerEvidence[];
  legacyPhoto?: string;
  items: ProofHistoryItem[];
};
export type ServerProofRecord = {
  name: string; docstatus: number; status?: string; proof_type?: string;
  delivery_trip: string; delivery_stop?: string; transport_trip_task?: string;
  delivery_note?: string; dispatch_stock_entry?: string; return_request?: string;
  customer?: string; party_name?: string; delivery_datetime?: string; modified?: string;
  received_by?: string; receiver_phone?: string; goods_location?: string;
  remarks?: string; notes?: string; signature?: string; delivery_photo?: string;
  evidence?: ServerEvidence[]; items?: ProofHistoryItem[];
};
export type ProofHistoryResult = { proofs: ProofSummary[]; hasMore: boolean; warning?: string };
