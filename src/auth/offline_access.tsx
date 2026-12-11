import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, AppState, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafeScreen } from '../shared/safe_screen';
import { clearSession, getSession, subscribeToSessionChange } from './session';
import { availableOfflineWorkspace, getUnlockedOfflineWorkspace, isOfflineNetwork, isOfflineUnlockInProgress, lockOfflineWorkspace, offlineWorkspaceSelected, setOfflineConnectivity, subscribeToOfflineWorkspace, unlockOfflineWorkspace, type OfflineWorkspace } from './offline_workspace';
import { useConnectivity } from '../offline/connectivity';
import { ConnectivityBadge } from '../offline/components';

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
  const [state, setState] = useState<{ locked: boolean; workspace: OfflineWorkspace | null }>({ locked: true, workspace: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setOfflineConnectivity(!isResolved || isOffline);
    if (!isResolved) return;
    let alive = true;
    let sequence = 0;
    const refresh = async () => {
      const current = ++sequence;
      try {
        const [session, unlocked, available] = await Promise.all([getSession(), getUnlockedOfflineWorkspace(), availableOfflineWorkspace()]);
        if (alive && current === sequence) setState({ locked: !unlocked && Boolean((isOfflineNetwork() && session) || offlineWorkspaceSelected()), workspace: available });
      } catch {
        if (alive && current === sequence) setState({ locked: isOfflineNetwork() || offlineWorkspaceSelected(), workspace: null });
      }
    };
    void refresh();
    const unsubscribe = subscribeToOfflineWorkspace(() => { void refresh(); });
    const sessionChange = subscribeToSessionChange(() => { void refresh(); });
    const appState = AppState.addEventListener('change', (next) => {
      if (next !== 'active' && offlineWorkspaceSelected() && !isOfflineUnlockInProgress()) lockOfflineWorkspace();
      if (next === 'active') void refresh();
    });
    // Check lease expiry and persist a high-water clock while in use.
    const timer = setInterval(() => { void refresh(); }, 1000);
    return () => { alive = false; unsubscribe(); sessionChange(); appState.remove(); clearInterval(timer); };
  }, [isOffline, isResolved]);
  return <>
    <Modal visible={state.locked} animationType="fade" onRequestClose={() => undefined}>
      <SafeAreaProvider>
      <SafeScreen style={styles.safeScreen}>
      <ScrollView contentContainerStyle={styles.screen}>
        {!isResolved ? <ActivityIndicator /> : <>
        <View style={{ alignItems: 'flex-end', marginBottom: 16 }}><ConnectivityBadge /></View>
        <Text style={styles.title}>{state.workspace ? 'Unlock saved work' : 'Online sign-in needed'}</Text>
        <Text style={styles.description}>{state.workspace ? 'Use your phone’s biometrics or device PIN to continue.' : 'Connect and sign in to renew offline access. Saved submissions remain on this device.'}</Text>
        {state.workspace ? <Pressable accessibilityRole="button" disabled={busy} style={styles.primary} onPress={async () => {
          setBusy(true); setError('');
          try { await unlockOfflineWorkspace(state.workspace!.siteUrl); }
          catch (exception) { setError(exception instanceof Error ? exception.message : 'Could not unlock saved work.'); }
          finally { setBusy(false); }
        }}>{busy ? <ActivityIndicator color="white" /> : <Text style={styles.primaryText}>Unlock</Text>}</Pressable> : null}
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <Pressable accessibilityRole="button" disabled={busy} style={styles.secondary} onPress={async () => {
          await clearSession();
          router.replace('/login');
        }}><Text style={styles.secondaryText}>Sign in online</Text></Pressable>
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
  return visible ? <Pressable accessibilityRole="button" style={[styles.banner, { top: insets.top + 8, left: insets.left + 16, right: insets.right + 16 }]} onPress={() => router.push('/login')}><Text style={styles.bannerText}>Saved work mode · Sign in online to sync</Text></Pressable> : null;
}

const styles = StyleSheet.create({
  safeScreen: { flex: 1, backgroundColor: '#F7F7F5' },
  screen: { flexGrow: 1, justifyContent: 'center', padding: 28 },
  title: { color: '#111111', fontSize: 28, fontWeight: '700' }, description: { color: '#6B6B6B', fontSize: 16, lineHeight: 24, marginTop: 14 },
  option: { marginTop: 16 }, hint: { color: '#6B6B6B', fontSize: 12, textAlign: 'center', marginTop: 4 },
  primary: { backgroundColor: '#111111', borderRadius: 9, minHeight: 52, alignItems: 'center', justifyContent: 'center', marginTop: 24 }, primaryText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  secondary: { minHeight: 48, padding: 12, justifyContent: 'center', alignItems: 'center' }, secondaryText: { color: '#111111', fontSize: 14, fontWeight: '500' },
  error: { color: '#A32929', fontSize: 14, lineHeight: 20, marginTop: 12 },
  banner: { position: 'absolute', padding: 10, borderRadius: 8, backgroundColor: '#FFF0D4', zIndex: 1000 }, bannerText: { color: '#704C0E', fontSize: 12, textAlign: 'center' },
});
