const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, dependencies = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, require: (name) => {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
    return dependencies[name];
  } });
  return exports;
}

const owner = 'site|driver';
const start = '2026-12-11 08:00:00';
function fixture(t) {
  const native = new DatabaseSync(':memory:');
  t.after(() => native.close());
  const snapshots = load('src/offline/frappe_store.ts');
  native.exec(`CREATE TABLE offline_cache(scope TEXT, namespace TEXT, cache_key TEXT, payload TEXT, updated_at TEXT,
    PRIMARY KEY(scope,namespace,cache_key));
    CREATE TABLE offline_outbox(operation_id TEXT PRIMARY KEY, scope TEXT, payload TEXT, status TEXT,
    last_error TEXT, updated_at TEXT);`);
  native.exec(snapshots.FRAPPE_STORE_SCHEMA);
  const transaction = {
    runAsync: async (sql, ...args) => native.prepare(sql).run(...args),
    getFirstAsync: async (sql, ...args) => native.prepare(sql).get(...args),
    getAllAsync: async (sql, ...args) => native.prepare(sql).all(...args),
  };
  let writes = Promise.resolve();
  const database = { withExclusiveTransactionAsync: async (callback) => {
    native.exec('BEGIN IMMEDIATE');
    try { const result = await callback(transaction); native.exec('COMMIT'); return result; }
    catch (error) { native.exec('ROLLBACK'); throw error; }
  } };
  const { acknowledgeOperation } = load('src/offline/acknowledgement.ts', {
    './frappe_store': snapshots,
    './cache': {
      getOfflineScope: () => { throw Error('Acknowledgement must not consult locked/current owner'); },
      writeOfflineTransaction: (callback) => {
        const pending = writes.then(() => database.withExclusiveTransactionAsync(callback));
        writes = pending.catch(() => undefined);
        return pending;
      },
    },
  });
  const put = (namespace, key, value, scope = owner) => native.prepare(
    'INSERT OR REPLACE INTO offline_cache VALUES (?,?,?,?,?)',
  ).run(scope, namespace, key, JSON.stringify(value), 'before');
  const get = (namespace, key, scope = owner) => {
    const row = native.prepare('SELECT payload FROM offline_cache WHERE scope=? AND namespace=? AND cache_key=?').get(scope, namespace, key);
    return row && JSON.parse(row.payload);
  };
  const operation = { operationId: 'START', scope: owner, operationType: 'start_trip',
    payload: { tripName: 'TRIP', occurredAt: 'client-time' }, status: 'Syncing' };
  const enqueue = (op) => native.prepare('INSERT INTO offline_outbox VALUES (?,?,?,?,?,?)').run(
    op.operationId, op.scope, JSON.stringify(op.payload), op.status, 'old error', 'before',
  );
  enqueue(operation);
  const trip = { name: 'TRIP', status: 'Scheduled', stop_count: 2, completed_stop_count: 0,
    actions: { can_start: true, can_report_incident: false }, stops: [
      { name: 'STOP', idx: 1, delivery_note: 'DN', visited: 0, requires_trip_start: true,
        tasks: [{ name: 'PICKUP', task_type: 'Return Pickup', status: 'Ready', can_record_proof: false },
          { name: 'BLOCKED', task_type: 'Transfer Receipt', status: 'Ready', blocked_reason: 'Await pickup' }] },
      { name: 'VISITED', idx: 2, delivery_note: 'DN2', visited: 1, tasks: [] },
    ] };
  const details = { trip: { name: trip.name, status: trip.status }, stop: trip.stops[0],
    delivery_note: { name: 'DN', customer: 'CUSTOMER', items: [{ name: 'DN-ROW', item_code: 'ITEM', qty: 2 }] } };
  put('delivery-trip', 'TRIP', { trip });
  put('delivery-note', 'TRIP:STOP', details);
  put('offline-manifest', 'current', { assigned: { linked: true, trips: [trip] }, delivery_notes: [details], synced_at: 'before' });
  return { native, put, get, enqueue, operation, trip, acknowledgeOperation,
    receipt: () => native.prepare('SELECT * FROM offline_outbox WHERE operation_id=?').get(operation.operationId) };
}

