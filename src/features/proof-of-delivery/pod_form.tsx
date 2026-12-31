import { SafeScreen } from '../../shared/safe_screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { ScrollViewInstance, TextInputInstance } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { FieldError, TaskErrorBanner } from '../requests/components';
import { ScreenHeader } from '../trips/components';
import { useTaskFonts } from '../trips/task_components';
import { SignaturePad } from './signature_pad';
import { applySharedRejectionReason, depotRejectedQuantity, editRejectedQuantity, rejectedQuantity, rejectedQuantityInputError, validatePODForm, type PODFormDraft, type PODFormItem, type PODFormSubmission } from './form_model';
import { normalizeEvidencePhotos } from '../../offline/evidence';
import { EvidencePhotoPicker } from '../evidence/photo_picker';
import type { EvidencePhoto } from '../evidence/types';
import { colors, radius, spacing } from '../../shared/theme';
import { useKeyboardScroll } from '../../shared/use_keyboard_scroll';

type Props = {
  initial: PODFormDraft; initialPhotos?: EvidencePhoto[]; initialSignature?: string | null; initialPhoto?: { uri: string; filename: string } | null;
  queuedStatus?: string | null; onSubmit: (value: PODFormSubmission) => Promise<void>;
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <View style={styles.section}><Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>{children}</View>;
}

