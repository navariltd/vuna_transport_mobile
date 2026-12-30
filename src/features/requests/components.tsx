import { SafeScreen } from '../../shared/safe_screen';
import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { ActivityIndicator, Keyboard, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useEffect, useRef, useState } from 'react';
import type { ScrollViewInstance } from 'react-native';
import { ScreenHeader, StateView } from '../trips/components';
import { colors, radius, spacing } from '../../shared/theme';

export function RequestScreen({
  children,
  error,
  footer,
  keyboardScrollOffset = 0,
  loading,
  onBack,
  onRefresh,
  title,
}: {
  children: ReactNode;
  error?: string;
  footer?: ReactNode;
  keyboardScrollOffset?: number;
  loading?: boolean;
  onBack?: () => void;
  onRefresh?: () => Promise<unknown>;
  title: string;
}) {
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollYRef = useRef(0);
  const refreshInFlight = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const refresh = async () => {
    if (!onRefresh || refreshInFlight.current) return;
    refreshInFlight.current = true; setRefreshing(true); setRefreshError('');
    try { await onRefresh(); }
    catch (exception) { setRefreshError(exception instanceof Error ? exception.message : 'Could not refresh. Try again.'); }
    finally { refreshInFlight.current = false; setRefreshing(false); }
  };

  useEffect(() => {
    if (error) requestAnimationFrame(() => scrollRef.current?.scrollTo({ y: 0, animated: true }));
  }, [error]);

  useEffect(() => {
    if (!keyboardScrollOffset) return;
    const subscription = Keyboard.addListener('keyboardDidShow', () => {
      requestAnimationFrame(() => scrollRef.current?.scrollTo({
        y: scrollYRef.current + keyboardScrollOffset,
        animated: true,
      }));
    });
    return () => subscription.remove();
  }, [keyboardScrollOffset]);

  if (loading) return <SafeScreen style={styles.screen}><StateView loading /></SafeScreen>;

  return <SafeScreen style={styles.screen}><KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.screen}>
    <ScrollView
      style={styles.scroll}
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={[styles.content, footer ? styles.contentWithFooter : undefined]}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={() => { void refresh(); }} colors={[colors.primary]} tintColor={colors.primary} /> : undefined}
      onScroll={(event) => { scrollYRef.current = event.nativeEvent.contentOffset.y; }}
      ref={scrollRef}
      scrollEventThrottle={16}
    >
      <ScreenHeader back title={title} onBack={onBack} />
      {error || refreshError ? <TaskErrorBanner message={error || refreshError} /> : null}
      {children}
    </ScrollView>
    {footer ? <View style={styles.footer}>{footer}</View> : null}
  </KeyboardAvoidingView></SafeScreen>;
}

export function TaskErrorBanner({ message, title = 'Action could not be completed' }: { message: string; title?: string }) {
  return <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.errorBanner}>
    <View style={styles.errorIcon}><Ionicons color={colors.danger} name="alert-circle" size={21} /></View>
    <View style={styles.errorCopy}>
      <Text style={styles.errorTitle}>{title}</Text>
      <Text style={styles.errorMessage}>{message}</Text>
    </View>
  </View>;
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <View accessibilityRole="alert" style={styles.fieldError}>
    <Ionicons color={colors.danger} name="alert-circle-outline" size={14} />
    <Text style={styles.fieldErrorText}>{message}</Text>
  </View>;
}

export function OptionList({
  emptyText = 'No options found.',
  onSelect,
  options,
  selected,
}: {
  emptyText?: string;
  onSelect: (value: string) => void;
  options: { label: string; value: string; detail?: string }[];
  selected?: string;
}) {
  if (!options.length) return <Text style={styles.empty}>{emptyText}</Text>;
  return <View style={styles.optionList}>{options.map((option) => {
    const active = option.value === selected;
    return <Pressable key={option.value} onPress={() => onSelect(option.value)} style={[styles.option, active && styles.optionActive]}>
      <View style={styles.optionCopy}>
        <Text style={[styles.optionLabel, active && styles.optionLabelActive]}>{option.label}</Text>
        {option.detail ? <Text style={[styles.optionDetail, active && styles.optionDetailActive]}>{option.detail}</Text> : null}
      </View>
      {active ? <Ionicons color={colors.surface} name="checkmark-circle" size={20} /> : null}
    </Pressable>;
  })}</View>;
}

