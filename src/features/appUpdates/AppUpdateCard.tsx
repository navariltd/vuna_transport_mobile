import * as Application from 'expo-application';
import { Ionicons } from '@expo/vector-icons';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { colors } from '../../shared/theme';
import { useAppUpdate } from './AppUpdateProvider';

export function AppUpdateCard({ compact = false }: { compact?: boolean }) {
  const { release, status, error, supported, check, install } = useAppUpdate();
  const busy = ['checking', 'downloading', 'verifying', 'installing'].includes(status);
  const labels = { idle: 'Check for updates', checking: 'Checking…', current: 'You are up to date', downloading: 'Downloading update…', verifying: 'Verifying update…', ready: 'Install update', installing: 'Opening installer…', error: 'Retry update check' };
  if (compact) return <View>
    <Pressable accessibilityRole="button" accessibilityLabel={supported ? labels[status] : 'App updates unavailable'} disabled={busy || !supported} onPress={() => { void (status === 'ready' ? install() : check(true)); }} style={[styles.compactRow, busy && styles.disabled]}>
      <View style={styles.compactIcon}><Ionicons name="refresh-outline" size={18} color={status === 'ready' ? colors.primary : colors.muted} /></View>
      <View style={styles.compactCopy}><Text style={[styles.compactTitle, status === 'ready' && styles.readyText]}>{supported ? labels[status] : 'App updates'}</Text><Text style={styles.compactMeta}>{Application.nativeApplicationVersion || 'Development build'}{Application.nativeBuildVersion ? ' · build ' + Application.nativeBuildVersion : ''}</Text></View>
      <Ionicons name="chevron-forward" size={16} color={colors.faint} />
    </Pressable>
    {release ? <Text style={styles.compactNote}>Version {release.versionName} {status === 'ready' ? 'ready to install' : 'available'}</Text> : null}
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
  </View>;
  return <View style={styles.card}>
    <Text style={styles.heading}>App updates</Text>
    <Text style={styles.body}>{Application.nativeApplicationVersion || 'Development build'}{Application.nativeBuildVersion ? ' · build ' + Application.nativeBuildVersion : ''}</Text>
    {release ? <Text style={styles.body}>Version {release.versionName} {status === 'ready' ? 'is ready to install.' : 'is available.'}</Text> : null}
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {supported ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => { void (status === 'ready' ? install() : check(true)); }} style={[status === 'ready' ? styles.button : styles.checkButton, busy && styles.disabled]}><Text style={status === 'ready' ? styles.buttonText : styles.checkText}>{labels[status]}</Text></Pressable> : <Text style={styles.body}>Update checks are available in the installed Android release app.</Text>}
  </View>;
}

export function AppUpdatePrompt() {
  const { release, showPrompt, error, install, dismiss } = useAppUpdate();
  if (!release) return null;
  return <Modal transparent animationType="slide" visible={showPrompt} onRequestClose={dismiss}>
    <SafeAreaProvider>
    <View style={styles.backdrop}>
    <SafeAreaView edges={['top', 'left', 'right']} style={styles.modalBounds}>
    <SafeAreaView edges={['bottom']} style={styles.sheet}>
    <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetContent}>
      <Text style={styles.title}>Update ready</Text>
      <Text style={styles.body}>{Application.applicationName || 'Vuna Transport'} {release.versionName} is ready to install.</Text>
      {release.releaseNotes ? <Text style={styles.body}>{release.releaseNotes}</Text> : null}
      <Text style={styles.body}>Finish and sync your work before updating. Your saved account and app data will be kept.</Text>
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <Pressable accessibilityRole="button" onPress={() => { void install(); }} style={styles.button}><Text style={styles.buttonText}>Install update</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={dismiss} style={styles.later}><Text style={styles.heading}>Later</Text></Pressable>
    </ScrollView>
    </SafeAreaView>
    </SafeAreaView>
    </View>
    </SafeAreaProvider>
  </Modal>;
}

const styles = StyleSheet.create({
  compactRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider },
  compactIcon: { height: 28, width: 28, alignItems: 'center', justifyContent: 'center' },
  compactCopy: { flex: 1, gap: 4 }, compactTitle: { color: colors.ink, fontFamily: 'Inter_400Regular', fontSize: 13 }, compactMeta: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 11 },
  compactNote: { color: colors.muted, fontFamily: 'Inter_400Regular', fontSize: 12, marginVertical: 8, marginLeft: 44 }, readyText: { color: colors.primary },
  card: { marginTop: 24, paddingTop: 16, gap: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  checkButton: { minHeight: 44, alignSelf: 'stretch', justifyContent: 'center', paddingRight: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  checkText: { color: colors.ink, fontSize: 13, fontWeight: '500' },
  heading: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  body: { color: colors.muted, fontSize: 14, lineHeight: 21 },
  error: { color: colors.danger, fontSize: 14, lineHeight: 21 },
  button: { backgroundColor: colors.ink, borderRadius: 9, minHeight: 48, alignItems: 'center', justifyContent: 'center', padding: 12 },
  buttonText: { color: colors.surface, fontSize: 15, fontWeight: '600' },
  disabled: { opacity: 0.55 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  modalBounds: { flex: 1, justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.surface, maxHeight: '100%', flexShrink: 1, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  sheetScroll: { flexGrow: 0, flexShrink: 1 },
  sheetContent: { padding: 28, gap: 16 },
  title: { color: colors.ink, fontSize: 24, fontWeight: '700' },
  later: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
