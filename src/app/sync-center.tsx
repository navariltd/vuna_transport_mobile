import { SafeScreen } from '../shared/safe_screen';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ScreenHeader, StateView } from '../features/trips/components';
import { useConnectivity } from '../offline/connectivity';
import {
  clearCompletedOfflineOperations,
  getOfflineOperations,
  type OfflineOperation,
  type OfflineOperationStatus,
  updateOfflineOperation,
} from '../offline/outbox';
import {
  type OfflinePODPayload,
  synchronizeOfflineOperation,
  synchronizePendingOperations,
} from '../offline/sync';
import { colors, radius, spacing } from '../shared/theme';
import { getCachedValue, getOfflineScope } from '../offline/cache';
import type { OfflinePackageStatus } from '../offline/work_package';
import { getSyncActivity, subscribeToSyncActivity } from '../offline/sync_activity';

export default function SyncCenterScreen() {
  const [fontsLoaded] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  const { isOffline } = useConnectivity();
  const [operations, setOperations] = useState<OfflineOperation[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [activeOperation, setActiveOperation] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [download, setDownload] = useState<OfflinePackageStatus | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);
  const actionBusy = useRef(false);
  const [transfer, setTransfer] = useState({ isSyncing: false, isDownloading: false });

  const load = useCallback(async () => {
    try {
      setError('');
      const scope = await getOfflineScope();
      const [saved, packageStatus] = await Promise.all([
        getOfflineOperations(), getCachedValue<OfflinePackageStatus>('trip-package', 'current'),
      ]);
      if (scope !== await getOfflineScope()) return;
      setOperations(saved);
      setDownload(packageStatus?.value || null);
      setTransfer(getSyncActivity(scope));
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : 'Could not load synchronization history.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void load();
    return subscribeToSyncActivity(() => { void load(); });
  }, [load]));

  const counts = useMemo(() => operations.reduce<Record<OfflineOperationStatus, number>>(
    (summary, operation) => ({ ...summary, [operation.status]: summary[operation.status] + 1 }),
    { Pending: 0, Syncing: 0, Failed: 0, 'Needs Attention': 0, Completed: 0 },
  ), [operations]);
  const outstanding = counts.Pending + counts.Syncing + counts.Failed + counts['Needs Attention'];
  const automaticallyRetryable = counts.Pending + counts.Failed;
  const downloadIssues = Array.isArray(download?.issues) ? download.issues : [];
  const actionIssues = Array.isArray(download?.action_issues) ? download.action_issues : [];
  const attention = operations.filter(operation => ['Failed', 'Needs Attention'].includes(operation.status));
  const waiting = operations.filter(operation => ['Pending', 'Syncing'].includes(operation.status));
  const completed = operations.filter(operation => operation.status === 'Completed');
  const downloadIncomplete = Boolean(download && (!download.data_complete || actionIssues.length));
  const busy = syncing || Boolean(activeOperation) || transfer.isSyncing;

  const syncAll = async () => {
    if (actionBusy.current || !automaticallyRetryable) return;
    if (isOffline) return Alert.alert('You are offline', 'Connect to the internet before synchronizing.');
    actionBusy.current = true;
    setSyncing(true);
    let failure = '';
    try {
      await synchronizePendingOperations();
    } catch (exception) {
      failure = exception instanceof Error ? exception.message : 'Could not synchronize. Try again.';
    } finally {
      actionBusy.current = false;
      setSyncing(false);
    }
    await load();
    if (failure) setError(failure);
  };

  const retry = async (operation: OfflineOperation) => {
    if (actionBusy.current || !['Pending', 'Failed', 'Needs Attention'].includes(operation.status)) return;
    if (isOffline) return Alert.alert('You are offline', 'Connect to the internet before retrying.');
    actionBusy.current = true;
    setActiveOperation(operation.operationId);
    try {
      if (await getOfflineScope() !== operation.scope) throw new Error('Your account changed. Reopen Sync Center.');
      await updateOfflineOperation(operation.operationId, { status: 'Pending', lastError: null });
      await synchronizeOfflineOperation(operation.operationId);
    } catch (exception) {
      Alert.alert('Could not synchronize', exception instanceof Error ? exception.message : 'Please try again.');
    } finally {
      actionBusy.current = false;
      setActiveOperation(null);
      await load();
    }
  };

  const clearHistory = () => Alert.alert(
    'Clear completed history?',
    'This removes completed synchronization records from this device. It does not delete server documents.',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: async () => {
          try { await clearCompletedOfflineOperations(); await load(); }
          catch (exception) { setError(exception instanceof Error ? exception.message : 'Could not clear completed history.'); }
        },
      },
    ],
  );

  if (!fontsLoaded || loading) return <SafeScreen style={styles.screen}><StateView loading /></SafeScreen>;

  const summaryTitle = busy ? 'Syncing…' : transfer.isDownloading ? 'Downloading…' : error ? 'Sync status unavailable' : isOffline ? 'Offline' : outstanding ? 'Saved work' : downloadIncomplete ? 'Offline data incomplete' : download?.data_complete ? 'All synced' : 'No pending uploads';
  const summaryText = [waiting.length ? waiting.length + ' waiting' : '', attention.length ? attention.length + ' need attention' : ''].filter(Boolean).join(' · ');
  const summaryIcon = busy ? 'sync' : transfer.isDownloading ? 'cloud-download-outline' : isOffline ? 'cloud-offline-outline' : outstanding ? 'time-outline' : downloadIncomplete ? 'cloud-download-outline' : 'cloud-done-outline';
  const summaryColor = error ? colors.danger : isOffline || downloadIncomplete ? colors.warning : outstanding || busy || transfer.isDownloading ? colors.primary : colors.success;

  return <SafeScreen style={styles.screen}>
    <StatusBar style="dark" />
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl onRefresh={() => { setRefreshing(true); void load(); }} refreshing={refreshing} colors={[colors.primary]} tintColor={colors.primary} />}>
      <ScreenHeader back title="Sync Center" />
      <View style={styles.overview}>
        <View style={styles.overviewIcon}><Ionicons name={summaryIcon} color={summaryColor} size={24} /></View>
        <View style={styles.connectionCopy}><Text accessibilityLiveRegion="polite" style={styles.overviewTitle}>{summaryTitle}</Text>{summaryText ? <Text style={styles.metadata}>{summaryText}</Text> : isOffline ? <Text style={styles.metadata}>Saved work stays on this device.</Text> : null}</View>
        {!isOffline && (automaticallyRetryable > 0 || syncing) ? <Pressable accessibilityRole="button" accessibilityLabel="Sync now" disabled={busy} onPress={() => { void syncAll(); }} style={[styles.syncButton, busy && styles.buttonDisabled]}>{busy ? <ActivityIndicator color={colors.onPrimary} size="small" /> : <Ionicons name="sync" size={17} color={colors.onPrimary} />}<Text style={styles.syncButtonText}>{busy ? 'Syncing…' : 'Sync now'}</Text></Pressable> : null}
      </View>

      {download && !download.data_complete ? <DownloadIssues title="Offline download incomplete" issues={downloadIssues} /> : null}
      {actionIssues.length ? <DownloadIssues title="Offline options incomplete" issues={actionIssues} /> : null}
      {error ? <StateView error={error} onRetry={load} /> : null}

      {attention.length ? <><Text style={styles.listTitle}>Needs attention · {attention.length}</Text>{attention.map(operation => <OperationCard key={operation.operationId} operation={operation} busy={activeOperation === operation.operationId} disabled={isOffline || busy} onRetry={() => { void retry(operation); }} />)}</> : null}
      {waiting.length ? <><Text style={styles.listTitle}>Waiting · {waiting.length}</Text>{waiting.map(operation => <OperationCard key={operation.operationId} operation={operation} busy={activeOperation === operation.operationId} disabled={isOffline || busy} onRetry={() => { void retry(operation); }} />)}</> : null}

      {completed.length ? <View style={styles.completedSection}>
        <Pressable accessibilityRole="button" accessibilityLabel="Completed history" accessibilityState={{ expanded: showCompleted }} onPress={() => setShowCompleted(value => !value)} style={styles.historyToggle}><Ionicons name="checkmark-circle-outline" size={19} color={colors.muted} /><Text style={styles.historyTitle}>Completed</Text><Text style={styles.historyCount}>{completed.length}</Text><Ionicons name={showCompleted ? 'chevron-up' : 'chevron-down'} size={17} color={colors.muted} /></Pressable>
        {showCompleted ? <><View style={styles.historyTools}><Pressable accessibilityRole="button" accessibilityLabel="Clear completed history" onPress={clearHistory} style={styles.clearAction}><Text style={styles.clearText}>Clear completed</Text></Pressable></View>{completed.map(operation => <OperationCard key={operation.operationId} operation={operation} busy={false} disabled onRetry={() => undefined} />)}</> : null}
      </View> : null}
      {!operations.length && !error ? <View style={styles.empty}><Text style={styles.emptyTitle}>No saved activity</Text></View> : null}
    </ScrollView>
  </SafeScreen>;
}

