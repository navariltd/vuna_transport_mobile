const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function fixture(existingStorage) {
  const storage = existingStorage || new Map();
  const state = { now: 1000000, enrolled: 1, result: { success: true }, calls: 0, current: true,
    device: { siteUrl: 'https://site.test', installationId: 'INSTALL', deviceIdentifier: 'PHONE' } };
  const owner = { siteUrl: 'https://site.test', user: 'driver', sid: 'DO-NOT-STORE-SID', password: 'DO-NOT-STORE-PASSWORD' };
  const grant = { version: 1, allowed: true, user: 'driver', driver: 'DRIVER', installation_id: 'INSTALL', device_identifier: 'PHONE', issued_at: 1000, expires_at: 1000 + 24 * 60 * 60 * 1000 };
  const dependencies = {
    'expo-secure-store': { getItemAsync: async (key) => storage.get(key) || null, setItemAsync: async (key, value) => storage.set(key, value), deleteItemAsync: async (key) => storage.delete(key), WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6 },
    'expo-local-authentication': { SecurityLevel: { NONE: 0, SECRET: 1 }, getEnrolledLevelAsync: async () => state.enrolled, authenticateAsync: async (options) => { state.calls++; assert.equal(options.disableDeviceFallback, false); return typeof state.result === 'function' ? state.result() : state.result; } },
    'react-native': { Platform: { OS: 'android' } },
    '../storage/onboarding': { getOnboardingRecord: async () => state.device },
  };
  const exports = {};
  class Clock extends Date { static now() { return state.now; } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/auth/offline_workspace.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports, Date: Clock, require: (name) => { assert.ok(name in dependencies, name); return dependencies[name]; } });
  return { api: exports, storage, state, owner, grant, remember: () => exports.rememberOfflineWorkspace(owner, grant, async () => state.current) };
}

test('first-time offline sign-in is impossible without prior server authorization', async () => {
  const f = fixture();
  assert.equal(await f.api.availableOfflineWorkspace(), null);
  await assert.rejects(f.api.unlockOfflineWorkspace(f.owner.siteUrl), /Connect and sign in/);
  assert.equal(f.state.calls, 0);
});
test('authorization stores no SID/password and does not unlock data automatically', async () => {
  const f = fixture();
  await f.remember();
  assert.equal(await f.api.getUnlockedOfflineWorkspace(), null);
  const saved = [...f.storage.values()].join('');
  assert.doesNotMatch(saved, /DO-NOT-STORE|password|sid/);
  const available = await f.api.availableOfflineWorkspace();
  assert.equal(available.user, 'driver');
  assert.equal(available.expiresAt - f.state.now, 24 * 60 * 60 * 1000);
});
test('phone authentication unlocks only the bound site, installation and device', async () => {
  const f = fixture();
  await f.remember();
  await assert.rejects(f.api.unlockOfflineWorkspace('https://another.test'), /renew access/);
  await f.api.unlockOfflineWorkspace(f.owner.siteUrl);
  assert.equal((await f.api.getUnlockedOfflineWorkspace()).user, 'driver');
  f.state.device.deviceIdentifier = 'ANOTHER-PHONE';
  assert.equal(await f.api.getUnlockedOfflineWorkspace(), null);
});
test('a cancelled biometric/device PIN check leaves saved work locked', async () => {
  const f = fixture();
  await f.remember();
  f.state.result = { success: false, error: 'user_cancel' };
  await assert.rejects(f.api.unlockOfflineWorkspace(f.owner.siteUrl), /remains locked/);
  assert.equal(await f.api.getUnlockedOfflineWorkspace(), null);
});
test('a device without a configured lock cannot use offline unlocking', async () => {
  const f = fixture();
  await f.remember(); f.state.enrolled = 0;
  await assert.rejects(f.api.unlockOfflineWorkspace(f.owner.siteUrl), /Set a screen-lock PIN/);
  assert.equal(f.state.calls, 0);
});
test('expiry and obvious backward clock changes fail closed without deleting authorization evidence', async () => {
  for (const clock of ['expired', 'backward']) {
    const f = fixture(); await f.remember(); await f.api.unlockOfflineWorkspace(f.owner.siteUrl);
    f.state.now = clock === 'expired' ? f.state.now + 24 * 60 * 60 * 1000 : f.state.now - 60001;
    assert.equal(await f.api.getUnlockedOfflineWorkspace(), null);
    assert.equal(await f.api.availableOfflineWorkspace(), null);
    assert.ok(f.storage.size > 0);
  }
});
test('background locking keeps the authorization but requires another phone authentication', async () => {
  const f = fixture(); await f.remember(); await f.api.unlockOfflineWorkspace(f.owner.siteUrl);
  f.api.lockOfflineWorkspace();
  assert.equal(await f.api.getUnlockedOfflineWorkspace(), null);
  assert.ok(await f.api.availableOfflineWorkspace());
  await f.api.unlockOfflineWorkspace(f.owner.siteUrl);
  assert.equal(f.state.calls, 2);
});
test('restarting the app cannot restore an unlocked flag from storage', async () => {
  const f = fixture(); await f.remember(); await f.api.unlockOfflineWorkspace(f.owner.siteUrl);
  const restarted = fixture(f.storage);
  assert.ok(await restarted.api.availableOfflineWorkspace());
  assert.equal(await restarted.api.getUnlockedOfflineWorkspace(), null);
});
test('a successful phone prompt cannot resurrect access after revocation', async () => {
  const f = fixture(); await f.remember();
  let release;
  f.state.result = () => new Promise((resolve) => { release = resolve; });
  const unlocking = f.api.unlockOfflineWorkspace(f.owner.siteUrl);
  while (!release) await new Promise(setImmediate);
  await f.api.revokeOfflineWorkspace();
  release({ success: true });
  await assert.rejects(unlocking, /Access changed/);
  assert.equal(await f.api.availableOfflineWorkspace(), null);
});
test('disabled policy, other principals and late login replies cannot grant offline access', async () => {
  const f = fixture();
  f.state.current = false; await f.remember(); assert.equal(await f.api.availableOfflineWorkspace(), null);
  f.state.current = true; f.grant.user = 'other'; await f.remember(); assert.equal(await f.api.availableOfflineWorkspace(), null);
  f.grant.user = 'driver'; await f.remember(); assert.ok(await f.api.availableOfflineWorkspace());
  f.grant.allowed = false; await f.remember(); assert.equal(await f.api.availableOfflineWorkspace(), null);
});
test('switching online users revokes the old workspace while same-user reauthentication preserves its window', async () => {
  const f = fixture(); await f.remember();
  await f.api.beginOnlineWorkspace(f.owner);
  assert.ok(await f.api.availableOfflineWorkspace());
  await f.api.beginOnlineWorkspace({ siteUrl: f.owner.siteUrl, user: 'other' });
  assert.equal(await f.api.availableOfflineWorkspace(), null);
});
