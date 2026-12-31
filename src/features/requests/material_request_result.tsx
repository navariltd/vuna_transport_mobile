import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { subscribeToSessionChange } from '../../auth/session';
import { subscribeToOfflineWorkspace } from '../../auth/offline_workspace';
import { getOfflineScope } from '../../offline/cache';
import { loadDriverMaterialOptions, reviewDriverAction, type SavedDriverAction } from '../../offline/driver_request_repository';
import { loadMobileRequestDetails } from '../../offline/request_repository';
import { getSyncActivity, subscribeToSyncActivity } from '../../offline/sync_activity';
import { colors, radius, spacing } from '../../shared/theme';
import { formatDateTime } from '../trips/components';
import { RequestScreen } from './components';
import type { MaterialRequestItemOption, MobileRequestDetail } from './types';

type RequestView = { saved: SavedDriverAction; catalog: MaterialRequestItemOption[]; detail?: MobileRequestDetail };

/** Review the immutable local action and, once accepted, its real ERP document. */
export function MaterialRequestResult({ saved, tripName }: { saved: SavedDriverAction; tripName: string }) {
  const operationId = saved.operationId;
  const [view, setView] = useState<RequestView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const owner = useRef<string | null>(null);
  const syncing = useRef(false);
  const load = useCallback(async (refresh = true) => {
    const ticket = ++generation.current;
    const current = () => ticket === generation.current;
    setLoading(true); setError('');
    try {
      const scope = await getOfflineScope();
      if (!scope) throw new Error('Sign in or unlock saved work to view this request.');
      const record = await reviewDriverAction(operationId, 'create_material_request', tripName);
      let catalog: MaterialRequestItemOption[] = [];
      try { catalog = (await loadDriverMaterialOptions(tripName)).items; }
      catch { /* Legacy requests can still be reviewed from their captured item codes. */ }
      if (!current()) return;
      if (await getOfflineScope() !== scope) throw new Error('Your account changed. Reopen the request.');
      if (!current()) return;
      owner.current = scope;
      const local = { saved: record, catalog };
      setView(local);
      const result = record.draft?.server_result;
      if (record.status === 'Completed' && result?.doctype === 'Material Request' && result.name) {
        const detail = (await loadMobileRequestDetails('Material Request', result.name, refresh)).data;
        if (!current()) return;
        if (await getOfflineScope() !== scope) throw new Error('Your account changed. Reopen the request.');
        if (!current()) return;
        setView({ ...local, detail });
      }
    } catch (exception) {
      if (!current()) return;
      const scope = await getOfflineScope().catch(() => null);
      if (!current()) return;
      if (!scope || scope !== owner.current) setView(null);
      setError(exception instanceof Error ? exception.message : 'Could not refresh request details. Pull down to try again.');
    } finally { if (current()) setLoading(false); }
  }, [operationId, tripName]);

  useEffect(() => {
    const revision = generation;
    const clear = () => { revision.current++; owner.current = null; setView(null); void load(); };
    const session = subscribeToSessionChange(clear);
    const workspace = subscribeToOfflineWorkspace(clear);
    const sync = subscribeToSyncActivity(() => {
      const active = getSyncActivity(owner.current).isSyncing;
      if (syncing.current && !active) void load();
      syncing.current = active;
    });
    void load();
    return () => { revision.current++; session(); workspace(); sync(); };
  }, [load]);

  const result = view?.saved.draft?.server_result;
  const title = view?.detail?.name || (view?.saved.status === 'Completed' && result?.doctype === 'Material Request' ? result.name : '') || 'Material Request';
  return <RequestScreen title={title} error={error} loading={loading && !view} onRefresh={() => load()}>
    {view ? <MaterialRequestDetails {...view} tripName={tripName} /> : null}
  </RequestScreen>;
}

