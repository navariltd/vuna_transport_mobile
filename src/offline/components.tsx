import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from '../shared/theme';
import { useConnectivity } from './connectivity';
import { getPendingOfflineOperationCount } from './outbox';
import { getCachedValue, getOfflineScope } from './cache';
import { getSession, subscribeToSessionChange } from '../auth/session';
import { subscribeToOfflineWorkspace } from '../auth/offline_workspace';
import { syncStatus } from './sync_status';
import { getSyncActivity, subscribeToSyncActivity } from './sync_activity';
import type { OfflinePackageStatus } from './work_package';

export function OfflineBadge() {
  return (
    <View accessibilityLabel="Showing saved offline information" style={styles.offlineBadge}>
      <Ionicons color={colors.warning} name="cloud-offline-outline" size={14} />
      <Text style={styles.offlineBadgeText}>Offline</Text>
    </View>
  );
}

export function ConnectivityBadge() {
  const { isOffline } = useConnectivity();
  return isOffline ? <OfflineBadge /> : null;
}

export function SyncStatusPill() {
  const { isOffline, isResolved } = useConnectivity();
  const [state, setState] = useState<{ pendingCount: number; downloadComplete: boolean | null; hasSession: boolean | null; readFailed: boolean; isDownloading: boolean; isSyncing: boolean; actionIssueCount: number }>({
    pendingCount: 0, downloadComplete: null, hasSession: null, readFailed: false, isDownloading: false, isSyncing: false, actionIssueCount: 0,
  });

  useEffect(() => {
    let mounted = true;
    let version = 0;
    const refresh = async () => {
      const current = ++version;
      try {
        const scope = await getOfflineScope();
        const [pendingCount, download, session] = await Promise.all([
          getPendingOfflineOperationCount(),
          getCachedValue<OfflinePackageStatus>('trip-package', 'current'),
          getSession(),
        ]);
        if (mounted && current === version && scope === await getOfflineScope()) setState({
          ...getSyncActivity(scope), pendingCount, downloadComplete: download?.value.data_complete ?? null, hasSession: Boolean(session), readFailed: false,
          actionIssueCount: Array.isArray(download?.value.action_issues) ? download.value.action_issues.length : 0,
        });
      } catch {
        if (mounted && current === version) setState((previous) => ({ ...previous, readFailed: true }));
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    const activityChange = subscribeToSyncActivity(() => { void refresh(); });
    const sessionChange = subscribeToSessionChange(() => { void refresh(); });
    const workspaceChange = subscribeToOfflineWorkspace(() => { void refresh(); });
    return () => {
      mounted = false;
      clearInterval(timer);
      activityChange(); sessionChange(); workspaceChange();
    };
  }, [isOffline]);

  const status = syncStatus({ ...state, isOffline, isResolved });
  const warning = status.tone === 'warning';
  const success = status.tone === 'success';
  return (
    <Pressable
      accessibilityLabel={`${status.label}. Open synchronization center for details.`}
      accessibilityRole="button"
      hitSlop={10}
      accessibilityHint={state.isDownloading || state.isSyncing ? 'Keep your internet connection on until synchronization finishes.' : undefined}
      onPress={() => router.push('/sync-center' as never)}
      style={[styles.pill, warning && styles.pillOffline]}
    >
      <Ionicons
        color={warning ? colors.warning : success ? colors.success : colors.muted}
        name={status.icon}
        size={14}
      />
      <Text style={[styles.pillText, success && styles.pillTextSynced, warning && styles.pillTextOffline]}>
        {status.label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignItems: 'center',
    backgroundColor: colors.divider,
    borderRadius: 99,
    flexDirection: 'row',
    gap: 5,
    marginLeft: 'auto',
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  pillOffline: { backgroundColor: colors.warningSoft },
  pillText: { color: colors.muted, fontFamily: 'Inter_600SemiBold', fontSize: 10 },
  pillTextSynced: { color: colors.success },
  pillTextOffline: { color: colors.warning },
  offlineBadge: {
    alignItems: 'center',
    backgroundColor: colors.warningSoft,
    borderRadius: 99,
    flexDirection: 'row',
    gap: 5,
    marginLeft: 'auto',
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  offlineBadgeText: { color: colors.warning, fontFamily: 'Inter_600SemiBold', fontSize: 10 },
});
