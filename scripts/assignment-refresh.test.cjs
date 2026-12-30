const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

function load(file, dependencies, globals = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, URL, ...globals, require: name => {
    assert.ok(name in dependencies, name);
    return dependencies[name];
  } });
  return exports;
}
const flush = () => new Promise(setImmediate);

test('stop pull-refresh forwards the refresh flag and retains pending pickup indicators', async () => {
  const calls = [];
  const repository = load('src/features/trips/task_repository.ts', {
    '../../offline/trip_repository': { loadTripDetails: async (...args) => {
      calls.push(args);
      return { source: 'server', data: { trip: { stops: [{ name: 'STOP', tasks: [{ name: 'TASK', task_type: 'Return Pickup' }] }] } } };
    } },
    '../../offline/transport_proof_repository': { pendingTransportProof: async () => ({ status: 'Awaiting Sync' }) },
  });
  const result = await repository.loadStopWork('TRIP', 'STOP', true);
  assert.deepEqual(calls, [['TRIP', true]]);
  assert.equal(result.pending.TASK, 'Awaiting Sync');
  assert.equal(result.source, 'server');
});

function watcherFixture() {
  let changed, unsubscribed = false;
  const timers = new Set();
  const { watchTripWork } = load('src/offline/trip_work_refresh.ts', {
    './assignment_events': { subscribeToAssignments: callback => { changed = callback; return () => { unsubscribed = true; }; } },
  }, { setInterval: fn => { timers.add(fn); return fn; }, clearInterval: fn => timers.delete(fn) });
  return { watchTripWork, timers, changed: () => changed(), unsubscribed: () => unsubscribed };
}

test('focus, assignment events, and missed-event polling fetch fresh work; blur cleans up', async () => {
  const f = watcherFixture(), calls = [];
  const watcher = f.watchTripWork(async (refresh = false) => { calls.push(refresh); return refresh ? 'server' : 'cache'; }, true, 'TRIP');
  await flush();
  assert.deepEqual(calls, [false, true]);
  f.changed();
  await flush();
  assert.equal(calls.length, 3);
  [...f.timers][0]();
  await flush();
  assert.equal(calls.length, 4);
  watcher.stop();
  f.changed();
  await flush();
  assert.equal(calls.length, 4);
  assert.equal(f.timers.size, 0);
  assert.equal(f.unsubscribed(), true);
});

test('assignment during a download is coalesced into one follow-up instead of overlapping requests', async () => {
  const f = watcherFixture();
  let resolve, requests = 0;
  const watcher = f.watchTripWork(async refresh => {
    if (!refresh) return 'cache';
    requests += 1;
    if (requests === 1) await new Promise(done => { resolve = done; });
    return 'server';
  }, true);
  await flush();
  f.changed(); f.changed(); f.changed();
  assert.equal(requests, 1);
  resolve();
  await flush();
  assert.equal(requests, 2);
  watcher.stop();
});

test('offline screens stay on cache and reconnect immediately checks assignments', async () => {
  const f = watcherFixture(), calls = [];
  const loader = async (refresh = false) => { calls.push(refresh); return 'cache'; };
  const offline = f.watchTripWork(loader, false);
  await flush();
  assert.deepEqual(calls, [false]);
  assert.equal(f.timers.size, 0);
  offline.stop();
  const online = f.watchTripWork(loader, true);
  await flush();
  assert.deepEqual(calls, [false, false, true]);
  online.stop();
});

test('leaving a screen before its initial cache read completes cancels the server follow-up', async () => {
  const f = watcherFixture();
  let resolve, refreshes = 0;
  const watcher = f.watchTripWork(refresh => {
    if (refresh) { refreshes += 1; return Promise.resolve('server'); }
    return new Promise(done => { resolve = done; });
  }, true);
  watcher.stop();
  resolve('cache');
  await flush();
  assert.equal(refreshes, 0);
});

test('a first server read does not cause a duplicate immediate refresh', async () => {
  const f = watcherFixture();
  let calls = 0;
  const watcher = f.watchTripWork(async () => { calls += 1; return 'server'; }, true);
  await flush();
  assert.equal(calls, 1);
  watcher.stop();
});

function eventFixture() {
  const state = { session: { siteUrl: 'https://tenant.example.com', sid: 'session', user: 'driver' }, sockets: [], sessionListener: null };
  const events = load('src/offline/assignment_events.ts', {
    'socket.io-client': { io: (url, options) => {
      const socket = { url, options, handlers: {}, disconnected: false, on(name, fn) { this.handlers[name] = fn; }, connect() {}, disconnect() { this.disconnected = true; } };
      state.sockets.push(socket);
      return socket;
    } },
    '../auth/session': {
      getSession: async () => state.session,
      subscribeToSessionChange: fn => { state.sessionListener = fn; return () => { state.sessionListener = null; }; },
      callMobileMethod: async () => ({ site_name: 'tenant.example.com' }),
    },
    '../storage/onboarding': { getOnboardingRecord: async () => ({ siteUrl: 'https://tenant.example.com', installationId: 'DEVICE' }) },
  });
  return { state, ...events };
}

test('realtime authenticates using headers, filters other trips, and disconnects on logout', async () => {
  const f = eventFixture();
  let refreshes = 0;
  const stop = f.subscribeToAssignments(() => { refreshes += 1; }, 'TRIP');
  await flush();
  const socket = f.state.sockets[0];
  assert.equal(socket.url, 'https://tenant.example.com/tenant.example.com');
  assert.equal(socket.options.extraHeaders.Cookie, 'sid=session');
  assert.ok(!socket.url.includes('session'));
  socket.handlers.transport_assignment_changed({ trip_name: 'OTHER' });
  socket.handlers.transport_assignment_changed(null);
  assert.equal(refreshes, 0);
  socket.handlers.transport_assignment_changed({ trip_name: 'TRIP' });
  socket.handlers.connect();
  assert.equal(refreshes, 2);
  f.state.session = null;
  f.state.sessionListener(null);
  socket.handlers.transport_assignment_changed({ trip_name: 'TRIP' });
  assert.equal(socket.disconnected, true);
  assert.equal(refreshes, 2);
  stop();
  assert.equal(f.state.sessionListener, null);
});

test('production stays on the HTTPS proxy; local bench uses the advertised development port', () => {
  const f = eventFixture();
  assert.equal(f.assignmentConnection('https://customer.example', { site_name: 'site', port: 9000 }, 'SID').url, 'https://customer.example/site');
  assert.equal(f.assignmentConnection('http://site.localhost:8000', { site_name: 'site.localhost', port: 9000 }, 'SID').url, 'http://site.localhost:9000/site.localhost');
});
