const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
const client = fs.existsSync(path.join(__dirname, '../src/app/trips/[tripName]/requests/fuel-request.tsx'));

function fixture() {
  const state = { scope: 'site|driver', session: true, cache: new Map(), operations: new Map(), events: [], downloads: [], count: 0, status: 'Pending' };
  const setup = {
    version: 1, trip: { name: 'TRIP', company: 'C' },
    incident_setup: { incident_types: ['Accident'], severities: ['Medium'] },
    request_setup: { trip: { name: 'TRIP', company: 'C' }, driver: { name: 'D' }, permissions: { material_request: true }, warehouses: [{ name: 'WH' }] },
    material_items: [{ name: 'GLOVES', stock_uom: 'Pair' }, { name: 'OTHER', stock_uom: 'Each' }],
    material_items_complete: true, warehouses_complete: true,
    policy: { material_request: { offline_allowed: true, purposes: ['Purchase', 'Material Issue'], max_items: 20 } },
  };
  const deps = {
    '../auth/session': { getSession: async () => state.session ? {} : null, isConnectivityFailure: error => error.network === true },
    '../features/requests/api': {
      getDriverOfflineActionSetup: async () => { state.downloads.push('setup'); if (state.downloadHook) await state.downloadHook(); return setup; },
      searchMaterialRequestItems: async (_trip, text) => { assert.equal(text, ''); state.downloads.push('configured-material-subset'); return [setup.material_items[0]]; },
      getFuelRequestSetup: async () => ({ vehicle: 'V', currency: 'KES', request_date: '2026-12-11' }),
      searchFuelItems: async (_trip, text) => { assert.equal(text, ''); state.downloads.push('fuel-subset'); return [{ name: 'DIESEL', stock_uom: 'Litre' }]; },
    },
    '../features/trips/api': { getTripIncidents: async () => { state.downloads.push('incidents'); return { trip: { name: 'TRIP', vehicle: 'V' }, ...setup.incident_setup, incidents: [] }; } },
    '../shared/device_location': { captureDeviceLocation: async () => { state.events.push('gps'); if (state.gpsHook) await state.gpsHook(); return { status: 'Captured', latitude: 1, longitude: 2, captured_at: '2026-12-11T01:00:00Z' }; } },
    './cache': {
      getOfflineScope: async () => state.scope,
      getCachedValue: async (ns, key) => state.cache.get(state.scope + ':' + ns + ':' + key) || null,
      setCachedValue: async (ns, key, value, owner) => { assert.equal(owner, state.scope, 'must reject changed owner'); state.cache.set(owner + ':' + ns + ':' + key, { value, updatedAt: 'today' }); },
    },
    './files': {
      persistPODPhoto: async (uri, filename) => { state.events.push(['persist', uri, filename]); return 'durable://evidence'; },
      removePODPhoto: (uri) => state.events.push(['remove', uri]),
    },
    './outbox': {
      getActiveOfflineOperation: async (type, trip) => [...state.operations.values()].find((op) => op.scope === state.scope && op.operationType === type && op.entityKey === trip && op.status !== 'Completed') || null,
      getOfflineOperation: async (id) => { if (state.lookupFails) throw Error('sqlite unavailable'); const op = state.operations.get(id); return op?.scope === state.scope ? op : null; },
      enqueueOfflineOperation: async (type, trip, payload) => {
        state.events.push('enqueue');
        if (state.enqueueFails) throw Error('disk full');
        const operationId = 'operation-' + ++state.count;
        state.operations.set(operationId, { scope: state.scope, operationId, operationType: type, entityKey: trip, payload, status: 'Pending' });
        return operationId;
      },
    },
    './sync': { synchronizeOfflineOperation: async (id) => {
      state.events.push(['sync', id]);
      const op = state.operations.get(id); assert.ok(op, 'must queue before network sync');
      if (state.syncHook) await state.syncHook(op);
      op.status = state.status;
      if (state.status !== 'Completed') { op.lastError = state.syncError || 'Waiting for network'; throw Error(op.lastError); }
      return { server_result: { name: 'SERVER-1' } };
    } },
  };
  const exports = {};
  const evidenceExports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/offline/evidence.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: evidenceExports, require: (name) => name === './files' ? deps['./files'] : { MAX_EVIDENCE_PHOTOS: 10 } });
  deps['./evidence'] = evidenceExports;
  const file = path.join(__dirname, '../src/offline/driver_request_repository.ts');
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, require(name) { assert.ok(name in deps, 'Unexpected dependency: ' + name); return deps[name]; },
  });
  const download = async (trip, scope) => {
    state.notes = await exports.downloadDriverActionOptions(trip, scope);
    state.warningMessage = state.notes.join(' ');
  };
  return { state, setup, repo: exports, download };
}
const incident = { incident_type: 'Accident', severity: 'Medium', description: 'Original report' };
const material = { purpose: 'Purchase', items: [{ item_code: 'GLOVES', qty: 2, schedule_date: '2026-12-11' }] };
async function downloaded() { const f = fixture(); await f.download('TRIP', f.state.scope); return f; }

