const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, dependencies) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, setTimeout, clearTimeout, require: (name) => { assert.ok(name in dependencies, name); return dependencies[name]; } });
  return exports;
}
function queue(t) {
  const native = new DatabaseSync(':memory:');
  t.after(() => native.close());
  native.exec(`CREATE TABLE offline_outbox(
    operation_id TEXT PRIMARY KEY, scope TEXT, operation_type TEXT, entity_key TEXT,
    payload TEXT, status TEXT, attempt_count INTEGER, last_error TEXT, created_at TEXT, updated_at TEXT
  )`);
  const state = { scope: 'site|driver', next: 0 };
  const db = { runAsync: async (sql, ...args) => native.prepare(sql).run(...args), getFirstAsync: async (sql, ...args) => native.prepare(sql).get(...args), getAllAsync: async (sql, ...args) => native.prepare(sql).all(...args) };
  const outbox = load('src/offline/outbox.ts', {
    'expo-crypto': { randomUUID: () => `00000000-0000-0000-0000-${String(++state.next).padStart(12, '0')}` },
    './cache': { getOfflineScope: async () => state.scope }, './database': { getOfflineDatabase: async () => db },
  });
  return { native, db, state, outbox };
}

test('acknowledgement and errors update the captured owner even after offline access locks', async (t) => {
  const f = queue(t);
  const id = await f.outbox.enqueueOfflineOperation('start_trip', 'TRIP', { tripName: 'TRIP', occurredAt: 'original-time' });
  await f.outbox.updateOfflineOperation(id, { status: 'Syncing', incrementAttempts: true });
  f.state.scope = null;
  await f.outbox.updateOfflineOperation(id, { status: 'Completed', lastError: null }, 'site|driver');
  const row = f.native.prepare('SELECT * FROM offline_outbox').get();
  assert.equal(row.status, 'Completed');
  assert.equal(row.attempt_count, 1);
  assert.equal(JSON.parse(row.payload).occurredAt, 'original-time');
  assert.equal(await f.outbox.getOfflineOperation(id), null);
});

test('same-trip dependencies include needs-attention actions, but exclude other trips and owners', async (t) => {
  const f = queue(t);
  const first = await f.outbox.enqueueOfflineOperation('start_trip', 'TRIP', { tripName: 'TRIP' });
  await f.outbox.updateOfflineOperation(first, { status: 'Needs Attention' });
  const next = await f.outbox.enqueueOfflineOperation('submit_pod', 'STOP', { tripName: 'TRIP' });
  const other = await f.outbox.enqueueOfflineOperation('start_trip', 'OTHER', { tripName: 'OTHER' });
  assert.equal((await f.outbox.getEarlierTripOperation(await f.outbox.getOfflineOperation(next))).operationId, first);
  assert.equal(await f.outbox.getEarlierTripOperation(await f.outbox.getOfflineOperation(other)), null);
  f.state.scope = 'other-site|other-driver';
  assert.equal((await f.outbox.getTripOfflineOperations('TRIP')).length, 0);
  assert.equal(await f.outbox.getOfflineOperation(first), null);
});

test('paging past 100 blocked rows still reaches an unrelated trip', async (t) => {
  const f = queue(t);
  const blocked = [];
  for (let i = 0; i < 100; i += 1) blocked.push(await f.outbox.enqueueOfflineOperation('submit_pod', `STOP-${i}`, { tripName: 'BLOCKED' }));
  const next = await f.outbox.enqueueOfflineOperation('start_trip', 'OTHER', { tripName: 'OTHER' });
  const page = await f.outbox.getPendingOfflineOperations(100, blocked);
  assert.equal(page.length, 1);
  assert.equal(page[0].operationId, next);
});

const projection = load('src/offline/trip_state.ts', {});
const trip = { name: 'TRIP', status: 'Scheduled', stop_count: 1, completed_stop_count: 0, actions: { can_start: true, can_report_incident: false }, stops: [
  { name: 'STOP', delivery_note: 'DN', visited: 0, tasks: [{ name: 'CUSTOMER', task_type: 'Customer Delivery', status: 'Ready' }, { name: 'PICKUP', task_type: 'Return Pickup', status: 'Ready' }] },
] };
const operation = (operationType, payload, status = 'Pending') => ({ operationId: operationType, operationType, payload: { tripName: 'TRIP', ...payload }, status });

test('offline start unlocks downloaded work without claiming server acceptance or mutating the snapshot', () => {
  const result = projection.projectTripOperations(trip, [operation('start_trip', { occurredAt: 'original-time' })]);
  assert.equal(result.status, 'In Transit');
  assert.equal(result.actual_start, 'original-time');
  assert.equal(result.offline_status, 'Awaiting Sync');
  assert.equal(result.stops[0].tasks[1].can_record_proof, true);
  assert.equal(trip.actual_start, undefined);
  assert.equal(trip.stops[0].tasks[1].can_record_proof, undefined);
});

test('mixed stop cannot complete until both its customer POD and pickup are captured', () => {
  const events = [operation('start_trip', { occurredAt: 'original-time' }), operation('submit_pod', { stopName: 'STOP' })];
  let result = projection.projectTripOperations(trip, events);
  assert.equal(result.stops[0].visited, 0);
  assert.equal(projection.canCompleteOfflineTrip(result), false);
  result = projection.projectTripOperations(trip, [...events, operation('submit_transport_pod', { stopName: 'STOP', taskName: 'PICKUP' })]);
  assert.equal(result.stops[0].visited, 1);
  assert.equal(projection.canCompleteOfflineTrip(result), true);
  assert.equal(projection.canCompleteOfflineTrip(projection.projectTripOperations(trip, [...events, operation('submit_transport_pod', { stopName: 'STOP', taskName: 'PICKUP' }, 'Needs Attention')])), false);
});

