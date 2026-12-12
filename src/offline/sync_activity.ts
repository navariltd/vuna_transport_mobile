type Activity = 'download' | 'upload';
const active = new Map<string, { download: number; upload: number }>();
const listeners = new Set<() => void>();

export function getSyncActivity(scope: string | null) {
  const counts = scope ? active.get(scope) : undefined;
  return { isDownloading: Boolean(counts?.download), isSyncing: Boolean(counts?.upload) };
}

export function subscribeToSyncActivity(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Running tasks are transient; pending work remains durable in the outbox.
export function beginSyncActivity(scope: string | null, kind: Activity) {
  if (!scope) return () => {};
  const counts = active.get(scope) || { download: 0, upload: 0 };
  counts[kind] += 1;
  active.set(scope, counts);
  for (const listener of listeners) listener();
  let finished = false;
  return () => {
    if (finished) return;
    finished = true;
    counts[kind] -= 1;
    if (!counts.download && !counts.upload) active.delete(scope);
    for (const listener of listeners) listener();
  };
}
