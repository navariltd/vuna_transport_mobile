const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, dependencies = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, require: (name) => { assert.ok(name in dependencies, name); return dependencies[name]; } });
  return exports;
}
const store = load('src/offline/frappe_store.ts');
function fixture(t) {
  const native = new DatabaseSync(':memory:');
  t.after(() => native.close());
  native.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE offline_cache(scope TEXT, namespace TEXT, cache_key TEXT, payload TEXT, updated_at TEXT, PRIMARY KEY(scope,namespace,cache_key));
    CREATE TABLE offline_outbox(operation_id TEXT PRIMARY KEY, scope TEXT, status TEXT, payload TEXT);`);
  native.exec(store.FRAPPE_STORE_SCHEMA);
  const state = { user: 'driver-a', fail: '' };
  const db = {
    runAsync: async (sql, ...args) => { if (state.fail && sql.includes(state.fail)) throw Error('Disk write failed'); return native.prepare(sql).run(...args); },
    getFirstAsync: async (sql, ...args) => native.prepare(sql).get(...args),
    getAllAsync: async (sql, ...args) => native.prepare(sql).all(...args),
    withExclusiveTransactionAsync: async (task) => { native.exec('BEGIN IMMEDIATE'); try { await task(db); native.exec('COMMIT'); } catch (error) { native.exec('ROLLBACK'); throw error; } },
  };
  const cache = load('src/offline/cache.ts', { '../auth/session': { getSession: async () => ({ siteUrl: 'https://site.test', user: state.user }) }, '../auth/offline_workspace': { getUnlockedOfflineWorkspace: async () => null, isOfflineNetwork: () => false, offlineWorkspaceSelected: () => false }, './database': { getOfflineDatabase: async () => db }, './frappe_store': store });
  return { native, state, db, cache, scope: 'https://site.test|driver-a' };
}
const trip = { name: 'TRIP', company: 'Company', modified: '2026-12-11 10:00:00.000001', docstatus: 1, status: 'In Transit', erpnext_status: 'Scheduled', actual_start: '2026-12-11 08:00:00', stops: [
  { name: 'STOP', idx: 1, customer: 'Customer', address: 'Address', visited: 0, tasks: [{ name: 'TASK', task_type: 'Return Pickup', status: 'Ready' }] },
] };

test('stores Frappe names and child links while keeping mobile labels and sync metadata separate', async (t) => {
  const f = fixture(t);
  await f.cache.setCachedValue('delivery-trip', 'TRIP', { trip });
  const doc = await store.loadFrappeDocument(f.db, f.scope, 'Delivery Trip', 'TRIP');
  assert.equal(doc.status, 'Scheduled');
  assert.equal(doc.vuna_actual_start, trip.actual_start);
  assert.equal(doc.stops, undefined);
  assert.equal(doc.delivery_stops[0].parent, 'TRIP');
  assert.equal(doc.delivery_stops[0].parenttype, 'Delivery Trip');
  assert.equal(doc.delivery_stops[0].parentfield, 'delivery_stops');
  assert.equal((await store.loadFrappeDocument(f.db, f.scope, 'Transport Trip Task', 'TASK')).delivery_stop, 'STOP');
  assert.equal(f.native.prepare('SELECT source_modified FROM offline_document_sync WHERE doctype=?').get('Delivery Trip').source_modified, trip.modified);
  assert.equal((await f.cache.getCachedValue('delivery-trip', 'TRIP')).value.trip.status, 'In Transit');
});

test('an additive schema upgrade preserves old cached work and outbox payloads', (t) => {
  const f = fixture(t);
  f.native.prepare('INSERT INTO offline_outbox VALUES(?,?,?,?)').run('OP', f.scope, 'Pending', '{"goods_location":"Still With Vehicle"}');
  f.native.exec(store.FRAPPE_STORE_SCHEMA);
  assert.equal(f.native.prepare('SELECT payload FROM offline_outbox').get().payload, '{"goods_location":"Still With Vehicle"}');
});

test('identical Frappe document names remain isolated between accounts', async (t) => {
  const f = fixture(t);
  await f.cache.setCachedValue('delivery-trip', 'TRIP', { trip });
  f.state.user = 'driver-b';
  assert.equal(await f.cache.getCachedValue('delivery-trip', 'TRIP'), null);
  assert.equal(await store.loadFrappeDocument(f.db, 'https://site.test|driver-b', 'Delivery Trip', 'TRIP'), null);
  await assert.rejects(f.cache.setCachedValue('delivery-trip', 'TRIP', { trip }, f.scope), /account changed/);
});

test('failed projection rolls back the cache and document writes together', async (t) => {
  const f = fixture(t);
  f.state.fail = 'INSERT INTO offline_document_sync';
  await assert.rejects(f.cache.setCachedValue('delivery-trip', 'TRIP', { trip }), /Disk write failed/);
  assert.equal(f.native.prepare('SELECT COUNT(*) AS n FROM offline_cache').get().n, 0);
  assert.equal(f.native.prepare('SELECT COUNT(*) AS n FROM frappe_documents').get().n, 0);
  f.state.fail = '';
  await f.cache.setCachedValue('delivery-trip', 'TRIP', { trip });
  assert.ok(await store.loadFrappeDocument(f.db, f.scope, 'Delivery Trip', 'TRIP'));
});

test('refreshes cannot overwrite pending offline work, while local updates still persist', async (t) => {
  const f = fixture(t);
  await f.cache.setCachedValue('delivery-trip', 'TRIP', { trip });
  f.native.prepare('INSERT INTO offline_outbox VALUES(?,?,?,?)').run('OP', f.scope, 'Pending', '{}');
  await f.cache.setCachedValue('delivery-trip', 'TRIP', { trip: { ...trip, status: 'Completed' } }, f.scope);
  assert.equal((await f.cache.getCachedValue('delivery-trip', 'TRIP')).value.trip.status, 'In Transit');
  await f.cache.setCachedValue('delivery-trip', 'TRIP', { trip: { ...trip, status: 'Awaiting Sync' } });
  assert.equal((await f.cache.getCachedValue('delivery-trip', 'TRIP')).value.trip.status, 'Awaiting Sync');
});

test('local proof rows preserve source IDs without pretending to have server child names', async (t) => {
  const f = fixture(t);
  const proof = { name: 'offline-TRIP-STOP', docstatus: 0, status: 'Pending', delivery_trip: 'TRIP', delivery_stop: 'STOP', goods_location: 'Left With Customer', items: [{ name: 'DNI', delivery_note_item: 'DNI', item_code: 'MILK', uom: 'Carton', ordered_qty: 10, delivered_qty: 6, rejected_qty: 4 }] };
  await f.cache.setCachedValue('proof-of-delivery', 'TRIP:STOP', proof);
  const doc = await store.loadStoredCustomerProof(f.db, f.scope, 'TRIP', 'STOP');
  assert.equal(doc.goods_location, 'Left With Customer');
  assert.equal(doc.items[0].delivery_note_item, 'DNI');
  assert.match(doc.items[0].name, /^local:/);
  assert.equal(f.native.prepare('SELECT is_local FROM offline_document_sync WHERE doctype=?').get('Proof of Delivery Item').is_local, 1);
});

test('evidence child rows retain Frappe field names and remain scoped to the owning proof', async (t) => {
  const f = fixture(t);
  await f.cache.setCachedValue('proof-of-delivery', 'TRIP:STOP', {
    name: 'POD', delivery_trip: 'TRIP', delivery_stop: 'STOP', docstatus: 0, items: [],
    evidence: [{ name: 'EVIDENCE-ROW', evidence_id: 'PHOTO-ID', image: '/private/files/image.jpg', source: 'Gallery', caption: 'Packages' }],
  });
  const proof = await store.loadStoredCustomerProof(f.db, f.scope, 'TRIP', 'STOP');
  assert.equal(proof.evidence[0].evidence_id, 'PHOTO-ID');
  assert.equal(proof.evidence[0].image, '/private/files/image.jpg');
  const row = f.native.prepare('SELECT parent,parenttype,parentfield FROM frappe_documents WHERE scope=? AND doctype=?').get(f.scope, 'Transport Evidence');
  assert.equal(row.parent, 'POD');
  assert.equal(row.parenttype, 'Proof of Delivery');
  assert.equal(row.parentfield, 'evidence');
  assert.equal(await store.loadStoredCustomerProof(f.db, 'other|driver', 'TRIP', 'STOP'), null);
});

test('refreshing child rows removes stale children and clearing cache never deletes the outbox', async (t) => {
  const f = fixture(t);
  await f.cache.setCachedValue('delivery-trip', 'TRIP', { trip });
  await f.cache.setCachedValue('delivery-trip', 'TRIP', { trip: { ...trip, stops: [] } });
  assert.equal(f.native.prepare('SELECT COUNT(*) AS n FROM frappe_documents WHERE doctype=?').get('Delivery Stop').n, 0);
  assert.equal(f.native.prepare('SELECT COUNT(*) AS n FROM offline_document_sync WHERE doctype=?').get('Delivery Stop').n, 0);
  f.native.prepare('INSERT INTO offline_outbox VALUES(?,?,?,?)').run('OP', f.scope, 'Pending', '{}');
  await f.cache.clearCurrentOfflineCache();
  assert.equal(f.native.prepare('SELECT COUNT(*) AS n FROM frappe_documents').get().n, 0);
  assert.equal(f.native.prepare('SELECT COUNT(*) AS n FROM offline_outbox').get().n, 1);
});

test('concurrent cache writes are serialized rather than nesting SQLite transactions', async (t) => {
  const f = fixture(t);
  await Promise.all(['ONE', 'TWO', 'THREE'].map((name) => f.cache.setCachedValue('delivery-trip', name, { trip: { ...trip, name, stops: [] } })));
  assert.equal(f.native.prepare('SELECT COUNT(*) AS n FROM frappe_documents WHERE doctype=?').get('Delivery Trip').n, 3);
});

test('a stale download cannot overwrite a newer acknowledged trip, even in the same clock tick', async (t) => {
  const f = fixture(t);
  await f.cache.setCachedValue('delivery-trip', 'TRIP', { trip: { ...trip, status: 'Scheduled' } });
  const before = await f.cache.getCachedValue('delivery-trip', 'TRIP');
  await f.cache.setCachedValue('delivery-trip', 'TRIP', { trip });
  assert.equal(await f.cache.setCachedValue('delivery-trip', 'TRIP', { trip: { ...trip, status: 'Scheduled' } }, f.scope, before), false);
  assert.equal((await f.cache.getCachedValue('delivery-trip', 'TRIP')).value.trip.status, 'In Transit');
});

test('unfenced package downloads cannot erase an acknowledgement awaiting a fresh download', async (t) => {
  const f = fixture(t);
  await f.cache.setCachedValue('delivery-trip', 'TRIP', { trip });
  await f.cache.setCachedValue('trip-revision', 'TRIP', { revision: 1, needs_refresh: true });
  assert.equal(await f.cache.setCachedValue('delivery-trip', 'TRIP', { trip: { ...trip, status: 'Scheduled' } }, f.scope), false);
  assert.equal((await f.cache.getCachedValue('delivery-trip', 'TRIP')).value.trip.status, 'In Transit');
});