test('offline start does not bypass an explicit task dependency', () => {
  const source = structuredClone(trip);
  source.stops[0].tasks[1].blocked_reason = 'Awaiting goods';
  const result = projection.projectTripOperations(source, [operation('start_trip', { occurredAt: 'time' })]);
  assert.equal(result.stops[0].tasks[1].can_record_proof, false);
});

test('new pickup assignments remain visible alongside pending and attention-required customer proofs', () => {
  for (const status of ['Pending', 'Needs Attention']) {
    const result = projection.projectTripOperations(trip, [operation('submit_pod', { stopName: 'STOP' }, status)]);
    assert.equal(result.stops[0].tasks[1].name, 'PICKUP');
    assert.equal(result.stops[0].tasks[1].status, 'Ready');
    assert.equal(result.stops[0].can_complete_delivery, false);
    assert.equal(result.stops[0].proof_of_delivery.status, status === 'Pending' ? 'Awaiting Sync' : 'Needs Attention');
    assert.equal(result.stops[0].visited, 0);
  }
});

function engine(t) {
  const f = queue(t);
  const calls = [];
  const posted = new Map();
  let networkFails = false;
  const post = async (kind, requestId) => {
    calls.push({ kind, requestId });
    const result = posted.get(requestId) || { name: `SERVER-${posted.size + 1}`, created: true };
    posted.set(requestId, result);
    if (networkFails) throw Object.assign(new Error('Response lost'), { network: true });
    return result;
  };
  const sync = load('src/offline/sync.tsx', {
    './evidence': { removeEvidencePhotos: () => {} },
    './evidence_upload': {},
    react: {}, './connectivity': {}, './files': {},
    '../auth/offline_workspace': {},
    '../auth/session': { getSession: async () => ({ user: 'driver' }), isConnectivityFailure: (error) => Boolean(error.network), MobileAccessError: class extends Error {} },
    '../features/trips/api': {
      startDeliveryTrip: async (_trip, id) => post('start', id), completeDeliveryTrip: async (_trip, id) => post('complete', id),
      reportTripIncident: async (_trip, payload) => post('incident', payload.request_id),
      getTripDetails: async () => { throw Error('Follow-up download failed'); },
    },
    '../features/requests/api': { createMaterialRequest: async (_trip, payload) => post('material', payload.request_id) },
    './acknowledgement': { acknowledgeOperation: async (op, response) => f.outbox.updateOfflineOperation(op.operationId, { status: 'Completed', payload: { ...op.payload, server_result: response } }, op.scope) },
    './sync_activity': { beginSyncActivity: () => () => {} },
    './database': { getOfflineDatabase: async () => f.db }, './outbox': f.outbox,
    './cache': { getOfflineScope: async () => f.state.scope }, './trip_repository': { cacheSynchronizedTrip: async () => {} },
  });
  return { ...f, sync, calls, posted, failResponse: () => { networkFails = true; }, restore: () => { networkFails = false; } };
}

test('lost response retries use the same request ID and follow-up download failure never reopens acceptance', async (t) => {
  const f = engine(t);
  const id = await f.outbox.enqueueOfflineOperation('create_material_request', 'REQUEST', { tripName: 'TRIP', payload: { items: [{ item_code: 'FUEL', qty: 10 }] } });
  f.failResponse();
  await assert.rejects(f.sync.synchronizeOfflineOperation(id), /Response lost/);
  assert.equal((await f.outbox.getOfflineOperation(id)).status, 'Failed');
  f.restore();
  await f.sync.synchronizeOfflineOperation(id);
  assert.equal(f.posted.size, 1);
  assert.equal(f.calls[0].requestId, f.calls[1].requestId);
  assert.equal((await f.outbox.getOfflineOperation(id)).status, 'Completed');
});

test('direct completion replays earlier trip actions in capture order', async (t) => {
  const f = engine(t);
  await f.outbox.enqueueOfflineOperation('start_trip', 'TRIP', { tripName: 'TRIP', occurredAt: 'original-start' });
  await f.outbox.enqueueOfflineOperation('report_incident', 'INCIDENT', { tripName: 'TRIP', payload: { incident_datetime: 'original-time' } });
  const id = await f.outbox.enqueueOfflineOperation('complete_trip', 'TRIP', { tripName: 'TRIP', occurredAt: 'original-end' });
  await f.sync.synchronizeOfflineOperation(id);
  assert.deepEqual(f.calls.map((call) => call.kind), ['start', 'incident', 'complete']);
});

test('a rejected earlier action blocks later trip actions without discarding them', async (t) => {
  const f = engine(t);
  const first = await f.outbox.enqueueOfflineOperation('start_trip', 'TRIP', { tripName: 'TRIP' });
  await f.outbox.updateOfflineOperation(first, { status: 'Needs Attention', lastError: 'Vehicle changed' });
  const next = await f.outbox.enqueueOfflineOperation('complete_trip', 'TRIP', { tripName: 'TRIP' });
  await assert.rejects(f.sync.synchronizeOfflineOperation(next), /earlier action/);
  assert.equal((await f.outbox.getOfflineOperation(next)).status, 'Pending');
  assert.equal(f.calls.length, 0);
});