test('partial start atomically folds all cached copies and snapshots without projecting queued proof', async (t) => {
  const f = fixture(t);
  f.enqueue({ ...f.operation, operationId: 'POD', status: 'Pending', payload: { tripName: 'TRIP', stopName: 'STOP' } });
  const response = { trip: { name: 'TRIP', status: 'In Transit', actual_start: start } };
  await f.acknowledgeOperation(f.operation, response);
  const trip = f.get('delivery-trip', 'TRIP').trip;
  assert.equal(trip.actual_start, start);
  assert.equal(trip.stops.length, 2);
  assert.equal(trip.stops[0].can_complete_delivery, true);
  assert.equal(trip.stops[0].tasks[0].can_record_proof, true);
  assert.equal(trip.stops[0].tasks[1].can_record_proof, false);
  assert.equal(trip.stops[1].can_complete_delivery, false);
  assert.equal(trip.stops[0].visited, 0);
  assert.equal(trip.offline_status, undefined);
  assert.deepEqual(f.get('offline-manifest', 'current').assigned.trips[0], trip);
  assert.deepEqual(f.get('offline-manifest', 'current').delivery_notes[0], f.get('delivery-note', 'TRIP:STOP'));
  assert.equal(f.get('delivery-note', 'TRIP:STOP').trip.actual_start, start);
  assert.equal(f.get('delivery-note', 'TRIP:STOP').stop.requires_trip_start, false);
  assert.deepEqual(f.get('trip-revision', 'TRIP'), { revision: 1, needs_refresh: true });
  assert.equal(f.receipt().status, 'Completed');
  assert.equal(f.receipt().last_error, null);
  assert.deepEqual(JSON.parse(f.receipt().payload).server_result, response);
  const source = JSON.parse(f.native.prepare("SELECT document_json FROM frappe_documents WHERE scope=? AND doctype='Delivery Trip' AND name='TRIP'").get(owner).document_json);
  assert.equal(source.vuna_actual_start, start);
  assert.equal(f.native.prepare("SELECT status FROM offline_outbox WHERE operation_id='POD'").get().status, 'Pending');
});

test('receipt write failure rolls back cache, revision and Frappe snapshots', async (t) => {
  const f = fixture(t);
  const before = f.native.prepare('SELECT * FROM offline_cache ORDER BY namespace,cache_key').all();
  f.native.exec("CREATE TRIGGER reject_receipt BEFORE UPDATE ON offline_outbox BEGIN SELECT RAISE(ABORT,'receipt failure'); END");
  await assert.rejects(f.acknowledgeOperation(f.operation, { trip: { name: 'TRIP', actual_start: start } }), /receipt failure/);
  assert.deepEqual(f.native.prepare('SELECT * FROM offline_cache ORDER BY namespace,cache_key').all(), before);
  assert.equal(f.receipt().status, 'Syncing');
  assert.equal(f.native.prepare('SELECT COUNT(*) AS n FROM frappe_documents').get().n, 0);
});

test('snapshot failure rolls back cache and leaves the receipt retryable', async (t) => {
  const f = fixture(t);
  f.native.exec("CREATE TRIGGER reject_snapshot BEFORE INSERT ON frappe_documents BEGIN SELECT RAISE(ABORT,'snapshot failure'); END");
  await assert.rejects(f.acknowledgeOperation(f.operation, { trip: { name: 'TRIP', actual_start: start } }), /snapshot failure/);
  assert.equal(f.get('delivery-trip', 'TRIP').trip.status, 'Scheduled');
  assert.equal(f.get('trip-revision', 'TRIP'), undefined);
  assert.equal(f.receipt().status, 'Syncing');
});

test('locked owner acknowledgement never reads active scope or touches another owner', async (t) => {
  const f = fixture(t);
  f.put('delivery-trip', 'TRIP', { trip: { ...f.trip, vehicle: 'OTHER' } }, 'other|driver');
  await f.acknowledgeOperation(f.operation, { trip: { name: 'TRIP', actual_start: start } });
  assert.equal(f.get('delivery-trip', 'TRIP').trip.actual_start, start);
  assert.equal(f.get('delivery-trip', 'TRIP', 'other|driver').trip.actual_start, undefined);
  assert.equal(f.get('delivery-trip', 'TRIP', 'other|driver').trip.vehicle, 'OTHER');
});

test('clearing completed receipts cannot erase acknowledged start or completion', async (t) => {
  const f = fixture(t);
  await f.acknowledgeOperation(f.operation, { trip: { name: 'TRIP', actual_start: start } });
  f.native.exec("DELETE FROM offline_outbox WHERE status='Completed'");
  const complete = { ...f.operation, operationId: 'COMPLETE', operationType: 'complete_trip' };
  f.enqueue(complete);
  await f.acknowledgeOperation(complete, { trip: { name: 'TRIP', status: 'Completed', actual_completion: 'server-end' } });
  f.native.exec("DELETE FROM offline_outbox WHERE status='Completed'");
  const trip = f.get('delivery-trip', 'TRIP').trip;
  assert.equal(trip.actual_start, start);
  assert.equal(trip.actual_completion, 'server-end');
  assert.equal(trip.stops.length, 2);
  assert.equal(trip.stops[0].tasks[0].can_record_proof, false);
  assert.equal(trip.actions.can_complete, false);
  assert.deepEqual(f.get('trip-revision', 'TRIP'), { revision: 2, needs_refresh: true });
});

