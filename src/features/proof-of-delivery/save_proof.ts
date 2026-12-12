import type { EvidencePhoto } from '../evidence/types';
import { requestOfflineSync } from '../../offline/sync';
import { queueProofEvidence } from './queue_evidence';

/** Resolves after durable device storage, never after a server round trip. */
export async function saveProofOnDevice<T>(
  type: string, key: string, scope: string | null, photos: EvidencePhoto[],
  payload: (saved: EvidencePhoto[]) => T,
) {
  const operationId = await queueProofEvidence(type, key, scope, photos, payload);
  try { requestOfflineSync(); } catch { /* The proof is already durable; reconnect or Sync Center can retry. */ }
  return operationId;
}
