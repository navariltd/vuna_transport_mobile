import { getSession } from '../auth/session';
import { getUnlockedOfflineWorkspace, isOfflineNetwork, offlineWorkspaceSelected } from '../auth/offline_workspace';
import { getOfflineDatabase } from './database';
import { storeFrappeSnapshots } from './frappe_store';
import type { SQLiteDatabase } from 'expo-sqlite';

let writes: Promise<unknown> = Promise.resolve();
function writeSerially<T>(operation: () => Promise<T>): Promise<T> {
  const pending = writes.then(operation, operation);
  writes = pending.catch(() => undefined);
  return pending;
}

export async function writeOfflineTransaction<T>(operation: (transaction: SQLiteDatabase) => Promise<T>) {
  const database = await getOfflineDatabase();
  let result: T;
  await writeSerially(() => database.withExclusiveTransactionAsync(async (transaction) => { result = await operation(transaction); }));
  return result!;
}

export type CachedValue<T> = {
  value: T;
  updatedAt: string;
};

export async function getOfflineScope() {
  const session = await getSession();
  const workspace = await getUnlockedOfflineWorkspace();
  if (workspace && session && (session.siteUrl !== workspace.siteUrl || session.user !== workspace.user)) return null;
  if (isOfflineNetwork() || offlineWorkspaceSelected()) return workspace ? `${workspace.siteUrl}|${workspace.user}` : null;
  const owner = session || workspace;
  return owner ? `${owner.siteUrl}|${owner.user}` : null;
}

export async function setCachedValue<T>(namespace: string, key: string, value: T, expectedScope?: string | null, expectedSnapshot?: CachedValue<T> | null) {
  const scope = await getOfflineScope();
  if (expectedScope !== undefined && scope !== expectedScope) throw new Error('Your signed-in account changed. Refresh before saving downloaded work.');
  if (!scope) return;

  const updatedAt = new Date().toISOString();
  const database = await getOfflineDatabase();
  let stored = false;
  await writeSerially(() => database.withExclusiveTransactionAsync(async (transaction) => {
    if (expectedSnapshot !== undefined) {
      const current = await transaction.getFirstAsync<{ payload: string; updated_at: string }>('SELECT payload, updated_at FROM offline_cache WHERE scope=? AND namespace=? AND cache_key=?', scope, namespace, key);
      if ((current?.updated_at ?? null) !== (expectedSnapshot?.updatedAt ?? null)
        || (current?.payload ?? null) !== (expectedSnapshot ? JSON.stringify(expectedSnapshot.value) : null)) return;
    }
    if (expectedScope !== undefined) {
      const pending = await transaction.getFirstAsync<{ count: number }>("SELECT COUNT(*) AS count FROM offline_outbox WHERE scope=? AND status != 'Completed'", scope);
      if (pending && pending.count > 0) return;
      // Bulk package fan-out has no request-time snapshot fence. After a local
      // acknowledgement, only a fenced read-through may replace its trip state.
      if (expectedSnapshot === undefined && ['delivery-trip', 'delivery-note', 'offline-manifest'].includes(namespace)) {
        const debt = await transaction.getFirstAsync<{ count: number }>(
          "SELECT COUNT(*) AS count FROM offline_cache WHERE scope=? AND namespace='trip-revision' AND json_extract(payload, '$.needs_refresh')=1",
          scope,
        );
        if (debt?.count) return;
      }
    }
    await transaction.runAsync(
      `INSERT INTO offline_cache (scope, namespace, cache_key, payload, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(scope, namespace, cache_key)
       DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
      scope,
      namespace,
      key,
      JSON.stringify(value),
      updatedAt,
    );
    await storeFrappeSnapshots(transaction, scope, namespace, value, updatedAt);
    stored = true;
  }));
  return stored;
}

export async function getCachedValue<T>(namespace: string, key: string): Promise<CachedValue<T> | null> {
  const scope = await getOfflineScope();
  if (!scope) return null;

  const database = await getOfflineDatabase();
  const row = await database.getFirstAsync<{ payload: string; updated_at: string }>(
    `SELECT payload, updated_at
       FROM offline_cache
      WHERE scope = ? AND namespace = ? AND cache_key = ?`,
    scope,
    namespace,
    key,
  );
  if (!row) return null;

  try {
    return { value: JSON.parse(row.payload) as T, updatedAt: row.updated_at };
  } catch {
    await database.runAsync(
      'DELETE FROM offline_cache WHERE scope = ? AND namespace = ? AND cache_key = ?',
      scope,
      namespace,
      key,
    );
    return null;
  }
}

export async function clearCurrentOfflineCache() {
  const scope = await getOfflineScope();
  if (!scope) return;
  const database = await getOfflineDatabase();
  await writeSerially(() => database.withExclusiveTransactionAsync(async (transaction) => {
    await transaction.runAsync('DELETE FROM offline_cache WHERE scope = ?', scope);
    await transaction.runAsync('DELETE FROM offline_document_sync WHERE scope = ?', scope);
    await transaction.runAsync('DELETE FROM frappe_documents WHERE scope = ?', scope);
  }));
}
