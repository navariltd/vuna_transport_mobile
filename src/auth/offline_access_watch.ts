import { AppState } from 'react-native';
import { getSession, subscribeToSessionChange } from './session';
import { availableOfflineWorkspace, getUnlockedOfflineWorkspace, isOfflineNetwork, isOfflineUnlockInProgress, lockOfflineWorkspace, offlineWorkspaceSelected, setOfflineConnectivity, subscribeToOfflineWorkspace, type OfflineWorkspace } from './offline_workspace';

export type OfflineAccessState = { checking: boolean; locked: boolean; workspace: OfflineWorkspace | null };
export const checkingOfflineAccess: OfflineAccessState = { checking: true, locked: true, workspace: null };

/** Recheck on changes, not a polling loop. A single timer enforces the grant expiry. */
export function watchOfflineAccess(offline: boolean, onChange: (state: OfflineAccessState) => void) {
  let alive = true;
  let sequence = 0;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const clearExpiry = () => { if (expiry !== undefined) clearTimeout(expiry); expiry = undefined; };
  const refresh = async () => {
    const current = ++sequence;
    clearExpiry();
    try {
      const [session, unlocked, available] = await Promise.all([getSession(), getUnlockedOfflineWorkspace(), availableOfflineWorkspace()]);
      if (!alive || current !== sequence) return;
      const needsOfflineAccess = Boolean((isOfflineNetwork() && session) || offlineWorkspaceSelected());
      onChange({ checking: false, locked: needsOfflineAccess && !unlocked, workspace: available });
      const grant = unlocked || available;
      if (needsOfflineAccess && grant && AppState.currentState !== 'background') {
        expiry = setTimeout(() => { void refresh(); }, Math.max(1, grant.expiresAt - Date.now()));
      }
    } catch {
      if (alive && current === sequence) onChange({ checking: false, locked: isOfflineNetwork() || offlineWorkspaceSelected(), workspace: null });
    }
  };
  const workspaceChange = subscribeToOfflineWorkspace(() => { void refresh(); });
  const sessionChange = subscribeToSessionChange(() => {
    onChange(checkingOfflineAccess);
    void refresh();
  });
  const appState = AppState.addEventListener('change', (next) => {
    if (next !== 'active') {
      sequence++;
      clearExpiry();
      if (offlineWorkspaceSelected() && !isOfflineUnlockInProgress()) {
        onChange(checkingOfflineAccess);
        lockOfflineWorkspace();
      }
    } else { void refresh(); }
  });
  setOfflineConnectivity(offline);
  void refresh();
  return () => { alive = false; sequence++; clearExpiry(); workspaceChange(); sessionChange(); appState.remove(); };
}
