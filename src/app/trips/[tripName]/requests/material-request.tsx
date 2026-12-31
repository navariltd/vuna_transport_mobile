import { Ionicons } from '@expo/vector-icons';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import { useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { loadDriverMaterialOptions, pendingDriverAction, reviewDriverAction, saveDriverAction, type SavedDriverAction } from '../../../../offline/driver_request_repository';
import { MaterialRequestResult } from '../../../../features/requests/material_request_result';
import { RequestScreen, SubmitButton, requestStyles } from '../../../../features/requests/components';
import { MaterialItemPicker, type MaterialCart } from '../../../../features/requests/material_item_picker';
import type { MaterialRequestItemOption, MobileRequestSetup } from '../../../../features/requests/types';
import { colors, radius, spacing } from '../../../../shared/theme';

type MaterialRequestLine = { option: MaterialRequestItemOption; qty: string };
const MATERIAL_REQUEST_PURPOSE = 'Material Issue';

export default function MaterialRequestScreen() {
  const { tripName, operationId } = useLocalSearchParams<{ tripName: string; operationId?: string }>();
  const [fontsLoaded] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });
  const [setup, setSetup] = useState<MobileRequestSetup | null>(null);
  const [offlineAllowed, setOfflineAllowed] = useState(false);
  const [limit, setLimit] = useState(20);
  const [availableItems, setAvailableItems] = useState<MaterialRequestItemOption[]>([]);
  const [items, setItems] = useState<MaterialRequestLine[]>([]);
  const [cart, setCart] = useState<MaterialCart | null>(null);
  const [search, setSearch] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [pickerError, setPickerError] = useState('');
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<SavedDriverAction | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [optionsValid, setOptionsValid] = useState(true);
  const submitInFlight = useRef(false);
  const optionsInFlight = useRef(false);
  const loadRevision = useRef(0);

  const load = useCallback(async (refresh = false) => {
    if (!tripName || optionsInFlight.current) return;
    const revision = ++loadRevision.current;
    optionsInFlight.current = true;
    if (refresh) setRefreshing(true);
    try {
      setError('');
      const pending = operationId ? await reviewDriverAction(operationId, 'create_material_request', tripName) : await pendingDriverAction('create_material_request', tripName);
      if (pending) { setCreated(pending); return; }
      const { setup: requestSetup, items: initialItems, policy } = await loadDriverMaterialOptions(tripName, refresh);
      if (revision !== loadRevision.current) return;
      setOptionsValid(true); setPickerError('');
      setOfflineAllowed(policy.offline_allowed && policy.purposes.includes(MATERIAL_REQUEST_PURPOSE));
      setLimit(Math.min(20, policy.max_items));
      setSetup(requestSetup);
      setAvailableItems(initialItems);
    } catch (exception) {
      if (revision !== loadRevision.current) return;
      const message = exception instanceof Error ? exception.message : 'Could not load Material Request options.';
      setError(message); setPickerError(message); setOptionsValid(false);
    } finally {
      optionsInFlight.current = false;
      if (revision === loadRevision.current) { setLoading(false); setRefreshing(false); }
    }
  }, [tripName, operationId]);
  useEffect(() => { void load(); const revision = loadRevision; return () => { revision.current++; }; }, [load]);

  const openPicker = () => {
    if (submitting) return;
    setCart(Object.fromEntries(items.map((item) => [item.option.name, item.qty])));
    setSearch(''); setSelectedOnly(false); setPickerError('');
    void load(true);
  };
  const changeCart = (option: MaterialRequestItemOption, qty: string | null) => {
    if (!availableItems.some((item) => item.name === option.name)) return;
    setCart((current) => {
      if (!current) return current;
      const next = { ...current };
      if (qty === null) delete next[option.name];
      else if (option.name in next || Object.keys(next).length < limit) next[option.name] = qty;
      return next;
    });
    setPickerError('');
  };
  const confirmItems = () => {
    if (!cart || refreshing || !optionsValid) return;
    if (Object.keys(cart).length > limit) { setPickerError(`Select no more than ${limit} items.`); return; }
    if (Object.keys(cart).some((name) => !availableItems.some((item) => item.name === name))) {
      setPickerError('A selected item is no longer available. Go back and remove it from the request.'); return;
    }
    if (Object.values(cart).some((qty) => !Number.isFinite(Number(qty)) || Number(qty) <= 0)) {
      setPickerError('Enter a quantity greater than zero for each selected item.'); return;
    }
    setItems(availableItems.filter((item) => item.name in cart).map((option) => ({ option, qty: cart[option.name] })));
    setCart(null); setError('');
  };
  const submit = async () => {
    if (!tripName || operationId || submitInFlight.current || created) return;
    if (!setup?.permissions.material_request) return setError('Your account cannot create Material Requests. Contact your administrator.');
    if (!offlineAllowed) return setError('Material requests are unavailable. Connect and sync this trip, or contact your administrator.');
    if (refreshing || !optionsValid) return setError('Refresh the item list before saving. Your request has been kept.');
    if (!items.length) return setError('Select at least one item.');
    if (items.length > limit || items.some((item) => !availableItems.some((option) => option.name === item.option.name) || !Number.isFinite(Number(item.qty)) || Number(item.qty) <= 0)) return setError('Review your selected items and quantities.');
    submitInFlight.current = true; setSubmitting(true); setError('');
    try {
      const scheduleDate = localDate();
      setCreated(await saveDriverAction('create_material_request', tripName, {
        items: items.map((item) => ({ item_code: item.option.name, item_name: item.option.item_name, uom: item.option.stock_uom, qty: Number(item.qty), schedule_date: scheduleDate })),
        purpose: MATERIAL_REQUEST_PURPOSE, remarks,
      }));
    } catch (exception) {
      setError(exception instanceof Error ? exception.message : 'Could not create the Material Request.');
    } finally { submitInFlight.current = false; setSubmitting(false); }
  };

  if (created) return <MaterialRequestResult saved={created} tripName={tripName} />;

  return <RequestScreen error={error} loading={!fontsLoaded || loading} onRefresh={submitting ? undefined : () => load(true)} title="Material Request"
    footer={!created && !operationId && setup?.permissions.material_request && offlineAllowed ? <SubmitButton label="Submit" pinned loading={submitting} onPress={submit} /> : undefined}>
    <StatusBar style="dark" />
    {!operationId && setup?.permissions.material_request && offlineAllowed ? <>
      <View style={styles.heading}><Text style={styles.sectionTitle}>Items{items.length ? ` · ${items.length}` : ''}</Text><Pressable accessibilityRole="button" accessibilityLabel="Select request items" disabled={submitting} onPress={openPicker} style={styles.selectItems}><Ionicons name={items.length ? 'create-outline' : 'add'} color={colors.primary} size={18} /><Text style={styles.selectText}>{items.length ? 'Edit items' : 'Select items'}</Text></Pressable></View>
      {items.length ? items.map((item) => <View key={item.option.name} style={styles.summaryRow}>
        <View style={styles.itemCopy}><Text style={styles.itemName}>{item.option.item_name || item.option.name}</Text><Text style={styles.itemCode}>{item.option.name}</Text></View>
        <View style={styles.quantity}><Text style={styles.quantityValue}>{item.qty}</Text><Text style={styles.itemCode}>{item.option.stock_uom}</Text></View>
        <Pressable accessibilityLabel={`Remove ${item.option.name}`} accessibilityRole="button" disabled={submitting} onPress={() => setItems((current) => current.filter((row) => row.option.name !== item.option.name))} style={styles.remove}><Ionicons name="close" size={19} color={colors.muted} /></Pressable>
      </View>) : <Pressable accessibilityRole="button" disabled={submitting} onPress={openPicker} style={styles.empty}><Ionicons name="basket-outline" size={30} color={colors.muted} /><Text style={styles.emptyText}>Choose items for this request</Text></Pressable>}
      <Text style={requestStyles.label}>Remarks</Text>
      <TextInput editable={!submitting} multiline onChangeText={setRemarks} placeholder="Why are these materials needed?" placeholderTextColor={colors.faint} style={requestStyles.textArea} value={remarks} />
      {cart ? <MaterialItemPicker items={availableItems} cart={cart} search={search} selectedOnly={selectedOnly} limit={limit} error={pickerError} refreshing={refreshing} canConfirm={optionsValid} onRefresh={() => { void load(true); }} onSearch={setSearch} onSelectedOnly={() => setSelectedOnly((current) => !current)} onChange={changeCart} onCancel={() => setCart(null)} onConfirm={confirmItems} /> : null}
    </> : <Text style={requestStyles.intro}>Request options are unavailable. Sign in online and sync this trip. If access is still unavailable, contact your administrator.</Text>}
  </RequestScreen>;
}

function localDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const styles = StyleSheet.create({
  heading: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.xl, marginBottom: 12 },
  sectionTitle: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 18 },
  selectItems: { alignItems: 'center', flexDirection: 'row', gap: 6, minHeight: 44, paddingHorizontal: 12, borderRadius: radius.sm, backgroundColor: colors.primarySoft },
  selectText: { color: colors.primary, fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  summaryRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surface, marginBottom: 10 },
  itemCopy: { flex: 1, gap: 4 },
  itemName: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 14 },
  itemCode: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12 },
  quantity: { alignItems: 'flex-end', gap: 4 },
  quantityValue: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 17 },
  remove: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  empty: { alignItems: 'center', justifyContent: 'center', gap: 12, padding: spacing.xl, borderColor: colors.border, borderRadius: radius.md, borderWidth: 1, borderStyle: 'dashed' },
  emptyText: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 14 },
});
