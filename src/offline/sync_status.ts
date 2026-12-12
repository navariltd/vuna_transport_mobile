type SyncStatusInput = {
  isResolved: boolean;
  isOffline: boolean;
  pendingCount: number;
  downloadComplete: boolean | null;
  hasSession: boolean | null;
  readFailed?: boolean;
  isDownloading?: boolean;
  isSyncing?: boolean;
  actionIssueCount?: number;
};

export function syncStatus(input: SyncStatusInput) {
  if (!input.isResolved) return { label: 'Checking…', tone: 'neutral', icon: 'sync-outline' } as const;
  if (input.isOffline) return { label: 'Offline', tone: 'warning', icon: 'cloud-offline-outline' } as const;
  if (input.hasSession === false) return { label: 'Sign in', tone: 'warning', icon: 'log-in-outline' } as const;
  if (input.readFailed) return { label: 'Check sync', tone: 'warning', icon: 'alert-circle-outline' } as const;
  if (input.hasSession === null) return { label: 'Checking…', tone: 'neutral', icon: 'sync-outline' } as const;
  if (input.isSyncing) return { label: 'Syncing…', tone: 'neutral', icon: 'sync-outline' } as const;
  if (input.isDownloading) return { label: 'Downloading…', tone: 'neutral', icon: 'cloud-download-outline' } as const;
  if (input.pendingCount > 0) return { label: `${input.pendingCount} pending`, tone: 'neutral', icon: 'sync-outline' } as const;
  if (input.downloadComplete === false) return { label: 'Incomplete', tone: 'warning', icon: 'cloud-download-outline' } as const;
  if (input.downloadComplete === null) return { label: 'Not downloaded', tone: 'warning', icon: 'cloud-download-outline' } as const;
  if (input.actionIssueCount) return { label: 'Check options', tone: 'warning', icon: 'alert-circle-outline' } as const;
  return { label: 'Synced', tone: 'success', icon: 'cloud-done-outline' } as const;
}