test('authorized package download supplies scoped incident and material options; screen reads never search', async () => {
  const f = await downloaded();
  assert.equal((await f.repo.loadDriverIncidents('TRIP')).incident_types[0], 'Accident');
  const result = await f.repo.loadDriverMaterialOptions('TRIP');
  assert.equal(result.items.length, client ? 1 : 2);
  if (client) assert.equal(result.incomplete, true);
  else {
    assert.equal(result.incomplete, false);
    assert.equal(f.state.notes.length, 0, 'the standard complete catalogue must not report limited choices');
  }
  const count = f.state.downloads.length;
  await f.repo.loadDriverMaterialOptions('TRIP');
  assert.equal(f.state.downloads.length, count);
  f.state.scope = 'site|another';
  await assert.rejects(f.repo.loadDriverMaterialOptions('TRIP'), /not been downloaded/);
});

test('refreshing material choices fetches and caches newly authorized items without a Home download', async () => {
  const f = await downloaded();
  f.setup.material_items.push({ name: 'NEW', stock_uom: 'Each' });
  const before = f.state.downloads.length;
  const result = await f.repo.loadDriverMaterialOptions('TRIP', true);
  assert.ok(result.items.some(item => item.name === 'NEW'));
  assert.deepEqual(f.state.downloads.slice(before), ['setup']);
  assert.ok((await f.repo.loadDriverMaterialOptions('TRIP')).items.some(item => item.name === 'NEW'));
});

test('offline refresh keeps downloaded options but authorization errors do not fall back to them', async () => {
  const f = await downloaded();
  f.state.downloadHook = async () => { throw Object.assign(Error('Offline'), { network: true }); };
  assert.ok((await f.repo.loadDriverMaterialOptions('TRIP', true)).items.length);
  f.state.downloadHook = async () => { throw Error('Device denied'); };
  await assert.rejects(f.repo.loadDriverMaterialOptions('TRIP', true), /Device denied/);
  f.state.session = false;
  const before = f.state.downloads.length;
  assert.ok((await f.repo.loadDriverMaterialOptions('TRIP', true)).items.length);
  assert.equal(f.state.downloads.length, before);
});

test('account changes during picker refresh cannot return or store another account choices', async () => {
  const f = await downloaded();
  const before = f.state.cache.size;
  f.state.downloadHook = async () => { f.state.scope = 'other-site|other-user'; };
  await assert.rejects(f.repo.loadDriverMaterialOptions('TRIP', true), /account changed/);
  assert.equal(f.state.cache.size, before);
});

