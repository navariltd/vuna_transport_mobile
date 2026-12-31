import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafeScreen } from '../shared/safe_screen';
import { clearSession, getSession, subscribeToSessionChange } from './session';
import { availableOfflineWorkspace, getUnlockedOfflineWorkspace, subscribeToOfflineWorkspace, unlockOfflineWorkspace, type OfflineWorkspace } from './offline_workspace';
import { checkingOfflineAccess, watchOfflineAccess, type OfflineAccessState } from './offline_access_watch';
import { useConnectivity } from '../offline/connectivity';
import { colors, radius } from '../shared/theme';

export function OfflineUnlockButton({ siteUrl, disabled, onUnlocked }: { siteUrl: string; disabled?: boolean; onUnlocked: () => void }) {
  const [workspace, setWorkspace] = useState<OfflineWorkspace | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const refresh = () => { void availableOfflineWorkspace().then((value) => { if (alive) setWorkspace(value?.siteUrl === siteUrl ? value : null); }).catch(() => { if (alive) setWorkspace(null); }); };
    refresh();
    const remove = subscribeToOfflineWorkspace(refresh);
    return () => { alive = false; remove(); };
  }, [siteUrl]);
  if (!workspace) return null;
  return <View style={styles.option}>
    <Pressable accessibilityRole="button" disabled={disabled || busy} style={styles.secondary} onPress={async () => {
      setBusy(true); setError('');
      try { await unlockOfflineWorkspace(siteUrl); onUnlocked(); }
      catch (exception) { setError(exception instanceof Error ? exception.message : 'Could not unlock saved work.'); }
      finally { setBusy(false); }
    }}>{busy ? <ActivityIndicator /> : <Text style={styles.secondaryText}>Unlock saved work</Text>}</Pressable>
    <Text style={styles.hint}>{workspace.user} · device biometrics or PIN</Text>
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
  </View>;
}

/** An opaque gate also protects already-rendered screens on background/expiry. */
export function OfflineAccessGate() {
  const router = useRouter();
  const { isOffline, isResolved } = useConnectivity();
  const [state, setState] = useState<OfflineAccessState>(checkingOfflineAccess);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setState(checkingOfflineAccess);
    if (!isResolved) return;
    setError('');
    return watchOfflineAccess(isOffline, setState);
  }, [isOffline, isResolved]);
  return <>
    <Modal visible={state.checking || state.locked} animationType="fade" onRequestClose={() => undefined}>
      <SafeAreaProvider>
      <SafeScreen style={styles.safeScreen}>
      <ScrollView contentContainerStyle={styles.screen}>
        {!isResolved || state.checking ? <ActivityIndicator accessibilityLabel="Checking access" color={colors.primary} /> : <>
        <Text style={styles.title}>{state.workspace ? 'Unlock saved work' : 'Sign in to continue'}</Text>
        <Text style={styles.description}>{state.workspace ? 'Use your phone’s fingerprint or PIN.' : 'Connect to the internet and sign in. Your saved work is safe.'}</Text>
        {state.workspace ? <Pressable accessibilityRole="button" disabled={busy} style={styles.primary} onPress={async () => {
          setBusy(true); setError('');
          try { await unlockOfflineWorkspace(state.workspace!.siteUrl); }
          catch (exception) { setError(exception instanceof Error ? exception.message : 'Could not unlock saved work.'); }
          finally { setBusy(false); }
        }}>{busy ? <ActivityIndicator color={colors.onPrimary} /> : <Text style={styles.primaryText}>Unlock</Text>}</Pressable> : null}
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <Pressable accessibilityRole="button" disabled={busy} style={state.workspace ? styles.secondary : styles.primary} onPress={async () => {
          await clearSession();
          router.replace('/login');
        }}><Text style={state.workspace ? styles.secondaryText : styles.primaryText}>Sign in</Text></Pressable>
        </>}
      </ScrollView>
      </SafeScreen>
      </SafeAreaProvider>
    </Modal>
    <OfflineReauthenticationNotice />
  </>;
}

function OfflineReauthenticationNotice() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try { const [session, workspace] = await Promise.all([getSession(), getUnlockedOfflineWorkspace()]); if (alive) setVisible(!session && Boolean(workspace)); }
      catch { if (alive) setVisible(false); }
    };
    void refresh();
    const workspaceChange = subscribeToOfflineWorkspace(() => { void refresh(); });
    const sessionChange = subscribeToSessionChange(() => { void refresh(); });
    return () => { alive = false; workspaceChange(); sessionChange(); };
  }, []);
  return visible ? <Pressable accessibilityRole="button" style={[styles.banner, { top: insets.top + 8, left: insets.left + 16, right: insets.right + 16 }]} onPress={() => router.push('/login')}><Text style={styles.bannerText}>Saved work · Sign in to sync</Text></Pressable> : null;
}

const styles = StyleSheet.create({
  safeScreen: { flex: 1, backgroundColor: colors.background },
  screen: { flexGrow: 1, justifyContent: 'center', padding: 28 },
  title: { color: colors.ink, fontSize: 26, fontFamily: 'Inter_700Bold' }, description: { color: colors.muted, fontSize: 14, lineHeight: 21, marginTop: 10, fontFamily: 'Inter_400Regular' },
  option: { marginTop: 16 }, hint: { color: '#6B6B6B', fontSize: 12, textAlign: 'center', marginTop: 4 },
  primary: { backgroundColor: colors.primary, borderRadius: radius.sm, minHeight: 52, alignItems: 'center', justifyContent: 'center', marginTop: 24 }, primaryText: { color: colors.onPrimary, fontSize: 15, fontFamily: 'Inter_600SemiBold' },
  secondary: { minHeight: 48, padding: 12, justifyContent: 'center', alignItems: 'center' }, secondaryText: { color: '#111111', fontSize: 14, fontWeight: '500' },
  error: { color: '#A32929', fontSize: 14, lineHeight: 20, marginTop: 12 },
  banner: { position: 'absolute', padding: 10, borderRadius: 8, backgroundColor: '#FFF0D4', zIndex: 1000 }, bannerText: { color: '#704C0E', fontSize: 12, textAlign: 'center' },
});
