import { Ionicons } from '@expo/vector-icons';
import { useRef } from 'react';
import { FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeScreen } from '../../shared/safe_screen';
import { colors, radius, spacing } from '../../shared/theme';
import { ExpenseAmountInput } from './expense_amount_input';

export type ExpenseLine = { id: string; expenseType: string; amount: string; expenseDate: string; description: string };

export function ExpenseTypePicker({ types, lines, search, error, refreshing, onSearch, onRefresh, onAdd, onRemove, onCancel, onConfirm }: {
  types: string[]; lines: ExpenseLine[]; search: string; error: string; refreshing: boolean;
  onSearch: (value: string) => void; onRefresh: () => void; onAdd: (type: string) => void;
  onRemove: (id: string) => void;
  onCancel: () => void; onConfirm: (lines: ExpenseLine[]) => void;
}) {
  // Refs preserve edits across virtualized-row remounts without rerendering the list.
  const amounts = useRef(new Map<string, string>());
  const query = search.trim().toLowerCase();
  return <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={onCancel}>
    <SafeScreen style={styles.screen}><KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <View style={styles.header}><Pressable accessibilityLabel="Cancel expense selection" accessibilityRole="button" onPress={onCancel} style={styles.back}><Ionicons name="arrow-back" size={23} color={colors.ink} /></Pressable><Text style={styles.title}>Select expenses</Text><View style={styles.countBadge}><Ionicons name="receipt-outline" size={19} color={colors.primary} /><Text style={styles.countText}>{lines.length}</Text></View></View>
      <View style={styles.searchRow}><Ionicons name="search-outline" size={20} color={colors.muted} /><TextInput accessibilityLabel="Search expense types" autoCapitalize="none" autoCorrect={false} value={search} onChangeText={onSearch} placeholder="Search expense types" placeholderTextColor={colors.faint} style={styles.search} /></View>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <FlatList key="expense-list" data={types.filter((type) => type.toLowerCase().includes(query))} keyExtractor={(type) => type} numColumns={1} extraData={lines} refreshing={refreshing} onRefresh={onRefresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets contentContainerStyle={styles.list}
        ListEmptyComponent={<Text style={styles.empty}>{query ? 'No matching expense types.' : 'No expense types are configured for this company.'}</Text>}
        renderItem={({ item: type }) => {
          const selected = lines.filter((line) => line.expenseType === type);
          return <View style={[styles.card, selected.length > 0 && styles.selected]}>
            {selected.length ? selected.map((line, index) => <View key={line.id} style={styles.line}>
              <Text style={styles.name}>{type}</Text>
              <View style={styles.amountRow}><ExpenseAmountInput amount={amounts.current.get(line.id) ?? line.amount} label={`Amount for ${type} ${index + 1}`} onAmount={(value) => { amounts.current.set(line.id, value); }} /><Pressable accessibilityLabel={`Remove ${type} ${index + 1}`} accessibilityRole="button" onPress={() => onRemove(line.id)} style={styles.remove}><Ionicons name="close" size={19} color={colors.muted} /></Pressable></View>
            </View>) : <View style={styles.line}><Text style={styles.name}>{type}</Text><Pressable accessibilityLabel={`Add ${type}`} accessibilityRole="button" disabled={lines.length >= 20} onPress={() => onAdd(type)} style={[styles.add, lines.length >= 20 && styles.disabled]}><Ionicons name="add" size={17} color={colors.primary} /><Text style={styles.addText}>Add</Text></Pressable></View>}
          </View>;
        }} />
      <View style={styles.footer}><Text style={styles.count}>{lines.length} of 20 expenses selected</Text><Pressable accessibilityRole="button" disabled={refreshing} onPress={() => onConfirm(lines.map((line) => ({ ...line, amount: amounts.current.get(line.id) ?? line.amount })))} style={[styles.confirm, refreshing && styles.disabled]}><Text style={styles.confirmText}>Confirm expenses</Text><Ionicons name="checkmark" size={21} color={colors.onPrimary} /></Pressable></View>
    </KeyboardAvoidingView></SafeScreen>
  </Modal>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: spacing.md },
  back: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 22 },
  countBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 10, borderRadius: radius.sm, backgroundColor: colors.primarySoft },
  countText: { color: colors.primary, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, marginHorizontal: spacing.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm },
  search: { flex: 1, minHeight: 48, color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 15 },
  list: { padding: spacing.md, gap: 12 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: 12, gap: 8 },
  selected: { borderColor: colors.primaryBorder },
  name: { flex: 1, color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  amountRow: { width: '58%', flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm },
  remove: { minWidth: 44, minHeight: 46, alignItems: 'center', justifyContent: 'center' },
  add: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 14, minHeight: 44, backgroundColor: colors.primarySoft, borderRadius: radius.sm },
  addText: { color: colors.primary, fontFamily: 'Inter_600SemiBold', fontSize: 12 },
  footer: { padding: spacing.md, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.divider, gap: 10 },
  count: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, textAlign: 'center' },
  confirm: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 52, borderRadius: radius.sm, backgroundColor: colors.primary },
  confirmText: { color: colors.onPrimary, fontFamily: 'Inter_600SemiBold', fontSize: 16 },
  error: { color: colors.danger, padding: spacing.md, fontFamily: 'Inter_500Medium', fontSize: 13 },
  empty: { color: colors.muted, padding: spacing.xl, textAlign: 'center', fontFamily: 'Inter_400Regular', fontSize: 14 },
  disabled: { opacity: 0.5 },
});