test('incident pull refresh fetches new records and uses cached records only for connectivity failures', async () => {
  const f = await downloaded();
  const before = f.state.downloads.length;
  await f.repo.loadDriverIncidents('TRIP', true);
  assert.deepEqual(f.state.downloads.slice(before), ['incidents']);
});
test('download requires an online authenticated session and matching scope before calls', async () => {
  const f = fixture();
  f.state.session = false;
  await assert.rejects(f.repo.downloadDriverActionOptions('TRIP', f.state.scope), /Sign in online/);
  f.state.session = true;
  await assert.rejects(f.repo.downloadDriverActionOptions('TRIP', 'other|driver'), /account changed/);
  assert.equal(f.state.downloads.length, 0);
});
test('owner change while downloading cannot store foreign material options', async () => {
  const f = fixture();
  f.state.downloadHook = async () => { f.state.scope = 'site|another'; };
  await assert.rejects(f.repo.downloadDriverActionOptions('TRIP', 'site|driver'));
  assert.equal([...f.state.cache.keys()].filter((key) => key.startsWith('site|another')).length, 0);
});
test('incomplete material catalogue and server policy prevent offline saves', async () => {
  const f = fixture();
  f.setup.material_items_complete = false;
  f.setup.policy.material_request.offline_allowed = false;
  await f.download('TRIP', f.state.scope);
  assert.equal((await f.repo.loadDriverMaterialOptions('TRIP')).items.length, 0);
  await assert.rejects(f.repo.saveDriverAction('create_material_request', 'TRIP', material), /cannot create/);
  assert.equal(f.state.count, 0);
});
test('online actions still queue first; no trip return value is required', async () => {
  const f = await downloaded(); f.state.status = 'Completed';
  const result = await f.repo.saveDriverAction('report_incident', 'TRIP', incident);
  assert.equal(result.status, 'Completed');
  assert.equal(f.state.events.indexOf('enqueue') < f.state.events.findIndex((e) => Array.isArray(e) && e[0] === 'sync'), true);
});
test('an explicitly partial authorized material snapshot remains usable without claiming completeness', async () => {
  const f = fixture();
  f.setup.material_items_complete = false;
  f.setup.material_items_partial = true;
  f.setup.policy.material_request.offline_allowed = true;
  await f.download('TRIP', f.state.scope);
  const options = await f.repo.loadDriverMaterialOptions('TRIP');
  assert.ok(options.items.length > 0);
  assert.equal(options.incomplete, true);
  assert.match(f.state.warningMessage, /downloaded authorized/);
  const saved = await f.repo.saveDriverAction('create_material_request', 'TRIP', material);
  assert.equal(saved.status, 'Pending');
  assert.equal(f.state.count, 1);
});
test('network, authentication, validation and dependency errors remain saved statuses', async () => {
  for (const [status, message] of [['Failed', 'Offline'], ['Pending', 'Session expired'], ['Needs Attention', 'Invalid item'], ['Pending', 'Earlier operation must sync']]) {
    const f = await downloaded(); f.state.status = status; f.state.syncError = message;
    const result = await f.repo.saveDriverAction('report_incident', 'TRIP', incident);
    assert.equal(result.status, status); assert.equal(result.lastError, message); assert.equal(f.state.count, 1);
  }
});
test('simultaneous taps and later revisits reuse the immutable saved operation', async () => {
  const f = await downloaded();
  const results = await Promise.all([f.repo.saveDriverAction('report_incident', 'TRIP', incident), f.repo.saveDriverAction('report_incident', 'TRIP', { ...incident, description: 'different tap' })]);
  assert.equal(results[0].operationId, results[1].operationId);
  const again = await f.repo.saveDriverAction('report_incident', 'TRIP', { ...incident, description: 'edited after uncertain response' });
  assert.equal(again.operationId, results[0].operationId);
  assert.equal(f.state.count, 1); assert.equal(f.state.operations.get(again.operationId).payload.payload.description, 'Original report');
  assert.equal(f.state.events.filter((e) => e === 'gps').length, 1);
});
test('Needs Attention review preserves operation ID, original draft and owner/trip/type restrictions', async () => {
  const f = await downloaded(); f.state.status = 'Needs Attention';
  const saved = await f.repo.saveDriverAction('create_material_request', 'TRIP', material);
  const review = await f.repo.reviewDriverAction(saved.operationId, 'create_material_request', 'TRIP');
  assert.equal(review.draft.payload.items[0].item_code, 'GLOVES');
  assert.equal(review.operationId, saved.operationId);
  await assert.rejects(f.repo.reviewDriverAction(saved.operationId, 'report_incident', 'TRIP'), /unavailable/);
  await assert.rejects(f.repo.reviewDriverAction(saved.operationId, 'create_material_request', 'OTHER'), /unavailable/);
  f.state.scope = 'other|driver';
  await assert.rejects(f.repo.reviewDriverAction(saved.operationId, 'create_material_request', 'TRIP'), /unavailable/);
});
test('photo becomes durable before queue; original GPS/time and photo survive sync failures', async () => {
  const f = await downloaded();
  const saved = await f.repo.saveDriverAction('report_incident', 'TRIP', incident, { uri: 'cache://camera', filename: 'incident.jpg' });
  const queued = f.state.operations.get(saved.operationId).payload;
  assert.equal(queued.photoUri, 'durable://evidence');
  assert.equal(queued.photoFilename, 'incident.jpg');
  assert.equal(queued.payload.device_location.captured_at, '2026-12-11T01:00:00Z');
  assert.equal(queued.payload.occurred_at, queued.occurredAt);
  assert.equal(f.state.events.some((e) => Array.isArray(e) && e[0] === 'remove'), false);
  assert.ok(f.state.events.findIndex((e) => Array.isArray(e) && e[0] === 'persist') < f.state.events.indexOf('enqueue'));
});
test('failed enqueue cleans only its unqueued copied photo; does not attempt network', async () => {
  const f = await downloaded(); f.state.enqueueFails = true;
  await assert.rejects(f.repo.saveDriverAction('report_incident', 'TRIP', incident, { uri: 'temp', filename: 'incident.jpg' }), /disk full/);
  assert.equal(f.state.events.some((e) => Array.isArray(e) && e[0] === 'remove'), true);
  assert.equal(f.state.events.some((e) => Array.isArray(e) && e[0] === 'sync'), false);
});
test('owner change during GPS capture prevents enqueue', async () => {
  const f = await downloaded(); f.state.gpsHook = async () => { f.state.scope = 'other|driver'; };
  await assert.rejects(f.repo.saveDriverAction('report_incident', 'TRIP', incident), /account changed/);
  assert.equal(f.state.count, 0);
});