test('full authoritative trip replaces stops; explicit patch supports proof-submitted facts', async (t) => {
  const f = fixture(t);
  const full = { ...f.trip, actual_start: start, status: 'In Transit', stops: [
    { ...f.trip.stops[0], tasks: [{ name: 'PICKUP', task_type: 'Return Pickup', status: 'Proof Submitted' }] },
  ] };
  await f.acknowledgeOperation(f.operation, { name: 'PROOF' }, full);
  const trip = f.get('delivery-trip', 'TRIP').trip;
  assert.equal(trip.stops.length, 1);
  assert.equal(trip.stops[0].tasks[0].status, 'Proof Submitted');
  assert.equal(trip.stops[0].tasks[0].can_record_proof, false);
  assert.equal(trip.stops[0].visited, 0);
});

test('Completed presentation status does not fabricate explicit completion or disable server can_complete', async (t) => {
  const f = fixture(t);
  await f.acknowledgeOperation(f.operation, { trip: { name: 'TRIP', actual_start: start, status: 'Completed',
    actions: { can_start: false, can_report_incident: false, can_complete: true } } });
  const trip = f.get('delivery-trip', 'TRIP').trip;
  assert.equal(trip.actual_completion, undefined);
  assert.equal(trip.actions.can_complete, true);
  assert.equal(trip.actions.can_report_incident, false);
});

test('duplicate acknowledgement is idempotent and does not refold an older response', async (t) => {
  const f = fixture(t);
  await f.acknowledgeOperation(f.operation, { trip: { name: 'TRIP', actual_start: start } });
  await f.acknowledgeOperation(f.operation, { trip: { name: 'TRIP', actual_start: 'wrong' } });
  assert.equal(f.get('delivery-trip', 'TRIP').trip.actual_start, start);
  assert.equal(f.get('trip-revision', 'TRIP').revision, 1);
});

test('non-trip action response stores receipt and refresh debt without inventing trip facts', async (t) => {
  const f = fixture(t);
  await f.acknowledgeOperation(f.operation, { name: 'INCIDENT' });
  assert.equal(f.get('delivery-trip', 'TRIP').trip.actual_start, undefined);
  assert.equal(f.receipt().status, 'Completed');
  assert.equal(f.get('trip-revision', 'TRIP').needs_refresh, true);
});

test('mismatched trip and absent captured receipt fail without changing cached state', async (t) => {
  const f = fixture(t);
  await assert.rejects(f.acknowledgeOperation(f.operation, { trip: { name: 'OTHER' } }), /does not match/);
  await assert.rejects(f.acknowledgeOperation({ ...f.operation, scope: 'other|driver' }, {}), /no longer exists/);
  assert.equal(f.receipt().status, 'Syncing');
  assert.equal(f.get('trip-revision', 'TRIP'), undefined);
});

test('customer and task proof archives survive completed receipt cleanup under their captured owner', async (t) => {
  const f = fixture(t);
  for (const operationType of ['submit_pod', 'submit_transport_pod']) {
    const id = operationType + '-ARCHIVE';
    const operation = { ...f.operation, operationId: id, operationType, status: 'Syncing',
      createdAt: '2026-12-12T08:00:00Z', updatedAt: '2026-12-12T08:00:00Z',
      payload: { tripName: 'TRIP', stopName: 'STOP', taskName: 'TASK',
        signatureSvg: '<svg>saved-signature</svg>',
        evidencePhotos: [{ id: 'PHOTO', uri: 'document:photo', filename: 'proof.jpg', source: 'Camera' }],
        proof: { received_by: 'Receiver', items: [{ source_row: 'SOURCE', delivered_qty: 2 }] } } };
    f.enqueue(operation);
    const response = { name: 'SERVER-' + operationType, proof_of_delivery: 'SERVER-' + operationType };
    await f.acknowledgeOperation(operation, response);
    f.native.exec("DELETE FROM offline_outbox WHERE status='Completed'");
    assert.equal(f.native.prepare('SELECT operation_id FROM offline_outbox WHERE operation_id=?').get(id), undefined);
    const archived = f.get('proof-history-local', id);
    assert.equal(archived.scope, owner);
    assert.equal(archived.operationId, id);
    assert.equal(archived.operationType, operationType);
    assert.equal(archived.status, 'Completed');
    assert.equal(archived.lastError, null);
    assert.deepEqual(archived.payload.server_result, response);
    assert.equal(archived.payload.signatureSvg, operation.payload.signatureSvg);
    assert.equal(archived.payload.evidencePhotos[0].uri, 'document:photo');
    assert.equal(archived.payload.proof.items[0].source_row, 'SOURCE');
    assert.equal(f.get('proof-history-local', id, 'other|driver'), undefined);
  }
});
