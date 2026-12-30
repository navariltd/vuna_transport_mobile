import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeScreen } from '../../shared/safe_screen';
import { colors, radius, spacing } from '../../shared/theme';
import type { MaterialRequestItemOption } from './types';

export type MaterialCart = Record<string, string>;

export function MaterialItemPicker({ items, cart, search, selectedOnly, limit, error, refreshing, canConfirm, onRefresh, onSearch, onSelectedOnly, onChange, onCancel, onConfirm }: {
  items: MaterialRequestItemOption[]; cart: MaterialCart; search: string; selectedOnly: boolean; limit: number; error: string;
  onSearch: (value: string) => void; onSelectedOnly: () => void;
  onChange: (item: MaterialRequestItemOption, qty: string | null) => void;
  onCancel: () => void; onConfirm: () => void;
  refreshing: boolean; canConfirm: boolean; onRefresh: () => void;
}) {
  const count = Object.keys(cart).length;
  const query = search.trim().toLowerCase();
  const visible = items.filter((item) => (!selectedOnly || item.name in cart) && `${item.item_name || ''} ${item.name}`.toLowerCase().includes(query));
  return <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={onCancel}>
    <SafeScreen style={styles.screen}>
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View style={styles.header}>
          <Pressable accessibilityLabel="Cancel item selection" accessibilityRole="button" onPress={onCancel} style={styles.iconButton}><Ionicons name="arrow-back" size={23} color={colors.ink} /></Pressable>
          <Text style={styles.title}>Select items</Text>
          <Pressable accessibilityLabel={`Cart, ${count} items`} accessibilityRole="button" accessibilityState={{ selected: selectedOnly }} onPress={onSelectedOnly} style={[styles.cart, selectedOnly && styles.cartActive]}><Ionicons name="cart-outline" size={21} color={colors.primary} /><Text style={styles.cartText}>{count}</Text></Pressable>
        </View>
        <View style={styles.searchRow}><Ionicons name="search-outline" size={20} color={colors.muted} /><TextInput accessibilityLabel="Search request items" autoCapitalize="none" autoCorrect={false} onChangeText={onSearch} placeholder="Search items" placeholderTextColor={colors.faint} style={styles.search} value={search} /></View>
        {selectedOnly ? <Pressable accessibilityRole="button" onPress={onSelectedOnly} style={styles.filter}><Text style={styles.filterText}>Selected items · Show all</Text></Pressable> : null}
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <FlatList key="material-grid" numColumns={2} columnWrapperStyle={styles.gridRow} data={visible} keyExtractor={(item) => item.name} extraData={cart} refreshing={refreshing} onRefresh={onRefresh} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets contentContainerStyle={styles.list}
          ListEmptyComponent={<Text style={styles.empty}>{query ? 'No matching items.' : selectedOnly ? 'Your cart is empty.' : 'No request items are available.'}</Text>}
          renderItem={({ item }) => {
            const selected = item.name in cart;
            const quantity = Number(cart[item.name]);
            const blocked = !selected && count >= limit;
            return <View style={[styles.card, selected && styles.selectedCard]}>
              <View style={styles.itemCopy}><Text style={styles.name}>{item.item_name || item.name}</Text><Text style={styles.meta}>{item.name} · {item.stock_uom}</Text></View>
              {selected ? <View style={styles.quantityRow}>
                <Pressable accessibilityLabel={`Decrease ${item.name}`} accessibilityRole="button" onPress={() => onChange(item, Number.isFinite(quantity) && quantity > 1 ? String(Math.round((quantity - 1) * 1e6) / 1e6) : null)} style={styles.step}><Ionicons name={quantity > 1 ? 'remove' : 'trash-outline'} size={18} color={quantity > 1 ? colors.primary : colors.danger} /></Pressable>
                <TextInput accessibilityLabel={`Quantity for ${item.name}`} keyboardType="decimal-pad" selectTextOnFocus value={cart[item.name]} onChangeText={(value) => onChange(item, value)} style={styles.quantity} />
                <Pressable accessibilityLabel={`Increase ${item.name}`} accessibilityRole="button" onPress={() => onChange(item, String(Math.round(((Number.isFinite(quantity) ? quantity : 0) + 1) * 1e6) / 1e6))} style={styles.step}><Ionicons name="add" size={19} color={colors.primary} /></Pressable>
              </View> : <Pressable accessibilityLabel={`Add ${item.name}`} accessibilityRole="button" accessibilityState={{ disabled: blocked }} disabled={blocked} onPress={() => onChange(item, '1')} style={[styles.add, blocked && styles.disabled]}><Ionicons name="add" size={18} color={colors.primary} /><Text style={styles.addText}>Add</Text></Pressable>}
            </View>;
          }} />
        <View style={styles.footer}><Text style={styles.count}>{count} of {limit} items selected</Text><Pressable accessibilityRole="button" disabled={refreshing || !canConfirm} onPress={onConfirm} style={[styles.confirm, (refreshing || !canConfirm) && styles.disabled]}><Text style={styles.confirmText}>Confirm items</Text>{refreshing ? <ActivityIndicator color={colors.onPrimary} /> : <Ionicons name="checkmark" size={21} color={colors.onPrimary} />}</Pressable></View>
      </KeyboardAvoidingView>
    </SafeScreen>
  </Modal>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { alignItems: 'center', flexDirection: 'row', gap: 12, padding: spacing.md },
  iconButton: { alignItems: 'center', justifyContent: 'center', minHeight: 44, minWidth: 44 },
  title: { flex: 1, fontFamily: 'Inter_700Bold', fontSize: 22, color: colors.ink },
  cart: { alignItems: 'center', flexDirection: 'row', gap: 6, paddingHorizontal: 12, minHeight: 44, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.primaryBorder },
  cartActive: { backgroundColor: colors.primarySoft },
  cartText: { color: colors.primary, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  searchRow: { alignItems: 'center', flexDirection: 'row', gap: 8, marginHorizontal: spacing.md, paddingHorizontal: 12, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm },
  search: { flex: 1, minHeight: 48, color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 15 },
  filter: { padding: spacing.md },
  filterText: { color: colors.primary, fontFamily: 'Inter_500Medium', fontSize: 13 },
  list: { padding: spacing.md, gap: 12 },
  gridRow: { justifyContent: 'space-between', alignItems: 'stretch' },
  card: { width: '48.5%', minHeight: 160, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.md, padding: 10, gap: 14 },
  selectedCard: { borderColor: colors.primaryBorder },
  itemCopy: { flex: 1, gap: 5 },
  name: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  meta: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12 },
  add: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, minHeight: 44, paddingHorizontal: 8, backgroundColor: colors.primarySoft, borderRadius: radius.sm },
  addText: { fontFamily: 'Inter_600SemiBold', fontSize: 14, color: colors.primary },
  quantityRow: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.primaryBorder, borderRadius: radius.sm, overflow: 'hidden' },
  step: { alignItems: 'center', justifyContent: 'center', width: 44, minHeight: 46, backgroundColor: colors.primarySoft },
  quantity: { minHeight: 46, flex: 1, minWidth: 0, textAlign: 'center', color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 16, paddingHorizontal: 2 },
  footer: { borderTopColor: colors.divider, borderTopWidth: 1, padding: spacing.md, gap: 10, backgroundColor: colors.surface },
  count: { fontFamily: 'Inter_400Regular', fontSize: 12, color: colors.muted, textAlign: 'center' },
  confirm: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, minHeight: 52, borderRadius: radius.sm, backgroundColor: colors.primary },
  confirmText: { color: colors.onPrimary, fontFamily: 'Inter_600SemiBold', fontSize: 16 },
  error: { color: colors.danger, fontFamily: 'Inter_500Medium', fontSize: 13, paddingHorizontal: spacing.md, paddingTop: 12 },
  empty: { color: colors.muted, fontFamily: 'Inter_400Regular', textAlign: 'center', padding: spacing.xl },
  disabled: { opacity: 0.4 },
});