test('multiple incident photos preserve IDs, source and captions through offline queue and review', async () => {
  const f = await downloaded();
  const photos = [1, 2].map((n) => ({ id: `evidence-${n}`, uri: `cache://${n}`, filename: `evidence-${n}.jpg`, source: n === 1 ? 'Camera' : 'Gallery', caption: `View ${n}` }));
  const saved = await f.repo.saveDriverAction('report_incident', 'TRIP', incident, photos);
  const queued = f.state.operations.get(saved.operationId).payload;
  assert.equal(queued.evidencePhotos.length, 2);
  assert.equal(queued.evidencePhotos[1].source, 'Gallery');
  assert.equal(queued.evidencePhotos[1].caption, 'View 2');
  assert.equal(queued.evidencePhotos[1].id, photos[1].id);
  assert.equal(f.state.events.filter((event) => Array.isArray(event) && event[0] === 'persist').length, 2);
  assert.equal(f.state.events.some((event) => Array.isArray(event) && event[0] === 'remove'), false);
  const again = await f.repo.saveDriverAction('report_incident', 'TRIP', incident, []);
  assert.equal(saved.operationId, again.operationId);
  assert.equal(f.state.count, 1);
});

test('incident photo limits reject oversized sets and duplicate IDs before copying or enqueuing', async () => {
  for (const duplicate of [true, false]) {
    const f = await downloaded();
    const photos = Array.from({ length: duplicate ? 2 : 11 }, (_, n) => ({
      id: duplicate ? 'same-id' : `photo-${n}`, uri: 'cache://photo', filename: 'image.jpg', source: 'Gallery',
    }));
    await assert.rejects(f.repo.saveDriverAction('report_incident', 'TRIP', incident, photos));
    assert.equal(f.state.count, 0);
    assert.equal(f.state.events.some((event) => Array.isArray(event) && event[0] === 'persist'), false);
  }
});
test('a failed status read after durable save cannot reopen the form', async () => {
  const f = await downloaded(); f.state.lookupFails = true;
  const saved = await f.repo.saveDriverAction('report_incident', 'TRIP', incident);
  assert.equal(saved.operationId, 'operation-1'); assert.equal(saved.status, 'Pending');
});
test('arbitrary codes, nonfinite quantities, invalid dates and unauthorized warehouses never enqueue', async () => {
  for (const payload of [
    { ...material, items: [{ item_code: 'ARBITRARY', qty: 2, schedule_date: '2026-12-11' }] },
    { ...material, items: [{ item_code: 'GLOVES', qty: Infinity, schedule_date: '2026-12-11' }] },
    { ...material, items: [{ item_code: 'GLOVES', qty: 1, schedule_date: '2026-02-30' }] },
    { ...material, purpose: 'Material Issue', warehouse: 'OTHER' },
  ]) {
    const f = await downloaded();
    await assert.rejects(f.repo.saveDriverAction('create_material_request', 'TRIP', payload));
    assert.equal(f.state.count, 0);
  }
});
test('Material Issue saves offline without a warehouse or per-item description', async () => {
  const f = fixture();
  f.setup.request_setup.warehouses = [];
  f.setup.warehouses_complete = false;
  await f.download('TRIP', f.state.scope);
  assert.equal((await f.repo.loadDriverMaterialOptions('TRIP')).incomplete, false);
  const payload = { ...material, purpose: 'Material Issue', remarks: 'Trip supplies' };
  const saved = await f.repo.saveDriverAction('create_material_request', 'TRIP', payload);
  assert.equal(saved.status, 'Pending');
  const queued = f.state.operations.get(saved.operationId).payload.payload;
  assert.equal(queued.purpose, 'Material Issue');
  assert.equal(queued.warehouse, undefined);
  assert.equal(queued.remarks, 'Trip supplies');
});
test('fuel choices stay explicitly partial and Full Tank keeps its own queue type', { skip: !client }, async () => {
  const f = await downloaded();
  assert.equal((await f.repo.loadDriverFuelOptions('TRIP')).incomplete, true);
  const payload = { fuel_item: 'DIESEL', approval_basis: 'Full Tank', value: 0, destination: 'Depot', valid_until: '2026-12-12' };
  const saved = await f.repo.saveDriverAction('create_fuel_request', 'TRIP', payload);
  assert.equal(saved.status, 'Pending');
  assert.equal(f.state.operations.get(saved.operationId).operationType, 'create_fuel_request');
  assert.equal(f.state.operations.get(saved.operationId).payload.payload.approval_basis, 'Full Tank');
  assert.equal(f.state.operations.get(saved.operationId).payload.payload.value, 0);
});
test('material policy purposes and row count are enforced without broadening cached choices', async () => {
  const f = fixture(); f.setup.policy.material_request.purposes = ['Purchase']; f.setup.policy.material_request.max_items = 1;
  await f.download('TRIP', f.state.scope);
  await assert.rejects(f.repo.saveDriverAction('create_material_request', 'TRIP', { ...material, purpose: 'Material Issue', warehouse: 'WH' }));
  await assert.rejects(f.repo.saveDriverAction('create_material_request', 'TRIP', { ...material, items: [material.items[0], material.items[0]] }));
  assert.equal(f.state.count, 0);
});
test('photo preparation resizes/compresses to JPEG and rejects oversized or missing files', async () => {
  const calls = []; const state = { size: 5000, exists: true };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/features/requests/incident_evidence.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    exports, require(name) {
      if (name === 'expo-file-system') return { File: class { get exists() { return state.exists; } get size() { return state.size; } delete() {} } };
      if (name === 'expo-crypto') return { randomUUID: () => 'photo-stable-test-id' };
      if (name === 'expo-image-manipulator') return { SaveFormat: { JPEG: 'jpeg' }, ImageManipulator: { manipulate: () => ({ resize: (size) => calls.push(['resize', size]), renderAsync: async () => ({ saveAsync: async (options) => { calls.push(['save', options]); return { uri: 'compressed' }; } }) }) } };
      throw Error(name);
    },
  });
  assert.equal((await exports.prepareIncidentPhoto({ uri: 'camera', width: 4000, height: 3000 })).uri, 'compressed');
  assert.equal(calls[0][1].width, 1280); assert.equal(calls[1][1].compress, 0.5); assert.equal(calls[1][1].format, 'jpeg');
  state.size = 2 * 1024 * 1024;
  await assert.rejects(exports.prepareIncidentPhoto({ uri: 'huge', width: 1000, height: 1000 }), /too large/);
  state.size = 0; state.exists = false;
  await assert.rejects(exports.prepareIncidentPhoto({ uri: 'missing', width: 1000, height: 1000 }), /too large/);
});