export function SubmitButton({ label, loading, disabled = false, onPress, pinned = false }: { label: string; loading?: boolean; disabled?: boolean; onPress: () => void; pinned?: boolean }) {
  return <Pressable accessibilityRole="button" disabled={loading || disabled} onPress={onPress} style={[styles.submit, pinned && styles.pinnedSubmit, (loading || disabled) && styles.disabled]}>
    {loading ? <ActivityIndicator color={colors.surface} /> : <><Text style={styles.submitText}>{label}</Text><Ionicons color={colors.surface} name="arrow-forward" size={19} /></>}
  </Pressable>;
}

export const requestStyles = StyleSheet.create({
  intro: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 14, lineHeight: 21, marginTop: spacing.lg },
  label: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 13, marginBottom: 9, marginTop: spacing.xl },
  input: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.sm, borderWidth: 1, color: colors.ink, fontFamily: 'Inter_500Medium', fontSize: 15, minHeight: 50, paddingHorizontal: 14 },
  invalidInput: { borderColor: colors.danger, backgroundColor: colors.dangerSoft },
  textArea: { backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.sm, borderWidth: 1, color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 14, minHeight: 96, padding: 14, textAlignVertical: 'top' },
  success: { alignItems: 'center', backgroundColor: colors.successSoft, borderRadius: radius.md, marginTop: spacing.xl, padding: spacing.xl },
  successTitle: { color: colors.success, fontFamily: 'Inter_700Bold', fontSize: 18, marginTop: 12 },
  successReference: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 14, marginTop: 8 },
  successText: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 13, lineHeight: 20, marginTop: 7, textAlign: 'center' },
});

const styles = StyleSheet.create({
  screen: { backgroundColor: colors.background, flex: 1 },
  scroll: { flex: 1 },
  content: { flexGrow: 1, padding: spacing.xl, paddingBottom: 48, paddingTop: 16 },
  contentWithFooter: { paddingBottom: spacing.md },
  footer: { backgroundColor: colors.surface, borderTopColor: colors.divider, borderTopWidth: 1, padding: spacing.md },
  errorBanner: { alignItems: 'flex-start', backgroundColor: colors.dangerSoft, borderColor: '#E7B6B6', borderRadius: radius.md, borderWidth: 1, flexDirection: 'row', gap: 10, marginTop: spacing.lg, padding: 14 },
  errorIcon: { alignItems: 'center', backgroundColor: colors.surface, borderRadius: 99, height: 32, justifyContent: 'center', width: 32 },
  errorCopy: { flex: 1 },
  errorTitle: { color: colors.danger, fontFamily: 'Inter_700Bold', fontSize: 13 },
  errorMessage: { color: colors.danger, fontFamily: 'Inter_400Regular', fontSize: 12, lineHeight: 18, marginTop: 3 },
  fieldError: { alignItems: 'center', flexDirection: 'row', gap: 5, marginTop: 6 },
  fieldErrorText: { color: colors.danger, flex: 1, fontFamily: 'Inter_500Medium', fontSize: 11, lineHeight: 16 },
  empty: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 13, paddingVertical: 14 },
  optionList: { gap: 8 },
  option: { alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderRadius: radius.sm, borderWidth: 1, flexDirection: 'row', minHeight: 52, paddingHorizontal: 14, paddingVertical: 10 },
  optionActive: { backgroundColor: colors.ink, borderColor: colors.ink },
  optionCopy: { flex: 1 },
  optionLabel: { color: colors.ink, fontFamily: 'Inter_600SemiBold', fontSize: 13 },
  optionLabelActive: { color: colors.surface },
  optionDetail: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 11, marginTop: 3 },
  optionDetailActive: { color: colors.border },
  submit: { alignItems: 'center', backgroundColor: colors.ink, borderRadius: radius.sm, flexDirection: 'row', gap: 10, justifyContent: 'center', marginTop: spacing.xl, minHeight: 54 },
  pinnedSubmit: { backgroundColor: colors.primary, marginTop: 0 },
  submitText: { color: colors.surface, fontFamily: 'Inter_600SemiBold', fontSize: 15 },
  disabled: { opacity: 0.6 },
});
