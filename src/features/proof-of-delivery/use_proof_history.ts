import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { subscribeToSessionChange } from '../../auth/session';
import { subscribeToOfflineWorkspace } from '../../auth/offline_workspace';
import { getOfflineScope } from '../../offline/cache';
import { useConnectivity } from '../../offline/connectivity';

/** Focus-owned reads; invalidate before authorizing a replacement account/workspace. */
export function useProofHistory<T>(identity: string, load: (refresh: boolean, append?: boolean) => Promise<T>) {
  const { isResolved, isOffline } = useConnectivity();
  const [state, setState] = useState<{ identity: string; data?: T; loading: boolean; error?: string }>({ identity, loading: true });
  const refreshRef = useRef<(append?: boolean) => void>(() => {});
  useFocusEffect(useCallback(() => {
    let active = true, generation = 0, busy = false;
    let owner: string | null = null;
    const blank = () => { generation++; busy = false; owner = null; setState({ identity, loading: true }); };
    const read = async (append = false) => {
      if (!active || busy || AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
      busy = true;
      setState((previous) => ({ ...previous, loading: true }));
      const ticket = generation;
      const current = () => active && ticket === generation;
      try {
        const scope = await getOfflineScope();
        if (!current()) return;
        if (!scope) { setState({ identity, loading: false, error: 'Sign in or unlock saved work to view proofs.' }); return; }
        if (owner && owner !== scope) setState({ identity, loading: true });
        owner = scope;
        const publish = async (refresh: boolean) => {
          if (!current()) return false;
          const before = await getOfflineScope();
          if (!current()) return false;
          if (before !== scope) { blank(); return false; }
          const data = await load(refresh, append);
          if (!current()) return false;
          const after = await getOfflineScope();
          if (!current()) return false;
          if (after !== scope) { blank(); return false; }
          setState({ identity, data, loading: false });
          return true;
        };
        if (append) {
          if (isResolved && !isOffline) await publish(false);
        } else if (await publish(false) && isResolved && !isOffline) await publish(true);
      } catch {
        if (current()) {
          const scope = await getOfflineScope().catch(() => null);
          if (!current()) return;
          if (!scope || scope !== owner) { blank(); setState({ identity, loading: false, error: 'Sign in or unlock saved work to view proofs.' }); }
          else setState((previous) => ({ ...previous, loading: false, error: 'Could not refresh proofs. Pull down to try again.' }));
        }
      } finally { if (current()) busy = false; }
    };
    const restart = () => { blank(); void read(); };
    const session = subscribeToSessionChange(restart);
    const workspace = subscribeToOfflineWorkspace(restart);
    const app = AppState.addEventListener('change', (status) => { if (status === 'active') restart(); else blank(); });
    refreshRef.current = (append) => { void read(append); };
    restart();
    const interval = setInterval(() => { void read(); }, 30000);
    return () => {
      active = false; generation++; clearInterval(interval);
      session(); workspace(); app.remove(); refreshRef.current = () => {};
      setState({ identity, loading: true });
    };
  }, [identity, load, isResolved, isOffline]));
  return { ...(state.identity === identity ? state : { loading: true, data: undefined, error: undefined }), refresh: () => refreshRef.current(), loadMore: () => refreshRef.current(true) };
}
