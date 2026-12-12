import { SafeScreen } from '../../shared/safe_screen';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { ScrollViewInstance } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { FieldError, TaskErrorBanner } from '../requests/components';
import { ScreenHeader, Section } from '../trips/components';
import { useTaskFonts } from '../trips/task_components';
import { SignaturePad } from './signature_pad';
import { CUSTOMER_GOODS_LOCATIONS, applySharedRejectionReason, depotRejectedQuantity, rejectedQuantity, validatePODForm, type PODFormDraft, type PODFormItem, type PODFormSubmission } from './form_model';
import { normalizeEvidencePhotos } from '../../offline/evidence';
import { EvidencePhotoPicker } from '../evidence/photo_picker';
import type { EvidencePhoto } from '../evidence/types';
import { colors, radius, spacing } from '../../shared/theme';

type Props = {
  initial: PODFormDraft; initialPhotos?: EvidencePhoto[]; initialSignature?: string | null; initialPhoto?: { uri: string; filename: string } | null;
  queuedStatus?: string | null; onSubmit: (value: PODFormSubmission) => Promise<void>;
};

/** One driver-facing editor; transaction-specific adapters own posting and sync. */
export function PODForm({ initial, initialSignature, initialPhoto, initialPhotos, queuedStatus, onSubmit }: Props) {
  const [fontsLoaded] = useTaskFonts();
  const [draft, setDraft] = useState(initial);
  const [signature, setSignature] = useState<string | null>(initialSignature || null);
  const [signaturePreview, setSignaturePreview] = useState(Boolean(initialSignature));
  const [photos, setPhotos] = useState(() => normalizeEvidencePhotos(initialPhotos, initialPhoto?.uri, initialPhoto?.filename));
  const processingPhotoRef = useRef(false);
  const readOnly = Boolean(queuedStatus);
  useEffect(() => {
    if (!queuedStatus) return;
    setDraft(initial); setSignature(initialSignature || null); setSignaturePreview(Boolean(initialSignature));
    setPhotos(normalizeEvidencePhotos(initialPhotos, initialPhoto?.uri, initialPhoto?.filename));
  }, [queuedStatus, initial, initialSignature, initialPhotos, initialPhoto]);
  const [busy, setBusy] = useState(false);
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [error, setError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [reasonEditors, setReasonEditors] = useState<Record<string, boolean>>({});
  const locked = useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const pickup = draft.mode === 'pickup';
  const title = pickup ? 'Proof of Pickup' : 'Proof of Delivery';
  const rejectedItems = draft.items.filter((item) => rejectedQuantity(item, draft.mode) > 0);
  const sharedReason = rejectedItems.length && rejectedItems.every((item) => item.reason === rejectedItems[0].reason) ? rejectedItems[0].reason : undefined;
  useEffect(() => { if (error) requestAnimationFrame(() => scroll.current?.scrollTo({ y: 0, animated: true })); }, [error]);
  const update = (id: string, values: Partial<PODFormItem>) => {
    setDraft((current) => ({ ...current, items: current.items.map((item) => item.id === id ? { ...item, ...values } : item) }));
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.endsWith(`.${id}`))));
  };
  const outcome = (accepted: boolean) => setDraft((current) => ({ ...current, items: current.items.map((item) => ({ ...item, accepted: String(accepted ? item.planned : 0), rejected: String(accepted ? 0 : item.planned), recordMissing: false })) }));
  const submit = async () => {
    if (locked.current || processingPhotoRef.current || readOnly) return;
    const validation = validatePODForm(draft);
    setErrors(validation);
    if (Object.keys(validation).length) {
      setError('Complete the highlighted fields before submitting.');
      scroll.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    locked.current = true; setBusy(true); setError('');
    try { await onSubmit({ draft, signatureSvg: signature, photos }); }
    catch (exception) { setError(exception instanceof Error ? exception.message : 'Could not submit this proof.'); }
    finally { locked.current = false; setBusy(false); }
  };
  if (!fontsLoaded) return <SafeScreen style={styles.screen}><ActivityIndicator /></SafeScreen>;
  return <SafeScreen style={styles.screen}><KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
    <StatusBar style="dark" />
    <Modal visible={busy} transparent animationType="fade" onRequestClose={() => undefined} statusBarTranslucent><View style={styles.overlay}><View style={styles.modal}><ActivityIndicator size="large" color={colors.ink} /><Text style={styles.party}>Saving proof…</Text><Text style={styles.muted}>Saving on this phone.</Text></View></View></Modal>
    <ScrollView ref={scroll} automaticallyAdjustKeyboardInsets keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <ScreenHeader back title={title} />
      {error ? <TaskErrorBanner title="Check this proof" message={error} /> : null}
      {queuedStatus ? <View style={styles.notice}><Text style={styles.label}>Saved on this device · {queuedStatus}</Text><Text style={styles.muted}>Stock and trip completion are only confirmed after synchronization.</Text></View> : null}
      <Text style={styles.party}>{draft.party}</Text><Text style={styles.muted}>{draft.reference}</Text>
      <Text style={styles.muted}>Time and current location are recorded automatically when available.</Text>
      <View pointerEvents={readOnly ? 'none' : 'auto'} accessibilityState={{ disabled: readOnly }}>
      <View style={styles.outcomes}>
        <Pressable disabled={readOnly || busy} onPress={() => outcome(true)} style={styles.outcome}><Ionicons name="checkmark-circle-outline" size={22} color={colors.success} /><Text style={styles.label}>{pickup ? 'Collect all' : 'Accept all'}</Text></Pressable>
        <Pressable disabled={readOnly || busy} onPress={() => outcome(false)} style={styles.outcome}><Ionicons name="close-circle-outline" size={22} color={colors.danger} /><Text style={styles.label}>{pickup ? 'Collect none' : 'Reject all'}</Text></Pressable>
      </View>
      <Section title={pickup ? 'Collected quantities' : 'Delivered quantities'}>
        {rejectedItems.length > 1 && draft.rejectionReasons.length > 0 ? <View style={styles.bulkReasons}>
          <Text style={styles.label}>Apply reason to all {rejectedItems.length} rejected items</Text>
          <View style={styles.chips}>{draft.rejectionReasons.map((reason) => <Pressable disabled={readOnly || busy} key={reason} accessibilityRole="button" accessibilityState={{ selected: sharedReason === reason }} onPress={() => setDraft((current) => applySharedRejectionReason(current, reason))} style={[styles.chip, sharedReason === reason && styles.selected]}><Text style={sharedReason === reason ? styles.selectedText : styles.label}>{reason}</Text></Pressable>)}</View>
        </View> : null}
        {draft.items.map((item) => {
          const rejected = rejectedQuantity(item, draft.mode);
          const missing = Math.max(item.planned - Number(item.accepted) - rejected, 0);
          return <View key={item.id} style={styles.item}>
            <View style={styles.row}><View style={styles.flex}><Text style={styles.label}>{item.itemName || item.itemCode}</Text><Text style={styles.itemMeta}>{item.itemCode}{item.batch ? ` · Batch ${item.batch}` : ''}</Text></View><Text style={styles.planned}>of {item.planned} {item.uom}</Text></View>
            {item.sourceDocument ? <Text style={styles.itemMeta}>Source: {item.sourceDocument}</Text> : null}
            <View style={styles.quantities}>
              <View style={styles.flex}><Text style={styles.quantityLabel}>{pickup ? 'Collected' : 'Accepted'}</Text><TextInput editable={!readOnly} accessibilityLabel={`${pickup ? 'Collected' : 'Accepted'} quantity in ${item.uom} for ${item.itemCode}`} keyboardType="decimal-pad" selectTextOnFocus value={item.accepted} onChangeText={(accepted) => update(item.id, { accepted })} style={[styles.quantity, errors[`quantity.${item.id}`] && styles.invalid]} /><FieldError message={errors[`quantity.${item.id}`]} /></View>
              <View style={styles.divider} />
              <View style={styles.flex}><Text style={styles.quantityLabel}>{pickup ? 'Uncollected' : 'Rejected'}</Text>{item.recordMissing && !pickup ? <TextInput editable={!readOnly} accessibilityLabel={`Rejected quantity in ${item.uom} for ${item.itemCode}`} keyboardType="decimal-pad" value={item.rejected} onChangeText={(value) => update(item.id, { rejected: value })} style={[styles.quantity, errors[`rejected.${item.id}`] && styles.invalid]} /> : <Text style={[styles.quantity, styles.calculatedQuantity, rejected > 0 && styles.danger]}>{Number.isFinite(pickup ? missing : rejected) ? pickup ? missing : rejected : '—'}</Text>}<FieldError message={errors[`rejected.${item.id}`]} /></View>
            </View>
            {draft.mode === 'depot' ? <Pressable disabled={readOnly || busy} style={styles.link} onPress={() => update(item.id, { recordMissing: !item.recordMissing, rejected: String(Number.isFinite(rejected) ? rejected : 0) })}><Text style={styles.linkText}>{item.recordMissing ? 'All goods accounted for' : 'Record missing / unaccounted goods'}</Text></Pressable> : null}
            {item.recordMissing ? <Text style={styles.muted}>Unaccounted: {Number.isFinite(missing) ? missing : '—'} {item.uom}. Explain this in Remarks.</Text> : null}
            {rejected > 0 ? <View style={styles.reasons}>
              {item.reason && !reasonEditors[item.id] ? <Pressable disabled={readOnly || busy} accessibilityRole="button" accessibilityLabel={`Change rejection reason for ${item.itemCode}`} style={styles.reasonSummary} onPress={() => setReasonEditors((current) => ({ ...current, [item.id]: true }))}><Text style={[styles.label, styles.flex]}>Reason: {item.reason}</Text><Text style={styles.linkText}>Change</Text></Pressable> : <><Text style={styles.quantityLabel}>Rejection reason</Text><View style={styles.chips}>{draft.rejectionReasons.map((reason) => <Pressable disabled={readOnly || busy} key={reason} accessibilityRole="button" accessibilityState={{ selected: item.reason === reason }} onPress={() => { update(item.id, { reason }); setReasonEditors((current) => ({ ...current, [item.id]: false })); }} style={[styles.chip, item.reason === reason && styles.selected]}><Text style={item.reason === reason ? styles.selectedText : styles.label}>{reason}</Text></Pressable>)}</View></>}
              {item.reasonNotes || reasonEditors[item.id] || !item.reason ? <TextInput editable={!readOnly} accessibilityLabel={`Rejection details for ${item.itemCode}`} multiline value={item.reasonNotes || ''} onChangeText={(reasonNotes) => update(item.id, { reasonNotes })} placeholder="Additional details (optional)" placeholderTextColor={colors.faint} style={[styles.textArea, errors[`rejection.${item.id}`] && styles.invalid]} /> : null}<FieldError message={!item.reason && !item.reasonNotes?.trim() ? errors[`rejection.${item.id}`] : undefined} />
              {draft.mode === 'depot' ? <>
                <Text style={styles.eyebrow}>WHERE ARE THE REJECTED GOODS?</Text>
                {['All remain on vehicle', 'All received by depot', 'Split between depot and vehicle'].map((custody) => <Pressable disabled={readOnly || busy} key={custody} accessibilityRole="radio" accessibilityState={{ selected: item.custody === custody }} onPress={() => update(item.id, { custody })} style={styles.choice}><Ionicons name={item.custody === custody ? 'radio-button-on' : 'radio-button-off'} size={19} color={colors.ink} /><Text style={styles.label}>{custody}</Text></Pressable>)}
                {item.custody === 'Split between depot and vehicle' ? <><Text style={styles.label}>Rejected quantity received by depot</Text><TextInput editable={!readOnly} keyboardType="decimal-pad" value={item.depotRejected} onChangeText={(depotRejected) => update(item.id, { depotRejected })} style={[styles.input, errors[`custody.${item.id}`] && styles.invalid]} /><FieldError message={errors[`custody.${item.id}`]} /><Text style={styles.muted}>{Math.max(rejected - depotRejectedQuantity(item, rejected), 0)} {item.uom} remain on vehicle (calculated).</Text>{item.availableSerials ? <><Text style={styles.label}>Rejected serials received by depot</Text><TextInput editable={!readOnly} multiline value={item.depotSerials || ''} onChangeText={(depotSerials) => update(item.id, { depotSerials })} style={styles.textArea} /></> : null}</> : null}
              </> : null}
            </View> : null}
            {item.captureBatch ? <View style={styles.reasons}><Text style={styles.label}>Batch number</Text><TextInput editable={!readOnly} value={item.batch || ''} onChangeText={(batch) => update(item.id, { batch })} style={styles.input} /></View> : null}
            {item.availableSerials || item.captureSerials ? <View style={styles.reasons}><Text style={styles.label}>{pickup ? 'Collected' : 'Accepted'} serial numbers</Text><TextInput editable={!readOnly} multiline value={item.serials || ''} onChangeText={(serials) => update(item.id, { serials })} style={styles.textArea} />{rejected > 0 ? <><Text style={styles.label}>Rejected serial numbers</Text><TextInput editable={!readOnly} multiline value={item.rejectedSerials || ''} onChangeText={(rejectedSerials) => update(item.id, { rejectedSerials })} style={styles.textArea} /></> : null}<Text style={styles.muted}>Use only the serial numbers from this consignment, one per line.</Text></View> : null}
          </View>;
        })}
      </Section>
      {draft.mode === 'customer' && rejectedItems.length > 0 ? <Section title="Goods Location">
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Goods Location for rejected goods">
          {CUSTOMER_GOODS_LOCATIONS.map((location) => <Pressable disabled={readOnly || busy} key={location} accessibilityRole="radio" accessibilityState={{ selected: draft.goodsLocation === location }} onPress={() => {
            setDraft((current) => ({ ...current, goodsLocation: location }));
            setErrors((current) => ({ ...current, goodsLocation: '' }));
          }} style={[styles.chip, draft.goodsLocation === location && styles.selected]}>
            <Text style={draft.goodsLocation === location ? styles.selectedText : styles.label}>{location}</Text>
          </Pressable>)}
        </View>
        <FieldError message={errors.goodsLocation} />
      </Section> : null}
      <Section title={pickup ? 'Released by' : 'Receiver'}>
        <TextInput editable={!readOnly} value={draft.receivedBy} onChangeText={(receivedBy) => { setDraft({ ...draft, receivedBy }); setErrors((current) => ({ ...current, receivedBy: '' })); }} placeholder={pickup ? 'Name of person releasing goods' : 'Receiver name'} autoCapitalize="words" placeholderTextColor={colors.faint} style={[styles.input, errors.receivedBy && styles.invalid]} /><FieldError message={errors.receivedBy} />
        <TextInput editable={!readOnly} value={draft.phone} onChangeText={(phone) => setDraft({ ...draft, phone })} keyboardType="phone-pad" placeholder="Phone number (optional)" placeholderTextColor={colors.faint} style={styles.input} />
      </Section>
      <Section title={pickup ? 'Release signature' : 'Receiver signature'}>{signaturePreview && signature ? <><SvgXml xml={signature} width="100%" height={160} /><Pressable disabled={readOnly || busy} style={styles.link} onPress={() => { setSignaturePreview(false); setSignature(null); }}><Text style={styles.linkText}>Replace signature</Text></Pressable></> : readOnly ? <Text style={styles.muted}>No signature recorded.</Text> : <SignaturePad onChange={setSignature} />}</Section>
      </View>
      <Section title={pickup ? 'Pickup photos' : 'Delivery photos'}><EvidencePhotoPicker photos={photos} disabled={readOnly || busy} onChange={setPhotos} onBusyChange={(value) => { processingPhotoRef.current = value; setProcessingPhoto(value); }} onError={setError} /></Section>
      <Section title="Remarks"><TextInput editable={!readOnly} multiline value={draft.remarks} onChangeText={(remarks) => { setDraft({ ...draft, remarks }); setErrors((current) => ({ ...current, remarks: '' })); }} placeholder="Add notes or observations" placeholderTextColor={colors.faint} style={[styles.textArea, errors.remarks && styles.invalid]} /><FieldError message={errors.remarks} /></Section>
      <Pressable disabled={readOnly || busy || processingPhoto} onPress={() => void submit()} style={styles.submit}><Text style={styles.submitText}>Save proof</Text><Ionicons name="checkmark" size={21} color={colors.surface} /></Pressable>
    </ScrollView>
  </KeyboardAvoidingView></SafeScreen>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background }, content: { padding: spacing.xl, paddingTop: 16, paddingBottom: 48 },
  party: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 24, marginTop: spacing.xl },
  label: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 13 }, muted: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 6, lineHeight: 18 },
  eyebrow: { color: colors.muted, fontFamily: 'Inter_600SemiBold', fontSize: 10, letterSpacing: 0.8, marginTop: 8 },
  row: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' }, flex: { flex: 1 },
  outcomes: { flexDirection: 'row', gap: 10, marginTop: spacing.lg }, outcome: { flex: 1, minHeight: 48, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm },
  item: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm, padding: 12, marginBottom: 8 },
  itemMeta: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 17, marginTop: 2 },
  planned: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 12, lineHeight: 17, maxWidth: '40%', textAlign: 'right' },
  quantityLabel: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 12 },
  quantities: { flexDirection: 'row', marginTop: 8, alignItems: 'flex-start' }, divider: { backgroundColor: colors.divider, width: 1, alignSelf: 'stretch', marginHorizontal: 12 },
  quantity: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 20, borderBottomWidth: 1, borderBottomColor: colors.border, paddingVertical: 6, minHeight: 44 }, calculatedQuantity: { textAlignVertical: 'center' }, danger: { color: colors.danger },
  bulkReasons: { marginBottom: 12 }, reasonSummary: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  input: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm, minHeight: 50, padding: 12, marginTop: 10, color: colors.ink, fontFamily: 'Inter_500Medium' },
  textArea: { backgroundColor: colors.background, borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm, minHeight: 80, padding: 12, marginTop: 12, textAlignVertical: 'top', color: colors.ink, fontFamily: 'Inter_400Regular' },
  invalid: { borderColor: colors.danger, backgroundColor: colors.dangerSoft }, reasons: { borderTopWidth: 1, borderTopColor: colors.divider, marginTop: 8, paddingTop: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }, chip: { borderColor: colors.border, borderWidth: 1, borderRadius: 99, paddingHorizontal: 12, minHeight: 44, justifyContent: 'center' }, selected: { backgroundColor: colors.ink }, selectedText: { color: colors.surface, fontFamily: 'Inter_500Medium', fontSize: 13 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 }, link: { paddingVertical: 12, minHeight: 44 }, linkText: { color: colors.ink, fontFamily: 'Inter_500Medium', fontSize: 12, textDecorationLine: 'underline' },
  submit: { minHeight: 54, backgroundColor: colors.ink, borderRadius: radius.sm, marginTop: spacing.xl, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10 }, submitText: { color: colors.surface, fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  notice: { backgroundColor: colors.warningSoft, borderRadius: radius.md, padding: spacing.md, marginTop: spacing.lg },
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.4)' }, modal: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.xl, width: '85%', alignItems: 'center' },
});
