import { Ionicons } from '@expo/vector-icons';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import * as Crypto from 'expo-crypto';
import { useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { createExpenseClaim, getMobileRequestSetup } from '../../../../features/requests/api';
import { RequestScreen, SubmitButton, requestStyles } from '../../../../features/requests/components';
import { formatExpenseAmount } from '../../../../features/requests/expense_amount';
import { ExpenseTypePicker, type ExpenseLine } from '../../../../features/requests/expense_type_picker';
import { ExpenseClaimResult } from '../../../../features/requests/expense_claim_result';
import type { CreatedMobileRequest, MobileRequestSetup } from '../../../../features/requests/types';
import { getOfflineScope } from '../../../../offline/cache';
import { colors, radius, spacing } from '../../../../shared/theme';

type SavedClaim = { result: CreatedMobileRequest; scope: string; expenses: ExpenseLine[]; remarks: string };

export default function ExpenseClaimRequestScreen() {
  const { tripName } = useLocalSearchParams<{ tripName: string }>();
  const [fontsLoaded] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  const [setup, setSetup] = useState<MobileRequestSetup | null>(null);
  const [expenses, setExpenses] = useState<ExpenseLine[]>([]);
  const [selection, setSelection] = useState<ExpenseLine[] | null>(null);
  const [search, setSearch] = useState('');
  const [pickerError, setPickerError] = useState('');
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<SavedClaim | null>(null);
  const requestId = useRef(Crypto.randomUUID());
  const submitInFlight = useRef(false);
  const refreshInFlight = useRef(false);

  const load = useCallback(async () => {
    if (!tripName || refreshInFlight.current) return;
    refreshInFlight.current = true; setRefreshing(true);
    try {
      setError(''); setPickerError('');
      setSetup(await getMobileRequestSetup(tripName));
    } catch (exception) {
      const message = exception instanceof Error ? exception.message : 'Could not load Expense Claim options.';
      setError(message); setPickerError(message);
    } finally { refreshInFlight.current = false; setLoading(false); setRefreshing(false); }
  }, [tripName]);
  useEffect(() => { void load(); }, [load]);

  const openPicker = () => {
    if (submitting) return;
    setSelection(expenses.map((line) => ({ ...line }))); setSearch(''); setPickerError('');
    void load();
  };
  const addExpense = (expenseType: string) => {
    if (!setup?.expense_types.includes(expenseType)) return;
    setSelection((current) => current && current.length < 20 && !current.some((line) => line.expenseType === expenseType) ? [...current, { id: Crypto.randomUUID(), expenseType, amount: '', expenseDate: localDate(), description: '' }] : current);
    setPickerError('');
  };
  const confirmExpenses = (edited: ExpenseLine[]) => {
    if (!selection || refreshing) return;
    if (edited.some((line) => !setup?.expense_types.includes(line.expenseType))) return setPickerError('An expense type is no longer available. Remove it before confirming.');
    if (edited.some((line) => !Number.isFinite(Number(line.amount)) || Number(line.amount) <= 0)) return setPickerError('Enter an amount greater than zero for each expense.');
    setExpenses(edited); setSelection(null); setError('');
  };
  const total = expenses.reduce((sum, row) => sum + Number(row.amount), 0);
  const submit = async () => {
    if (!tripName || submitInFlight.current || created) return;
    if (!setup?.permissions.expense_claim) return setError('Your Driver profile must be linked to an Employee before claiming expenses.');
    if (!expenses.length) return setError('Select at least one expense.');
    if (expenses.length > 20 || !Number.isFinite(total) || expenses.some((line) => !setup.expense_types.includes(line.expenseType) || !Number.isFinite(Number(line.amount)) || Number(line.amount) <= 0)) return setError('Review the expense types and amounts.');
    submitInFlight.current = true; setSubmitting(true); setError('');
    try {
      const scope = await getOfflineScope();
      if (!scope) throw new Error('Sign in before submitting this claim.');
      const expenseDate = localDate();
      const submittedExpenses = expenses.map((line) => ({ ...line, expenseDate, description: '' }));
      const result = await createExpenseClaim(tripName, {
        expenses: submittedExpenses.map((line) => ({ amount: Number(line.amount), expense_date: line.expenseDate, expense_type: line.expenseType })),
        remarks, request_id: requestId.current,
      }, scope);
      if (await getOfflineScope() !== scope) throw new Error('Your account changed. Sign in to the original account to check your claim.');
      setCreated({ result, scope, expenses: submittedExpenses, remarks });
    } catch (exception) { setError(exception instanceof Error ? exception.message : 'Could not create the Expense Claim.'); }
    finally { submitInFlight.current = false; setSubmitting(false); }
  };

  if (created) return <ExpenseClaimResult created={created.result} ownerScope={created.scope} expenses={created.expenses} remarks={created.remarks} tripName={tripName} />;
  return <RequestScreen error={error} loading={!fontsLoaded || loading} onRefresh={submitting ? undefined : load} title="Expense Claim"
    footer={setup?.permissions.expense_claim ? <><View style={styles.totalRow}><Text style={styles.totalLabel}>Claim total</Text><Text style={styles.totalValue}>{formatExpenseAmount(total)}</Text></View><SubmitButton label="Submit" pinned loading={submitting} onPress={submit} /></> : undefined}>
    <StatusBar style="dark" />
    {setup?.permissions.expense_claim ? <>
      <View style={styles.heading}><Text style={styles.sectionTitle}>Expenses{expenses.length ? ` · ${expenses.length}` : ''}</Text><Pressable accessibilityRole="button" accessibilityLabel="Select claim expenses" disabled={submitting} onPress={openPicker} style={styles.select}><Ionicons name={expenses.length ? 'create-outline' : 'add'} size={18} color={colors.primary} /><Text style={styles.selectText}>{expenses.length ? 'Edit expenses' : 'Select expenses'}</Text></Pressable></View>
      {expenses.length ? expenses.map((expense) => <View key={expense.id} style={styles.card}>
        <View style={styles.cardHeading}><Text style={styles.expenseType}>{expense.expenseType}</Text><Text style={styles.amount}>{formatExpenseAmount(Number(expense.amount))}</Text><Pressable accessibilityLabel={`Remove expense ${expense.id}`} disabled={submitting} onPress={() => setExpenses((current) => current.filter((line) => line.id !== expense.id))} style={styles.remove}><Ionicons name="close" size={19} color={colors.muted} /></Pressable></View>
      </View>) : <Pressable accessibilityRole="button" disabled={submitting} onPress={openPicker} style={styles.empty}><Ionicons name="receipt-outline" size={30} color={colors.muted} /><Text style={styles.emptyText}>Choose expenses for this claim</Text></Pressable>}
      <Text style={requestStyles.label}>Remarks</Text><TextInput editable={!submitting} multiline value={remarks} onChangeText={setRemarks} placeholder="Optional additional information" placeholderTextColor={colors.faint} style={requestStyles.textArea} />
      {selection ? <ExpenseTypePicker types={setup.expense_types} lines={selection} search={search} error={pickerError} refreshing={refreshing} onSearch={setSearch} onRefresh={() => { void load(); }} onAdd={addExpense} onRemove={(id) => setSelection((current) => current?.filter((line) => line.id !== id) || null)} onCancel={() => setSelection(null)} onConfirm={confirmExpenses} /> : null}
    </> : <Text style={requestStyles.intro}>Your Driver profile must be linked to an Employee before claiming expenses.</Text>}
  </RequestScreen>;
}

function localDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
const styles = StyleSheet.create({
  heading: { alignItems: 'center', justifyContent: 'space-between', flexDirection: 'row', marginTop: spacing.xl, marginBottom: 12 },
  sectionTitle: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 18 },
  select: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 12, borderRadius: radius.sm, backgroundColor: colors.primarySoft },
  selectText: { color: colors.primary, fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.md, padding: spacing.md, marginBottom: 12 },
  cardHeading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  expenseType: { flex: 1, color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  amount: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 17 },
  remove: { alignItems: 'center', justifyContent: 'center', minWidth: 44, minHeight: 44 },
  empty: { borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, borderRadius: radius.md, padding: spacing.xl, gap: 12, alignItems: 'center' },
  emptyText: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 14 },
  totalRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  totalLabel: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 13 },
  totalValue: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 20 },
});