/** One driver-facing editor; transaction-specific adapters own posting and sync. */
export function PODForm({ initial, initialSignature, initialPhoto, initialPhotos, queuedStatus, onSubmit }: Props) {
  const [fontsLoaded] = useTaskFonts();
  const [draft, setDraft] = useState(initial);
  const [signature, setSignature] = useState<string | null>(initialSignature || null);
  const [signatureOpen, setSignatureOpen] = useState(false);
  const [pendingSignature, setPendingSignature] = useState<string | null>(null);
  const [rejectedEdits, setRejectedEdits] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState(() => normalizeEvidencePhotos(initialPhotos, initialPhoto?.uri, initialPhoto?.filename));
  const processingPhotoRef = useRef(false);
  const readOnly = Boolean(queuedStatus);
  useEffect(() => {
    if (!queuedStatus) return;
    setDraft(initial); setSignature(initialSignature || null); setSignatureOpen(false); setRejectedEdits({});
    setPhotos(normalizeEvidencePhotos(initialPhotos, initialPhoto?.uri, initialPhoto?.filename));
  }, [queuedStatus, initial, initialSignature, initialPhotos, initialPhoto]);
  const [busy, setBusy] = useState(false);
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const [error, setError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [focusedReceiver, setFocusedReceiver] = useState<'name' | 'phone' | null>(null);
  const [reasonTarget, setReasonTarget] = useState<{ itemId?: string } | null>(null);
  const [reasonSearch, setReasonSearch] = useState('');
  const locked = useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const keyboardScroll = useKeyboardScroll(scroll);
  const phoneInput = useRef<TextInputInstance>(null);
  const pickup = draft.mode === 'pickup';
  const title = pickup ? 'Proof of Pickup' : 'Proof of Delivery';
  const rejectedItems = draft.items.filter((item) => rejectedQuantity(item, draft.mode) > 0);
  const sharedReason = rejectedItems.length && rejectedItems.every((item) => item.reason === rejectedItems[0].reason) ? rejectedItems[0].reason : undefined;
  const selectedReason = reasonTarget?.itemId ? draft.items.find((item) => item.id === reasonTarget.itemId)?.reason : sharedReason;
  const openReasons = (itemId?: string) => {
    if (readOnly || busy) return;
    Keyboard.dismiss(); setReasonSearch(''); setReasonTarget({ itemId });
  };
  useEffect(() => { if (error) requestAnimationFrame(() => scroll.current?.scrollTo({ y: 0, animated: true })); }, [error]);
  const update = (id: string, values: Partial<PODFormItem>) => {
    if ('accepted' in values || 'recordMissing' in values) setRejectedEdits((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)));
    setDraft((current) => ({ ...current, items: current.items.map((item) => {
      if (item.id !== id) return item;
      const next = { ...item, ...values };
      if ('accepted' in values && !('rejected' in values) && !next.recordMissing) {
        next.rejected = Number.isFinite(Number(next.accepted)) ? String(Math.max(next.planned - Number(next.accepted), 0)) : '';
      }
      return next;
    }) }));
    setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.endsWith(`.${id}`))));
  };
  const outcome = (accepted: boolean) => {
    setRejectedEdits({});
    setDraft((current) => ({ ...current, items: current.items.map((item) => ({ ...item, accepted: String(accepted ? item.planned : 0), rejected: String(accepted ? 0 : item.planned), recordMissing: false })) }));
  };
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
    {reasonTarget && !readOnly && !busy ? <Modal visible transparent animationType="fade" onRequestClose={() => setReasonTarget(null)}>
      <SafeAreaProvider><SafeScreen style={styles.signatureBackdrop}>
        <View style={styles.signatureCenter}>
          <View accessibilityViewIsModal style={styles.signatureDialog}>
            <View style={styles.reasonDialogHeader}>
              <Text accessibilityRole="header" style={[styles.signatureTitle, styles.flex]}>{reasonTarget.itemId ? 'Rejection reason' : 'Reason for all rejected items'}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Close rejection reasons" onPress={() => setReasonTarget(null)} style={styles.reasonClose}><Ionicons name="close" size={22} color={colors.ink} /></Pressable>
            </View>
            <TextInput accessibilityLabel="Search rejection reasons" placeholder="Search reasons" placeholderTextColor={colors.faint} value={reasonSearch} onChangeText={setReasonSearch} autoCorrect={false} style={styles.reasonSearch} />
            <ScrollView keyboardShouldPersistTaps="handled" accessibilityRole="radiogroup" accessibilityLabel="Rejection reasons">
              {draft.rejectionReasons.filter((reason) => reason.toLowerCase().includes(reasonSearch.trim().toLowerCase())).map((reason) => <Pressable key={reason} accessibilityRole="radio" accessibilityLabel={reason} accessibilityState={{ selected: selectedReason === reason }} style={[styles.reasonOption, selectedReason === reason && styles.reasonOptionSelected]} onPress={() => {
                if (readOnly || busy) return;
                if (reasonTarget.itemId) update(reasonTarget.itemId, { reason });
                else {
                  setDraft((current) => applySharedRejectionReason(current, reason));
                  setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !rejectedItems.some((item) => key === `rejection.${item.id}`))));
                }
                Keyboard.dismiss(); setReasonTarget(null);
              }}><Ionicons name={selectedReason === reason ? 'radio-button-on' : 'radio-button-off'} size={20} color={selectedReason === reason ? colors.primary : colors.muted} /><Text style={[styles.label, styles.flex]}>{reason}</Text></Pressable>)}
              {!draft.rejectionReasons.length ? <Text style={styles.muted}>No rejection reasons available. Explain the rejection in Remarks.</Text> : !draft.rejectionReasons.some((reason) => reason.toLowerCase().includes(reasonSearch.trim().toLowerCase())) ? <Text style={styles.muted}>No matching reasons.</Text> : null}
            </ScrollView>
          </View>
        </View>
      </SafeScreen></SafeAreaProvider>
    </Modal> : null}
    {signatureOpen && !readOnly && !busy ? <Modal visible transparent animationType="fade" onRequestClose={() => setSignatureOpen(false)}>
      <SafeAreaProvider><SafeScreen style={styles.signatureBackdrop}>
        <View style={styles.signatureCenter}>
          <View accessibilityViewIsModal style={styles.signatureDialog}>
            <Text accessibilityRole="header" style={styles.signatureTitle}>{pickup ? 'Release signature' : 'Receiver signature'}</Text>
            <ScrollView keyboardShouldPersistTaps="handled" scrollEnabled={false}>
              {signatureOpen ? <SignaturePad onChange={setPendingSignature} /> : null}
            </ScrollView>
            <View style={styles.signatureActions}>
              <Pressable accessibilityRole="button" accessibilityLabel="Cancel signature" onPress={() => setSignatureOpen(false)} style={styles.signatureCancel}><Text style={styles.label}>Cancel</Text></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Use signature" accessibilityState={{ disabled: !pendingSignature }} disabled={!pendingSignature} onPress={() => { if (!pendingSignature) return; setSignature(pendingSignature); setSignatureOpen(false); }} style={[styles.signatureDone, !pendingSignature && styles.disabled]}><Text style={styles.submitText}>Done</Text></Pressable>
            </View>
          </View>
        </View>
      </SafeScreen></SafeAreaProvider>
    </Modal> : null}
    <Modal visible={busy} transparent animationType="fade" onRequestClose={() => undefined} statusBarTranslucent><View style={styles.overlay}><View style={styles.modal}><ActivityIndicator size="large" color={colors.primary} /><Text accessibilityLiveRegion="polite" style={styles.party}>Submitting…</Text></View></View></Modal>
    <ScrollView ref={scroll} {...keyboardScroll} automaticallyAdjustKeyboardInsets={false} keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <ScreenHeader back title={title} />
      {error ? <TaskErrorBanner title="Check this proof" message={error} /> : null}
      {queuedStatus ? <View style={styles.notice}><Text style={styles.label}>Saved on this device · {queuedStatus}</Text><Text style={styles.muted}>Stock and trip completion are only confirmed after synchronization.</Text></View> : null}
      <Text style={styles.party}>{draft.party}</Text><Text style={styles.muted}>{draft.reference}</Text>
      <View pointerEvents={readOnly ? 'none' : 'auto'} accessibilityState={{ disabled: readOnly }}>
      <View style={styles.outcomes}>
        <Pressable accessibilityRole="button" disabled={readOnly || busy} onPress={() => outcome(true)} style={[styles.outcome, styles.acceptOutcome]}><Ionicons name="checkmark-circle-outline" size={19} color={colors.success} /><Text style={[styles.label, styles.acceptText]}>{pickup ? 'Collect all' : 'Accept all'}</Text></Pressable>
        <Pressable accessibilityRole="button" disabled={readOnly || busy} onPress={() => outcome(false)} style={[styles.outcome, styles.rejectOutcome]}><Ionicons name="close-circle-outline" size={19} color={colors.danger} /><Text style={[styles.label, styles.danger]}>{pickup ? 'Collect none' : 'Reject all'}</Text></Pressable>
      </View>
      <Section title={pickup ? 'Collected quantities' : 'Delivered quantities'}>
        {rejectedItems.length > 1 && draft.rejectionReasons.length > 0 ? <View style={styles.bulkReasons}>
          <Pressable disabled={readOnly || busy} accessibilityRole="button" accessibilityLabel="Apply rejection reason to all" style={styles.reasonSummary} onPress={() => openReasons()}><Text style={[styles.label, styles.flex]}>Apply reason to all {rejectedItems.length} rejected items{sharedReason ? ` · ${sharedReason}` : ''}</Text><Ionicons name="chevron-down" size={18} color={colors.muted} /></Pressable>
        </View> : null}
        {draft.items.map((item) => {
          const rejected = rejectedQuantity(item, draft.mode);
          const missing = Math.max(item.planned - Number(item.accepted) - rejected, 0);
          const collected = item.accepted.trim() && Number.isFinite(Number(item.accepted)) && Number(item.accepted) >= 0 && Number(item.accepted) <= item.planned ? Number(item.accepted) : undefined;
          const uncollected = collected !== undefined ? Number((item.planned - collected).toFixed(6)) : undefined;
          return <View key={item.id} style={styles.item}>
            <View style={styles.row}><View style={styles.flex}><Text style={styles.label}>{item.itemName || item.itemCode}</Text><Text style={styles.itemMeta}>{item.itemCode}{item.batch ? ` · Batch ${item.batch}` : ''}{pickup && item.sourceDocument ? ` · ${item.sourceDocument}` : ''}</Text></View>{!pickup ? <Text style={styles.planned}>of {item.planned} {item.uom}</Text> : null}</View>
            {!pickup && item.sourceDocument ? <Text style={styles.itemMeta}>Source: {item.sourceDocument}</Text> : null}
            <View style={styles.quantities}>
              <View style={styles.flex}><Text style={styles.quantityLabel}>{pickup ? 'Collected' : 'Accepted'}</Text><TextInput onFocus={keyboardScroll.onFocusCapture} onBlur={keyboardScroll.onBlurCapture} editable={!readOnly} accessibilityLabel={`${pickup ? 'Collected' : 'Accepted'} quantity in ${item.uom} for ${item.itemCode}`} keyboardType="decimal-pad" selectTextOnFocus value={item.accepted} onChangeText={(accepted) => update(item.id, { accepted })} style={[styles.quantity, pickup && styles.pickupEditableQuantity, pickup && Number(collected) > 0 && styles.collectedQuantity, errors[`quantity.${item.id}`] && styles.invalid]} /><FieldError message={errors[`quantity.${item.id}`]} /></View>
              <View style={styles.divider} />
              <View style={styles.flex}><View style={styles.calculatedLabel}><Text style={styles.quantityLabel}>{pickup ? 'Uncollected' : 'Rejected'}</Text>{pickup ? <Ionicons accessible={false} name="lock-closed-outline" size={12} color={colors.muted} /> : null}</View>{!pickup ? <TextInput onFocus={keyboardScroll.onFocusCapture} onBlur={keyboardScroll.onBlurCapture} editable={!readOnly} accessibilityLabel={`Rejected quantity in ${item.uom} for ${item.itemCode}`} keyboardType="decimal-pad" selectTextOnFocus value={item.recordMissing ? item.rejected : rejectedEdits[item.id] ?? (item.accepted.trim() && Number.isFinite(rejected) ? String(rejected) : '')} onChangeText={(value) => {
                const inputError = value.trim() ? rejectedQuantityInputError(item, value) : undefined;
                update(item.id, editRejectedQuantity(item, draft.mode, value));
                setRejectedEdits((current) => ({ ...current, [item.id]: inputError ? '' : value }));
                setErrors((current) => ({ ...current, [`rejected.${item.id}`]: inputError || '' }));
              }} style={[styles.quantity, rejected > 0 && styles.danger, (errors[`rejected.${item.id}`] || errors[`quantity.${item.id}`]) && styles.invalid]} /> : <Text accessibilityLabel={`Uncollected quantity (calculated) in ${item.uom} for ${item.itemCode}`} accessibilityState={{ disabled: true }} style={[styles.quantity, styles.calculatedQuantity, Number(uncollected) > 0 && styles.uncollectedQuantity]}>{uncollected ?? '—'}</Text>}<FieldError message={errors[`rejected.${item.id}`]} /></View>
            </View>
            {pickup ? <Text accessibilityLiveRegion="polite" style={styles.pickupProgress}>Collected {collected ?? '—'} of {item.planned} {item.uom}</Text> : null}
            {draft.mode === 'depot' ? <Pressable disabled={readOnly || busy} style={styles.link} onPress={() => update(item.id, { recordMissing: !item.recordMissing, rejected: String(Number.isFinite(rejected) ? rejected : 0) })}><Text style={styles.linkText}>{item.recordMissing ? 'All goods accounted for' : 'Record missing / unaccounted goods'}</Text></Pressable> : null}
            {item.recordMissing ? <Text style={styles.muted}>Unaccounted: {Number.isFinite(missing) ? missing : '—'} {item.uom}. Explain this in Remarks.</Text> : null}
            {rejected > 0 ? <View style={styles.reasons}>
              <Pressable disabled={readOnly || busy} accessibilityRole="button" accessibilityLabel={`Select rejection reason for ${item.itemCode}`} style={styles.reasonSummary} onPress={() => openReasons(item.id)}><View style={styles.flex}><Text style={styles.quantityLabel}>Rejection reason</Text><Text style={[styles.label, styles.reasonValue]}>{item.reason || 'Select reason'}</Text></View><Ionicons name="chevron-down" size={18} color={colors.muted} /></Pressable>
              <FieldError message={errors[`rejection.${item.id}`]} />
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
      <Section title={pickup ? 'Released by' : 'Receiver'}>
        <View style={styles.receiverFields}>
          <View style={styles.receiverField}>
            <Text style={styles.receiverLabel}>{pickup ? 'Released by' : 'Receiver name'}</Text>
            <TextInput accessibilityLabel={pickup ? 'Name of person releasing goods' : 'Receiver name'} editable={!readOnly} value={draft.receivedBy} onChangeText={(receivedBy) => { setDraft({ ...draft, receivedBy }); setErrors((current) => ({ ...current, receivedBy: '' })); }} autoCapitalize="words" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => phoneInput.current?.focus()} onFocus={() => { setFocusedReceiver('name'); keyboardScroll.onFocusCapture(); }} onBlur={() => { setFocusedReceiver(null); keyboardScroll.onBlurCapture(); }} selectionColor={colors.primary} style={[styles.receiverInput, focusedReceiver === 'name' && styles.receiverFocused, errors.receivedBy && styles.invalid]} />
            <FieldError message={errors.receivedBy} />
          </View>
          <View style={styles.receiverField}>
            <Text style={styles.receiverLabel}>Phone number (optional)</Text>
            <TextInput ref={phoneInput} accessibilityLabel="Phone number (optional)" editable={!readOnly} value={draft.phone} onChangeText={(phone) => setDraft({ ...draft, phone })} keyboardType="phone-pad" returnKeyType="done" onSubmitEditing={Keyboard.dismiss} onFocus={() => { setFocusedReceiver('phone'); keyboardScroll.onFocusCapture(); }} onBlur={() => { setFocusedReceiver(null); keyboardScroll.onBlurCapture(); }} selectionColor={colors.primary} style={[styles.receiverInput, focusedReceiver === 'phone' && styles.receiverFocused]} />
          </View>
        </View>
      </Section>
      <Section title={pickup ? 'Release signature' : 'Receiver signature'}>
        {signature ? <View style={styles.signaturePreview}><SvgXml xml={signature} width="100%" height={72} /></View> : null}
        {readOnly ? !signature ? <Text style={styles.muted}>No signature recorded.</Text> : null : <Pressable accessibilityRole="button" accessibilityLabel={signature ? 'Replace signature' : 'Add signature'} disabled={busy} onPress={() => { Keyboard.dismiss(); setPendingSignature(null); setSignatureOpen(true); }} style={styles.evidenceButton}><Ionicons name="pencil-outline" size={19} color={colors.primary} /><Text style={styles.evidenceButtonText}>{signature ? 'Replace signature' : 'Add signature'}</Text></Pressable>}
      </Section>
      </View>
      <Section title={pickup ? 'Pickup photos' : 'Delivery photos'}><EvidencePhotoPicker compact photos={photos} disabled={readOnly || busy} onChange={setPhotos} onBusyChange={(value) => { processingPhotoRef.current = value; setProcessingPhoto(value); }} onError={setError} /></Section>
      <Section title="Remarks"><TextInput onFocus={keyboardScroll.onFocusCapture} onBlur={keyboardScroll.onBlurCapture} accessibilityLabel="Remarks" editable={!readOnly} multiline value={draft.remarks} onChangeText={(remarks) => { setDraft({ ...draft, remarks }); setErrors((current) => ({ ...current, remarks: '' })); }} placeholder="Add notes or observations" placeholderTextColor={colors.faint} style={[styles.textArea, errors.remarks && styles.invalid]} /><FieldError message={errors.remarks} /></Section>
      <Pressable disabled={readOnly || busy || processingPhoto} onPress={() => void submit()} style={styles.submit}><Text style={styles.submitText}>Submit</Text><Ionicons name="checkmark" size={21} color={colors.surface} /></Pressable>
    </ScrollView>
  </KeyboardAvoidingView></SafeScreen>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background }, content: { alignSelf: 'center', maxWidth: 720, width: '100%', padding: 20, paddingTop: 8, paddingBottom: 32 },
  party: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 20, marginTop: 16 },
  section: { marginTop: 16 }, sectionTitle: { color: colors.muted, fontFamily: 'Inter_600SemiBold', fontSize: 13, marginBottom: 12 },
  label: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 13 }, muted: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, marginTop: 6, lineHeight: 18 },
  eyebrow: { color: colors.muted, fontFamily: 'Inter_600SemiBold', fontSize: 10, letterSpacing: 0.8, marginTop: 8 },
  row: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' }, flex: { flex: 1 },
  outcomes: { flexDirection: 'row', gap: 8, marginTop: 16 }, outcome: { flex: 1, minHeight: 44, flexDirection: 'row', gap: 8, padding: 8, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: radius.sm },
  acceptOutcome: { backgroundColor: colors.successSoft, borderColor: colors.successSoft }, acceptText: { color: colors.success },
  rejectOutcome: { backgroundColor: colors.dangerSoft, borderColor: colors.dangerBorder },
  item: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm, padding: 10, marginBottom: 8 },
  itemMeta: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 17, marginTop: 2 },
  planned: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 12, lineHeight: 17, maxWidth: '40%', textAlign: 'right' },
  quantityLabel: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 12 },
  quantities: { flexDirection: 'row', marginTop: 4, alignItems: 'flex-start' }, divider: { backgroundColor: colors.divider, width: 1, alignSelf: 'stretch', marginHorizontal: 12 },
  quantity: { color: colors.ink, fontFamily: 'Inter_700Bold', fontSize: 20, borderBottomWidth: 1, borderBottomColor: colors.border, paddingVertical: 6, minHeight: 44 },
  calculatedQuantity: { textAlignVertical: 'center', color: colors.muted, backgroundColor: colors.divider, borderBottomWidth: 0, borderRadius: 6, paddingHorizontal: 10 },
  pickupEditableQuantity: { borderRadius: 6, paddingHorizontal: 10 },
  collectedQuantity: { backgroundColor: colors.successSoft, color: colors.success },
  uncollectedQuantity: { backgroundColor: colors.warningSoft, color: colors.warning },
  calculatedLabel: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  pickupProgress: { color: colors.muted, fontFamily: 'Inter_500Medium', fontSize: 12, lineHeight: 18, marginTop: 8 },
  danger: { color: colors.danger },
  bulkReasons: { marginBottom: 12 }, reasonSummary: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  reasonValue: { marginTop: 4 },
  reasonDialogHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  reasonClose: { alignItems: 'center', justifyContent: 'center', minHeight: 48, minWidth: 48, marginTop: -12, marginRight: -8 },
  reasonSearch: { borderColor: colors.border, borderWidth: 1, borderRadius: 8, color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 15, minHeight: 48, paddingHorizontal: 12, marginBottom: 8 },
  reasonOption: { alignItems: 'center', borderBottomColor: colors.divider, borderBottomWidth: 1, flexDirection: 'row', gap: 12, minHeight: 48, paddingHorizontal: 8, paddingVertical: 12 },
  reasonOptionSelected: { backgroundColor: colors.primarySoft },
  input: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm, minHeight: 50, padding: 12, marginTop: 10, color: colors.ink, fontFamily: 'Inter_500Medium' },
  receiverFields: { gap: 16, marginTop: 4 }, receiverField: { position: 'relative' },
  receiverLabel: { position: 'absolute', top: -9, left: 12, paddingHorizontal: 4, backgroundColor: colors.background, color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 18, zIndex: 1 },
  receiverInput: { backgroundColor: colors.background, borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm, minHeight: 52, paddingHorizontal: 14, paddingVertical: 12, color: colors.ink, fontFamily: 'Inter_500Medium', fontSize: 15 },
  receiverFocused: { borderColor: colors.primary },
  signatureBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  signatureCenter: { flex: 1, justifyContent: 'center', padding: 20 },
  signatureDialog: { alignSelf: 'center', backgroundColor: colors.surface, borderRadius: 12, maxHeight: '90%', maxWidth: 600, padding: 16, width: '100%' },
  signatureTitle: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 18, marginBottom: 16 },
  signatureActions: { flexDirection: 'row', gap: 12, justifyContent: 'flex-end', marginTop: 12 },
  signatureCancel: { alignItems: 'center', justifyContent: 'center', minHeight: 48, paddingHorizontal: 16 },
  signatureDone: { alignItems: 'center', backgroundColor: colors.primary, borderRadius: 8, justifyContent: 'center', minHeight: 48, paddingHorizontal: 24 },
  disabled: { opacity: 0.45 },
  signaturePreview: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 8, borderWidth: 1, marginBottom: 8, overflow: 'hidden' },
  evidenceButton: { alignItems: 'center', alignSelf: 'flex-start', backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder, borderRadius: 8, borderWidth: 1, flexDirection: 'row', gap: 8, minHeight: 48, paddingHorizontal: 12 },
  evidenceButtonText: { color: colors.primary, fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  textArea: { backgroundColor: colors.background, borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm, minHeight: 80, padding: 12, marginTop: 12, textAlignVertical: 'top', color: colors.ink, fontFamily: 'Inter_400Regular' },
  invalid: { borderColor: colors.danger, backgroundColor: colors.dangerSoft }, reasons: { borderTopWidth: 1, borderTopColor: colors.divider, marginTop: 8, paddingTop: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }, chip: { borderColor: colors.border, borderWidth: 1, borderRadius: 99, paddingHorizontal: 12, minHeight: 44, justifyContent: 'center' }, selected: { backgroundColor: colors.ink }, selectedText: { color: colors.surface, fontFamily: 'Inter_500Medium', fontSize: 13 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 }, link: { paddingVertical: 12, minHeight: 44 }, linkText: { color: colors.ink, fontFamily: 'Inter_500Medium', fontSize: 12, textDecorationLine: 'underline' },
  submit: { minHeight: 54, backgroundColor: colors.primary, borderRadius: radius.sm, marginTop: spacing.xl, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 10 }, submitText: { color: colors.surface, fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  notice: { backgroundColor: colors.warningSoft, borderRadius: radius.md, padding: spacing.md, marginTop: spacing.lg },
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.4)' }, modal: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.xl, width: '85%', alignItems: 'center' },
});