function DownloadIssues({ title, issues }: { title: string; issues: { reference: string; message: string }[] }) {
  return <View style={styles.warning}>
    <Ionicons color={colors.warning} name="cloud-download-outline" size={19} />
    <View style={styles.connectionCopy}><Text style={styles.warningTitle}>{title}</Text><Text style={styles.warningText}>Refresh Home online to retry.</Text>
      {issues.slice(0, 5).map((issue, index) => <Text key={index} style={styles.warningText}>{issue.reference}: {issue.message}</Text>)}
      {issues.length > 5 ? <Text style={styles.warningText}>And {issues.length - 5} more.</Text> : null}
    </View>
  </View>;
}

function OperationCard({ operation, busy, disabled, onRetry }: { operation: OfflineOperation; busy: boolean; disabled: boolean; onRetry: () => void }) {
  const payload = operation.payload as Partial<OfflinePODPayload> & { server_result?: { name?: string; doctype?: string } };
  const reviewable = operation.operationType === 'submit_pod' && payload.tripName && payload.stopName && operation.status !== 'Completed';
  const retryable = ['Pending', 'Failed', 'Needs Attention'].includes(operation.status);
  const actionRoute: Record<string, string> = { report_incident: 'incidents', create_material_request: 'requests/material-request', create_fuel_request: 'requests/fuel-request' };
  const savedActionPath = payload.tripName && actionRoute[operation.operationType]
    ? `/trips/${encodeURIComponent(payload.tripName)}/${actionRoute[operation.operationType]}?operationId=${encodeURIComponent(operation.operationId)}` : undefined;
  const titles: Record<string, string> = {
    submit_pod: 'Proof of Delivery', submit_transport_pod: 'Pickup / transfer handover',
    start_trip: 'Trip start', complete_trip: 'Trip completion', report_incident: 'Vehicle incident',
    create_material_request: 'Material request', create_fuel_request: 'Fuel request',
  };
  const title = titles[operation.operationType] || operation.operationType;
  const result = payload.server_result;
  const reference = payload.pod?.delivery_note || result?.name || (operation.entityKey !== operation.operationId ? operation.entityKey : payload.tripName) || 'Saved on this device';
  const review = () => {
    if (operation.status === 'Completed' && result?.name && ['Material Request', 'Expense Claim'].includes(result.doctype || '')) {
      router.push({ pathname: '/requests/[doctype]/[name]', params: { doctype: result.doctype!, name: result.name } });
    } else if (savedActionPath) router.push(savedActionPath as never);
    else if (reviewable) router.push(`/trips/${encodeURIComponent(payload.tripName!)}/stops/${encodeURIComponent(payload.stopName!)}/pod` as never);
  };

  return <View style={styles.operationCard}>
    <View style={styles.operationHeader}>
      <View style={styles.operationTitleCopy}>
        <Text style={styles.operationTitle}>{title}</Text>
      </View>
      <OperationStatus status={operation.status} />
    </View>
    <Text style={styles.operationReference}>{reference}</Text>
    {payload.pod?.customer ? <Text style={styles.customer}>{payload.pod.customer}</Text> : null}
    <Text style={styles.metadata}>{formatTimestamp(operation.updatedAt)}{operation.attemptCount > 1 ? ' · ' + operation.attemptCount + ' attempts' : ''}</Text>
    {operation.lastError ? <View style={styles.errorBox}><Ionicons color={colors.danger} name="alert-circle-outline" size={17} /><Text style={styles.errorText}>{operation.lastError}</Text></View> : null}
    {reviewable || savedActionPath || retryable ? <View style={styles.actions}>
      {savedActionPath || reviewable ? <Pressable accessibilityRole="button" accessibilityLabel={'Review ' + reference} onPress={review} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>Review</Text><Ionicons name="arrow-forward" size={16} color={colors.primary} /></Pressable> : null}
      {retryable ? <Pressable accessibilityRole="button" accessibilityLabel={'Retry ' + reference} disabled={busy || disabled} onPress={onRetry} style={[styles.retryButton, (busy || disabled) && styles.buttonDisabled]}>{busy ? <ActivityIndicator color={colors.primary} size="small" /> : <><Ionicons color={colors.primary} name="refresh" size={16} /><Text style={styles.retryButtonText}>Retry</Text></>}</Pressable> : null}
    </View> : null}
  </View>;
}

