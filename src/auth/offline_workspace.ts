import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { getOnboardingRecord } from '../storage/onboarding';

const KEY = 'vuna_transport_offline_workspace_v1';
const MAX_WINDOW = 168 * 60 * 60 * 1000;
type Owner = { siteUrl: string; user: string; serverUser?: string };
export type OfflineWorkspace = {
  version: 1; siteUrl: string; user: string; principal: string; installationId: string;
  deviceIdentifier: string | null; expiresAt: number; lastSeenAt: number;
};
let unlocked: OfflineWorkspace | null = null;
let selected = false;
let networkOffline = false;
let generation = 0;
let authenticating = false;
let mutations: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };
function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const next = mutations.then(operation, operation);
  mutations = next.catch(() => undefined);
  return next;
}
export function subscribeToOfflineWorkspace(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function setOfflineConnectivity(offline: boolean) { if (offline !== networkOffline) { networkOffline = offline; emit(); } }
export function isOfflineNetwork() { return networkOffline; }
export function offlineWorkspaceSelected() { return selected; }
export function isOfflineUnlockInProgress() { return authenticating; }

async function read(): Promise<OfflineWorkspace | null> {
  const raw = await SecureStore.getItemAsync(KEY);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as OfflineWorkspace;
    if (value.version !== 1 || !['siteUrl', 'user', 'principal', 'installationId'].every((key) => typeof value[key as keyof OfflineWorkspace] === 'string' && Boolean(value[key as keyof OfflineWorkspace]))
      || !Number.isFinite(value.expiresAt) || !Number.isFinite(value.lastSeenAt)) return null;
    return value;
  } catch { return null; }
}
async function valid(value: OfflineWorkspace | null) {
  if (!value || Platform.OS === 'web') return false;
  const now = Date.now();
  if (now >= value.expiresAt || now + 60000 < value.lastSeenAt) return false;
  const device = await getOnboardingRecord();
  return Boolean(device && !('requiresSiteSetup' in device && device.requiresSiteSetup) && device.siteUrl === value.siteUrl
    && device.installationId === value.installationId && device.deviceIdentifier === value.deviceIdentifier);
}
export async function availableOfflineWorkspace() {
  const value = await read();
  return await valid(value) ? value : null;
}
export async function getUnlockedOfflineWorkspace() {
  const value = unlocked;
  if (!value || !await valid(value) || value !== unlocked) {
    if (value && value === unlocked) lockOfflineWorkspace();
    return null;
  }
  value.lastSeenAt = Math.max(value.lastSeenAt, Date.now());
  return value;
}
export function lockOfflineWorkspace() {
  const previous = unlocked;
  unlocked = null;
  generation += 1;
  emit();
  if (previous) void serialize(async () => {
    const stored = await read();
    if (stored && stored.siteUrl === previous.siteUrl && stored.user === previous.user && stored.expiresAt === previous.expiresAt) {
      await SecureStore.setItemAsync(KEY, JSON.stringify({ ...stored, lastSeenAt: Math.max(stored.lastSeenAt, previous.lastSeenAt, Date.now()) }));
    }
  }).catch(() => undefined);
}
export async function revokeOfflineWorkspace() {
  selected = false;
  lockOfflineWorkspace();
  await serialize(() => SecureStore.deleteItemAsync(KEY));
}

export async function beginOnlineWorkspace(owner: Owner) {
  selected = false;
  lockOfflineWorkspace();
  await serialize(async () => {
    const value = await read();
    if (value && (value.siteUrl !== owner.siteUrl || value.user !== owner.user || value.principal !== (owner.serverUser || owner.user))) await SecureStore.deleteItemAsync(KEY);
  });
}

/** Called only for an authenticated, device-authorized server response. Never stores a SID/password. */
export async function rememberOfflineWorkspace(owner: Owner, rawGrant: unknown, stillCurrent: () => Promise<boolean>) {
  if (!rawGrant || typeof rawGrant !== 'object' || Platform.OS === 'web') return;
  const grant = rawGrant as Record<string, unknown>;
  const issued = grant.issued_at;
  const expires = grant.expires_at;
  if (grant.version !== 1 || typeof grant.allowed !== 'boolean') return;
  await serialize(async () => {
    if (!await stillCurrent()) return;
    const device = await getOnboardingRecord();
    if (!device || ('requiresSiteSetup' in device && device.requiresSiteSetup) || device.siteUrl !== owner.siteUrl || grant.user !== (owner.serverUser || owner.user)
      || grant.installation_id !== device.installationId || (grant.device_identifier ?? null) !== device.deviceIdentifier) return;
    if (!grant.allowed) {
      selected = false; unlocked = null; generation += 1;
      await SecureStore.deleteItemAsync(KEY); emit(); return;
    }
    if (typeof issued !== 'number' || typeof expires !== 'number' || !Number.isFinite(issued) || !Number.isFinite(expires)
      || expires <= issued || expires - issued > MAX_WINDOW) return;
    const now = Date.now();
    const value: OfflineWorkspace = {
      version: 1, siteUrl: owner.siteUrl, user: owner.user, principal: String(grant.user),
      installationId: device.installationId, deviceIdentifier: device.deviceIdentifier,
      expiresAt: now + (expires - issued), lastSeenAt: now,
    };
    await SecureStore.setItemAsync(KEY, JSON.stringify(value), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    if (unlocked && unlocked.siteUrl === value.siteUrl && unlocked.user === value.user) unlocked = value;
    emit();
  });
}

export async function unlockOfflineWorkspace(siteUrl: string) {
  const attempt = generation;
  const value = await availableOfflineWorkspace();
  if (!value || value.siteUrl !== siteUrl) throw new Error('Connect and sign in to renew access to saved work.');
  if (await LocalAuthentication.getEnrolledLevelAsync() === LocalAuthentication.SecurityLevel.NONE) throw new Error('Set a screen-lock PIN or biometrics on this phone before using saved work.');
  if (authenticating) throw new Error('An unlock check is already in progress.');
  authenticating = true;
  let result: LocalAuthentication.LocalAuthenticationResult;
  try { result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Unlock saved driver work', disableDeviceFallback: false, biometricsSecurityLevel: 'strong', fallbackLabel: 'Use device passcode' }); }
  finally { authenticating = false; }
  if (!result.success) throw new Error('Saved work remains locked. Unlock with your phone’s biometrics or device PIN to continue.');
  return serialize(async () => {
    const current = await availableOfflineWorkspace();
    if (attempt !== generation || !current || current.siteUrl !== value.siteUrl || current.user !== value.user || current.expiresAt !== value.expiresAt) throw new Error('Access changed while unlocking. Please try again.');
    const authorized = { ...current, lastSeenAt: Math.max(current.lastSeenAt, Date.now()) };
    await SecureStore.setItemAsync(KEY, JSON.stringify(authorized), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    unlocked = authorized;
    selected = true;
    emit();
    return unlocked;
  });
}
