const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function fixture() {
  const state = { cached: { value: { name: 'Saved trip' }, updatedAt: 'yesterday' }, scope: 'site|driver-a', pending: 0, writes: [] };
  const exports = {};
  const deps = {
    '../auth/session': { isConnectivityFailure: (error) => error.network },
    './cache': { getOfflineScope: async () => state.scope, getCachedValue: async () => state.cached, setCachedValue: async (...args) => state.writes.push(args) },
    './outbox': { getPendingOfflineOperationCount: async () => state.pending },
  };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/offline/read_through.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports, require: (name) => deps[name] });
  return { state, read: exports.readThroughCache };
}

test('local-first reads return saved trip data without issuing a network request', async () => {
  const f = fixture();
  const result = await f.read('delivery-trip', 'TRIP', () => { throw Error('Network must not be used'); }, { preferCache: true });
  assert.equal(result.data.name, 'Saved trip');
  assert.equal(result.source, 'cache');
});
test('an explicit refresh caches the response for the original account', async () => {
  const f = fixture();
  assert.equal((await f.read('delivery-trip', 'TRIP', async () => ({ name: 'Fresh trip' }))).source, 'server');
  assert.equal(f.state.writes[0][3], 'site|driver-a');
});
test('account changes while downloading are rejected rather than cached for the new user', async () => {
  const f = fixture();
  await assert.rejects(f.read('delivery-trip', 'TRIP', async () => { f.state.scope = 'site|driver-b'; return {}; }), /account changed/);
  assert.equal(f.state.writes.length, 0);
});
test('work queued during a refresh preserves the local snapshot', async () => {
  const f = fixture();
  const result = await f.read('delivery-trip', 'TRIP', async () => { f.state.pending = 1; return { name: 'Stale server trip' }; });
  assert.equal(result.data.name, 'Saved trip');
  assert.equal(f.state.writes.length, 0);
});
test('a session or device denial never becomes an offline-cache fallback', async () => {
  const f = fixture();
  await assert.rejects(f.read('delivery-trip', 'TRIP', async () => { throw Error('Device denied'); }), /Device denied/);
});

test('trip metadata can refresh with queued work without replacing its saved snapshot', async () => {
  const f = fixture();
  f.state.pending = 1;
  const result = await f.read('delivery-trip', 'TRIP', async () => ({ name: 'New pickup assigned' }), { readWhilePending: true });
  assert.equal(result.data.name, 'New pickup assigned');
  assert.equal(result.source, 'server');
  assert.equal(f.state.writes.length, 0);
});

test('ordinary cached documents remain protected with queued work', async () => {
  const f = fixture();
  f.state.pending = 1;
  const result = await f.read('proof-of-delivery', 'POD', () => { throw Error('Must not overwrite a proof'); });
  assert.equal(result.data.name, 'Saved trip');
});

test('an offline assignment refresh falls back to the saved snapshot', async () => {
  const f = fixture();
  f.state.pending = 1;
  const result = await f.read('delivery-trip', 'TRIP', async () => { throw { network: true }; }, { readWhilePending: true });
  assert.equal(result.source, 'cache');
  assert.equal(result.data.name, 'Saved trip');
});
