import { isConnectivityFailure } from '../auth/session';
import { getCachedValue, getOfflineScope, setCachedValue } from './cache';
import { getPendingOfflineOperationCount } from './outbox';

export type ReadThroughResult<T> = {
  data: T;
  source: 'server' | 'cache';
  cachedAt?: string;
};

export async function readThroughCache<T>(
  namespace: string,
  key: string,
  loader: () => Promise<T>,
  options: { preferCache?: boolean } = {},
): Promise<ReadThroughResult<T>> {
  const scope = await getOfflineScope();
  const cached = await getCachedValue<T>(namespace, key);
  if (await getOfflineScope() !== scope) throw new Error('Your signed-in account changed. Refresh your work.');
  // Never replace the local view of pending work with an older server snapshot.
  if (cached && (options.preferCache || await getPendingOfflineOperationCount() > 0)) {
    return { data: cached.value, source: 'cache', cachedAt: cached.updatedAt };
  }
  try {
    const data = await loader();
    // An account/site change during the request must not cache another owner's data.
    if (await getOfflineScope() !== scope) throw new Error('Your signed-in account changed. Refresh your work.');
    // A proof may have been queued while this download was in flight.
    if (cached && await getPendingOfflineOperationCount() > 0) return { data: cached.value, source: 'cache', cachedAt: cached.updatedAt };
    const stored = await setCachedValue(namespace, key, data, scope, cached);
    if (stored === false) {
      const latest = await getCachedValue<T>(namespace, key);
      if (latest) return { data: latest.value, source: 'cache', cachedAt: latest.updatedAt };
      throw new Error('Saved work changed while downloading. Refresh before continuing.');
    }
    return { data, source: 'server' };
  } catch (error) {
    if (!isConnectivityFailure(error)) throw error;
    if (await getOfflineScope() !== scope) throw error;
    if (!cached) throw error;
    return { data: cached.value, source: 'cache', cachedAt: cached.updatedAt };
  }
}
