const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const flush = () => new Promise(setImmediate);

function fixture() {
  const state = { now: 1000, session: {}, offline: false, selected: false, unlocked: null, available: null, authenticating: false, reads: 0, updates: [], timers: new Map() };
  const workspaceListeners = new Set(), sessionListeners = new Set();
  const emit = () => { for (const callback of workspaceListeners) callback(); };
  const subscribe = listeners => callback => { listeners.add(callback); return () => listeners.delete(callback); };
  const app = { currentState: 'active', addEventListener: (_event, callback) => { state.app = callback; return { remove: () => { state.app = null; } }; } };
  let nextTimer = 0;
  const exports = {};
  const dependencies = {
    'react-native': { AppState: app },
    './session': {
      getSession: async () => { state.reads++; if (state.readHook) await state.readHook(); return state.session; },
      subscribeToSessionChange: subscribe(sessionListeners),
    },
    './offline_workspace': {
      availableOfflineWorkspace: async () => state.available && state.now < state.available.expiresAt ? state.available : null,
      getUnlockedOfflineWorkspace: async () => {
        if (state.unlocked && state.now >= state.unlocked.expiresAt) { state.unlocked = null; emit(); }
        return state.unlocked;
      },
      isOfflineNetwork: () => state.offline,
      offlineWorkspaceSelected: () => state.selected,
      isOfflineUnlockInProgress: () => state.authenticating,
      lockOfflineWorkspace: () => { state.unlocked = null; emit(); },
      setOfflineConnectivity: offline => { if (state.offline !== offline) { state.offline = offline; emit(); } },
      subscribeToOfflineWorkspace: subscribe(workspaceListeners),
    },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname, '../src/auth/offline_access_watch.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports,
    Date: { now: () => state.now },
    setTimeout: (callback, delay) => { const id = ++nextTimer; state.timers.set(id, { callback, delay }); return id; },
    clearTimeout: id => state.timers.delete(id),
    require: name => { assert.ok(name in dependencies, name); return dependencies[name]; },
  });
  return {
    state, emit, sessionChange: () => { for (const callback of sessionListeners) callback(); },
    appState: next => { app.currentState = next; state.app(next); },
    watch: offline => exports.watchOfflineAccess(offline, update => state.updates.push(update)),
    subscriptions: () => workspaceListeners.size + sessionListeners.size,
  };
}

test('online use has no polling or repeated storage reads while idle', async () => {
  const f = fixture(), stop = f.watch(false);
  await flush();
  assert.equal(f.state.reads, 1);
  assert.equal(f.state.updates.at(-1).locked, false);
  assert.equal(f.state.updates.at(-1).checking, false);
  assert.equal(f.state.timers.size, 0);
  f.state.now += 60000; await flush();
  assert.equal(f.state.reads, 1);
  stop();
  assert.equal(f.subscriptions(), 0);
  assert.equal(f.state.app, null);
});

test('unlocked offline access schedules one expiry check and locks at expiry', async () => {
  const f = fixture();
  f.state.available = f.state.unlocked = { expiresAt: 11000 };
  f.state.selected = true;
  const stop = f.watch(true); await flush();
  assert.equal(f.state.updates.at(-1).locked, false);
  assert.equal(f.state.timers.size, 1);
  const timer = [...f.state.timers.values()][0];
  assert.equal(timer.delay, 10000);
  f.state.now = 11000; timer.callback(); await flush();
  assert.equal(f.state.updates.at(-1).locked, true);
  assert.equal(f.state.updates.at(-1).workspace, null);
  assert.equal(f.state.timers.size, 0);
  stop();
});

test('grant renewal replaces the expiry timer and logout rechecks immediately', async () => {
  const f = fixture();
  f.state.available = f.state.unlocked = { expiresAt: 11000 }; f.state.selected = true;
  const stop = f.watch(true); await flush();
  const old = [...f.state.timers.keys()][0];
  f.state.available = f.state.unlocked = { expiresAt: 21000 }; f.emit(); await flush();
  assert.equal(f.state.timers.has(old), false);
  assert.equal(f.state.timers.size, 1);
  assert.equal([...f.state.timers.values()][0].delay, 20000);
  f.state.session = null; f.state.selected = false; f.state.unlocked = null; f.sessionChange();
  assert.equal(f.state.updates.at(-1).checking, true);
  await flush();
  assert.equal(f.state.updates.at(-1).locked, false, 'the ordinary sign-in screen remains accessible');
  assert.equal(f.state.timers.size, 0);
  stop();
});

test('backgrounding locks saved work but does not interrupt a phone authentication prompt', async () => {
  for (const authenticating of [false, true]) {
    const f = fixture();
    f.state.available = f.state.unlocked = { expiresAt: 11000 }; f.state.selected = true;
    const stop = f.watch(true); await flush();
    f.state.authenticating = authenticating;
    f.appState('background'); await flush();
    assert.equal(Boolean(f.state.unlocked), authenticating);
    assert.equal(f.state.timers.size, 0);
    f.appState('active'); await flush();
    assert.equal(f.state.updates.at(-1).locked, !authenticating);
    stop();
  }
});

test('offline policy denial still blocks cached work, while reconnection restores online access', async () => {
  const f = fixture();
  const offline = f.watch(true); await flush();
  assert.equal(f.state.updates.at(-1).locked, true);
  assert.equal(f.state.updates.at(-1).workspace, null);
  offline();
  const online = f.watch(false); await flush();
  assert.equal(f.state.updates.at(-1).locked, false);
  online();
});

test('late checks after teardown cannot restore access or schedule timers', async () => {
  const f = fixture(); let finish;
  f.state.readHook = () => new Promise(resolve => { finish = resolve; });
  const stop = f.watch(false); stop(); finish(); await flush();
  assert.equal(f.state.updates.length, 0);
  assert.equal(f.state.timers.size, 0);
});
