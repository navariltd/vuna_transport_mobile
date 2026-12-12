const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
function fixture() {
  const cache = new Map(); const previews = [];
  const deps = {
    '../auth/session': { MobileAccessError: class extends Error {} },
    './driver_request_repository': { downloadDriverActionOptions: async () => {} },
    '../features/trips/api': {
      getDeliveryNoteDetails: async () => { throw Error('Submitted proof not available'); },
      prepareTransferProof: async (name, save) => { previews.push([name, save]); return { task: name, items: [{ source_row: 'RRI', qty: 2 }] }; },
    },
    './cache': { getOfflineScope: async () => 'site|driver', getCachedValue: async (ns, key) => cache.has(`${ns}:${key}`) ? { value: cache.get(`${ns}:${key}`) } : null, setCachedValue: async (ns, key, value, scope) => { assert.equal(scope, 'site|driver'); cache.set(`${ns}:${key}`, value); } },
  };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/offline/work_package.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports, require: (name) => deps[name] });
  const manifest = { assigned: { linked: true, trips: [{ name: 'TRIP', status: 'In Transit', stops: [{ name: 'STOP', delivery_note: 'DN', tasks: [{ name: 'TASK', task_type: 'Return Pickup', status: 'Ready', modified: 'version-1' }] }] }] }, delivery_notes: [{ trip: { name: 'TRIP' }, stop: { name: 'STOP', address: 'Address' }, delivery_note: { name: 'DN', customer: 'Customer', items: [{ name: 'DNI', item_code: 'MILK', qty: 2, uom: 'Carton' }] } }], rejection_reasons: ['Damaged'] };
  return { exports, cache, previews, manifest, deps };
}
test('downloads customer and pickup templates without creating server draft documents', async () => {
  const f = fixture();
  const result = await f.exports.downloadTripPackage(f.manifest, 'site|driver');
  assert.equal(result.data_complete, true);
  assert.equal(f.previews.length, 1);
  assert.equal(f.previews[0][1], false);
  assert.equal(f.cache.get('proof-of-delivery:TRIP:STOP').items[0].delivery_note_item, 'DNI');
  assert.equal(f.cache.get('transport-proof:TASK').items[0].source_row, 'RRI');
  await f.exports.downloadTripPackage(f.manifest, 'site|driver');
  assert.equal(f.previews.length, 1);
});
test('a missing source or unavailable pickup produces an incomplete package, not a success claim', async () => {
  const f = fixture();
  f.manifest.delivery_notes = [];
  f.deps['../features/trips/api'].prepareTransferProof = async () => { throw Error('Record pickup first'); };
  const result = await f.exports.downloadTripPackage(f.manifest, 'site|driver');
  assert.equal(result.data_complete, false);
  assert.equal(result.issues.length, 2);
});
test('submitted deliveries are never synthesized into another draft proof', async () => {
  const f = fixture();
  f.manifest.delivery_notes[0].stop.proof_of_delivery = { name: 'POD', docstatus: 1 };
  const result = await f.exports.downloadTripPackage(f.manifest, 'site|driver');
  assert.equal(result.data_complete, false);
  assert.equal(f.cache.has('proof-of-delivery:TRIP:STOP'), false);
});

test('server download-limit warnings prevent a false complete-package claim', async () => {
  const f = fixture();
  f.manifest.download_warnings = ['Some items were outside the bounded download.'];
  const result = await f.exports.downloadTripPackage(f.manifest, 'site|driver');
  assert.equal(result.data_complete, false);
  assert.equal(result.issues[0].reference, 'download-limit');
});

test('a successful restricted catalogue is informational, not a failed delivery download', async () => {
  const f = fixture();
  f.deps['./driver_request_repository'].downloadDriverActionOptions = async () => ['Only approved items were downloaded.'];
  const result = await f.exports.downloadTripPackage(f.manifest, 'site|driver');
  assert.equal(result.data_complete, true);
  assert.equal(result.issues.length, 0);
  assert.equal(result.action_issues.length, 0);
  assert.equal(result.action_notes[0].message, 'Only approved items were downloaded.');
  assert.ok(f.cache.has('proof-of-delivery:TRIP:STOP'));
});

test('failed additional options remain visible without marking successful deliveries incomplete', async () => {
  const f = fixture();
  f.deps['./driver_request_repository'].downloadDriverActionOptions = async () => { throw Error('Request setup unavailable'); };
  const result = await f.exports.downloadTripPackage(f.manifest, 'site|driver');
  assert.equal(result.data_complete, true);
  assert.equal(result.issues.length, 0);
  assert.equal(result.action_issues.length, 1);
  assert.equal(result.action_issues[0].reference, 'driver-options:TRIP');
  f.manifest.delivery_notes = [];
  const missing = await f.exports.downloadTripPackage(f.manifest, 'site|driver');
  assert.equal(missing.data_complete, false);
  assert.equal(missing.issues.length, 1);
  assert.equal(missing.action_issues.length, 1);
});

test('authentication failures are never downgraded to optional download warnings', async () => {
  const f = fixture();
  f.deps['./driver_request_repository'].downloadDriverActionOptions = async () => {
    throw new f.deps['../auth/session'].MobileAccessError('Please sign in again');
  };
  await assert.rejects(f.exports.downloadTripPackage(f.manifest, 'site|driver'), /sign in again/);
  assert.equal(f.cache.has('trip-package:current'), false);
});