function OperationStatus({ status }: { status: OfflineOperationStatus }) {
  const attention = ['Failed', 'Needs Attention'].includes(status);
  const completed = status === 'Completed';
  return <View style={[styles.status, attention && styles.statusAttention, completed && styles.statusComplete]}><Text style={[styles.statusText, attention && styles.statusTextAttention, completed && styles.statusTextComplete]}>{status}</Text></View>;
}

function formatTimestamp(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.background, flex: 1 },
  content: { flexGrow: 1, padding: spacing.md, paddingBottom: spacing.lg, paddingTop: 16 },
  overview: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 20, marginBottom: 8 },
  overviewIcon: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 20, backgroundColor: colors.surface },
  overviewTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 17 },
  connectionCopy: { flex: 1 },
  warning: { flexDirection: 'row', gap: 10, padding: 12, marginBottom: 12, borderRadius: radius.sm, backgroundColor: colors.warningSoft },
  warningTitle: { color: colors.warning, fontFamily: 'Inter_500Medium', fontSize: 13 },
  warningText: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 18, marginTop: 4 },
  syncButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, minHeight: 44, paddingHorizontal: 12, borderRadius: radius.sm, backgroundColor: colors.primary },
  syncButtonText: { color: colors.onPrimary, fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  buttonDisabled: { opacity: 0.45 },
  listTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 14, marginTop: 12, marginBottom: 10 },
  completedSection: { marginTop: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  historyToggle: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52 },
  historyTitle: { flex: 1, color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 14 },
  historyCount: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 13, marginRight: 4 },
  historyTools: { flexDirection: 'row', justifyContent: 'flex-end', marginBottom: 4 },
  clearAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  clearText: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 12 },
  operationCard: { backgroundColor: colors.surface, borderRadius: radius.md, marginBottom: 10, padding: 14 },
  operationHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  operationTitleCopy: { flex: 1 }, operationTitle: { color: colors.ink, fontFamily: 'Inter_500Medium', fontSize: 14 },
  operationReference: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 13, lineHeight: 19, marginTop: 7 },
  customer: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 5 },
  metadata: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 11, lineHeight: 17, marginTop: 4 },
  status: { backgroundColor: colors.warningSoft, borderRadius: 99, paddingHorizontal: 8, paddingVertical: 4 },
  statusAttention: { backgroundColor: colors.dangerSoft }, statusComplete: { backgroundColor: colors.successSoft },
  statusText: { color: colors.warning, fontFamily: 'Inter_500Medium', fontSize: 10 }, statusTextAttention: { color: colors.danger }, statusTextComplete: { color: colors.success },
  errorBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, padding: 10, borderRadius: radius.sm, backgroundColor: colors.dangerSoft, marginTop: 10 },
  errorText: { flex: 1, color: colors.danger, fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 18 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 10, marginTop: 6 },
  secondaryButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, minHeight: 44, paddingHorizontal: 6 },
  secondaryButtonText: { color: colors.primary, fontFamily: 'Inter_500Medium', fontSize: 12 },
  retryButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, paddingHorizontal: 12, backgroundColor: colors.primarySoft, borderRadius: radius.sm },
  retryButtonText: { color: colors.primary, fontFamily: 'Inter_500Medium', fontSize: 12 },
  empty: { paddingVertical: 28, alignItems: 'center' }, emptyTitle: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 13 },
});