export function MaterialRequestDetails({ saved, detail, catalog = [], tripName }: {
  saved?: SavedDriverAction; detail?: MobileRequestDetail; catalog?: MaterialRequestItemOption[]; tripName: string;
}) {
  const completed = !saved || saved.status === 'Completed';
  const attention = saved?.status === 'Needs Attention';
  const result = saved?.draft?.server_result;
  const payload = saved?.draft?.payload;
  const localItems = Array.isArray(payload?.items) ? payload.items as MobileRequestDetail['items'] : [];
  const items = detail?.items || localItems;
  const status = detail?.status || (completed ? result?.status || 'Sent' : attention ? 'Needs attention' : saved?.status === 'Syncing' ? 'Sending' : 'Saved offline');
  const danger = attention || /rejected|cancelled|stopped/i.test(status);
  const success = /^(sent|approved|completed|fulfilled|issued|transferred)$/i.test(status);
  const remarks = typeof payload?.remarks === 'string' ? payload.remarks.trim() : '';
  return <>
    <View style={styles.identity}>
      <View style={styles.heading}>
        <View style={styles.readOnly}><Ionicons accessible={false} name="lock-closed-outline" size={14} color={colors.muted} /><Text style={styles.readOnlyText}>Read-only</Text></View>
        <View style={[styles.badge, danger ? styles.badgeDanger : success ? styles.badgeSent : completed ? styles.badgeDefault : styles.badgePending]}><Text style={[styles.badgeText, danger ? styles.textDanger : success ? styles.textSent : completed ? styles.textDefault : styles.textPending]}>{status}</Text></View>
      </View>
      <Text style={styles.meta}>{saved?.draft?.occurredAt ? formatDateTime(saved.draft.occurredAt) : detail?.date ? new Date(`${detail.date}T00:00:00`).toLocaleDateString([], { dateStyle: 'medium' }) : '—'}</Text>
      <Text style={styles.meta}>{detail?.delivery_trip || tripName}</Text>
      {detail?.document_status && detail.document_status !== status ? <Text style={styles.meta}>{detail.document_status}</Text> : null}
      {!completed ? <Text style={styles.note}>{attention ? 'Your request is saved, but needs review before it can be sent.' : 'Your request is saved on this device and will send when connected.'}</Text> : null}
    </View>
    <Text style={styles.sectionTitle}>Requested items · {items.length}</Text>
    {items.map((item, index) => {
      const option = catalog.find((row) => row.name === item.item_code);
      return <View key={`${item.item_code}-${index}`} style={styles.item}>
        <View style={styles.itemCopy}><Text style={styles.itemName}>{item.item_name || option?.item_name || item.item_code}</Text><Text style={styles.meta}>{item.item_code}</Text></View>
        <View style={styles.quantity}><Text style={styles.qty}>{item.qty ?? '—'}</Text><Text style={styles.meta}>{item.uom || option?.stock_uom || ''}</Text></View>
      </View>;
    })}
    {remarks ? <View style={styles.remarks}><Text style={styles.sectionTitle}>Remarks</Text><Text selectable style={styles.body}>{remarks}</Text></View> : null}
    {attention ? <Pressable accessibilityRole="button" onPress={() => router.push('/sync-center')} style={styles.review}><Ionicons name="alert-circle-outline" size={19} color={colors.danger} /><Text style={styles.reviewText}>Review sync issue</Text></Pressable> : null}
  </>;
}

const styles = StyleSheet.create({
  identity: { marginTop: spacing.xl, paddingLeft: 14, borderLeftColor: colors.primary, borderLeftWidth: 3, gap: 8, marginBottom: spacing.xl },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  readOnly: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  readOnlyText: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 12 },
  badge: { borderRadius: 99, paddingHorizontal: 10, paddingVertical: 6 },
  badgeSent: { backgroundColor: colors.successSoft },
  badgeDefault: { backgroundColor: colors.primarySoft },
  badgePending: { backgroundColor: colors.warningSoft },
  badgeDanger: { backgroundColor: colors.dangerSoft },
  badgeText: { fontFamily: 'Inter_600SemiBold', fontSize: 11 },
  textSent: { color: colors.success }, textPending: { color: colors.warning }, textDanger: { color: colors.danger }, textDefault: { color: colors.primary },
  meta: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12 },
  note: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 20, marginTop: 4 },
  sectionTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 15, marginBottom: 12 },
  item: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.md, padding: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 10 },
  itemCopy: { flex: 1, gap: 6 },
  itemName: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  quantity: { alignItems: 'flex-end', gap: 6 },
  qty: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 18 },
  remarks: { marginTop: spacing.md },
  body: { color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 14, lineHeight: 21 },
  review: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, marginTop: spacing.lg },
  reviewText: { color: colors.danger, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
});
