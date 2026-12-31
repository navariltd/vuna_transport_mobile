import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { subscribeToSessionChange } from '../../auth/session';
import { subscribeToOfflineWorkspace } from '../../auth/offline_workspace';
import { getOfflineScope } from '../../offline/cache';
import { loadMobileRequestDetails } from '../../offline/request_repository';
import { colors, radius, spacing } from '../../shared/theme';
import { RequestScreen } from './components';
import { formatExpenseAmount } from './expense_amount';
import type { ExpenseLine } from './expense_type_picker';
import type { CreatedMobileRequest, MobileRequestDetail } from './types';

export function ExpenseClaimResult({ created, ownerScope, expenses, remarks, tripName }: {
  created: CreatedMobileRequest; ownerScope: string; expenses: ExpenseLine[]; remarks: string; tripName: string;
}) {
  const [detail, setDetail] = useState<MobileRequestDetail | null>(null);
  const [authorized, setAuthorized] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const load = useCallback(async () => {
    const ticket = ++generation.current;
    const current = () => ticket === generation.current;
    setLoading(true); setError('');
    try {
      if (await getOfflineScope() !== ownerScope) throw new Error('Sign in to the original account to view this claim.');
      if (!current()) return;
      setAuthorized(true);
      const response = await loadMobileRequestDetails('Expense Claim', created.name, true);
      if (!current()) return;
      if (await getOfflineScope() !== ownerScope) throw new Error('Your account changed. Reopen the claim.');
      if (current()) setDetail(response.data);
    } catch (exception) {
      if (!current()) return;
      const scope = await getOfflineScope().catch(() => null);
      if (!current()) return;
      if (scope !== ownerScope) { setAuthorized(false); setDetail(null); }
      setError(exception instanceof Error ? exception.message : 'Could not refresh the claim. Pull down to try again.');
    } finally { if (current()) setLoading(false); }
  }, [created.name, ownerScope]);
  useEffect(() => {
    const revision = generation;
    const clear = () => { revision.current++; setAuthorized(false); setDetail(null); void load(); };
    const session = subscribeToSessionChange(clear), workspace = subscribeToOfflineWorkspace(clear);
    void load();
    return () => { revision.current++; session(); workspace(); };
  }, [load]);
  const fallback: MobileRequestDetail = {
    ...created, delivery_trip: tripName,
    amount: expenses.reduce((sum, line) => sum + Number(line.amount), 0),
    items: expenses.map((line) => ({ expense_type: line.expenseType, expense_date: line.expenseDate, amount: Number(line.amount), description: line.description })),
  };
  return <RequestScreen title={authorized ? created.name : 'Expense Claim'} loading={loading && !authorized} error={error} onRefresh={load}>
    {authorized ? <ExpenseClaimDetails detail={detail || fallback} remarks={remarks} /> : null}
  </RequestScreen>;
}

export function ExpenseClaimDetails({ detail, remarks = '' }: { detail: MobileRequestDetail; remarks?: string }) {
  const status = detail.status || 'Draft';
  const danger = /rejected|cancelled/i.test(status), success = /^(approved|paid|completed)$/i.test(status);
  return <>
    <View style={styles.identity}>
      <View style={styles.heading}><View style={styles.readOnly}><Ionicons name="lock-closed-outline" size={14} color={colors.muted} /><Text style={styles.meta}>Read-only</Text></View><View style={[styles.badge, danger && styles.dangerBadge, success && styles.successBadge]}><Text style={[styles.status, danger && styles.dangerText, success && styles.successText]}>{status}</Text></View></View>
      {detail.delivery_trip ? <Text style={styles.meta}>{detail.delivery_trip}</Text> : null}
      {detail.document_status && detail.document_status !== status ? <Text style={styles.meta}>{detail.document_status}</Text> : null}
    </View>
    <Text style={styles.sectionTitle}>Claimed expenses · {detail.items.length}</Text>
    {detail.items.map((line, index) => <View key={index} style={styles.card}>
      <View style={styles.heading}><Text style={styles.type}>{line.expense_type}</Text><Text style={styles.amount}>{detail.currency ? `${detail.currency} ` : ''}{formatExpenseAmount(Number(line.amount || 0))}</Text></View>
      {line.expense_date ? <Text style={styles.meta}>{line.expense_date}</Text> : null}
      {line.description ? <Text style={styles.body}>{line.description}</Text> : null}
      {Number(line.sanctioned_amount || 0) > 0 && line.sanctioned_amount !== line.amount ? <Text style={styles.meta}>Approved amount: {detail.currency ? `${detail.currency} ` : ''}{formatExpenseAmount(Number(line.sanctioned_amount))}</Text> : null}
    </View>)}
    <View style={styles.total}><Text style={styles.meta}>Claim total</Text><Text style={styles.amount}>{detail.currency ? `${detail.currency} ` : ''}{formatExpenseAmount(Number(detail.amount ?? detail.items.reduce((sum, line) => sum + Number(line.amount || 0), 0)))}</Text></View>
    {remarks.trim() ? <View style={styles.remarks}><Text style={styles.sectionTitle}>Remarks</Text><Text style={styles.body}>{remarks}</Text></View> : null}
  </>;
}

const styles = StyleSheet.create({
  identity: { marginTop: spacing.xl, borderLeftWidth: 3, borderLeftColor: colors.primary, paddingLeft: 14, marginBottom: spacing.xl, gap: 10 },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  readOnly: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  meta: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12 },
  badge: { backgroundColor: colors.primarySoft, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 6 },
  status: { color: colors.primary, fontFamily: 'Inter_600SemiBold', fontSize: 11 },
  dangerBadge: { backgroundColor: colors.dangerSoft }, successBadge: { backgroundColor: colors.successSoft },
  dangerText: { color: colors.danger }, successText: { color: colors.success },
  sectionTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 15, marginBottom: 12 },
  card: { padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surface, gap: 8, marginBottom: 12 },
  type: { flex: 1, color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  amount: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 17 },
  body: { color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 14, lineHeight: 21 },
  total: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: spacing.md, borderTopWidth: 1, borderTopColor: colors.divider },
  remarks: { marginTop: spacing.md },
});
