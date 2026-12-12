import type { EvidencePhoto } from '../evidence/types';
import { getOfflineScope } from '../../offline/cache';
import { persistEvidencePhotos, removeEvidencePhotos } from '../../offline/evidence';
import { enqueueOfflineOperation, getActiveOfflineOperation } from '../../offline/outbox';

export async function assertProofOwner(scope: string | null) {
  if (!scope || await getOfflineScope() !== scope) throw new Error('Your signed-in account changed or workspace is locked. Reopen this proof in the original account.');
}

const saving = new Map<string, Promise<string>>();
/** Once enqueued, the outbox owns the document copies, including on network failure. */
export function queueProofEvidence<T>(
  type: string, key: string, scope: string | null, photos: EvidencePhoto[],
  payload: (saved: EvidencePhoto[]) => T,
): Promise<string> {
  const lockKey = `${scope}:${type}:${key}`;
  const running = saving.get(lockKey);
  if (running) return running;
  const pending = (async () => {
    await assertProofOwner(scope);
    const existing = await getActiveOfflineOperation(type, key);
    await assertProofOwner(scope);
    if (existing) return existing.operationId;
    const saved = await persistEvidencePhotos(photos);
    try {
      await assertProofOwner(scope);
      const queued = await getActiveOfflineOperation(type, key);
      await assertProofOwner(scope);
      if (queued) { removeEvidencePhotos(saved); return queued.operationId; }
      return await enqueueOfflineOperation(type, key, payload(saved));
    } catch (error) {
      removeEvidencePhotos(saved);
      throw error;
    }
  })();
  saving.set(lockKey, pending);
  void pending.finally(() => { if (saving.get(lockKey) === pending) saving.delete(lockKey); }).catch(() => undefined);
  return pending;
}
