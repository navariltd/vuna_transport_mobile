const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function fixture({ disconnected = false, refreshFails = false, evidence = false, alreadySubmitted = false, uploadFails = false, customer = false, ownerChanges = false, locksDuringRequest = false, photos = false, failPhotoAt = 0 } = {}) {
  const payload = { tripName: 'TRIP-1', stopName: 'STOP-1', taskName: 'TASK-1', proof: {
    request_id: 'stable-request-id', received_by: 'Depot clerk', items: [
      { source_row: 'RRI-1', batch_no: 'B1', delivered_qty: 2, serial_no: 'S1\nS2' },
    ],
  } };
  if (evidence) Object.assign(payload, { signatureSvg: '<svg/>', photoUri: 'file:///evidence.jpg', photoFilename: 'evidence.jpg' });
  if (photos) payload.evidencePhotos = [1, 2].map((n) => ({
    id: `photo-${n}-stable-id`, uri: `file:///photo-${n}.jpg`, filename: `photo-${n}.jpg`, source: n === 1 ? 'Camera' : 'Gallery',
  }));
  if (customer) {
    payload.pod = { name: 'LOCAL-POD', goods_location: 'Left With Customer', items: [
      { name: 'LOCAL-ROW', delivery_note_item: 'DNI', delivered_qty: 6, rejected_qty: 4 },
    ] };
  }
  const operation = { scope: 'https://example.test|driver@example.test', operationId: 'OP-1', operationType: customer ? 'submit_pod' : 'submit_transport_pod', payload, status: 'Pending' };
  const calls = [];
  const uploads = [];
  const removed = [];
  const preparations = [];
  const updates = [];
  let currentScope = ownerChanges ? 'https://another.test|another-driver' : operation.scope;
  const cache = new Map([
    ['delivery-trip:TRIP-1', { trip: { name: 'TRIP-1', stops: [] } }],
    ['transport-proof:TASK-1', { task: 'TASK-1', docstatus: 0, items: [{ source_row: 'RRI-1', batch_no: 'B1', qty: 10, planned_qty: 10 }] }],
  ]);
  const framework = {
    '../auth/session': { isConnectivityFailure: (error) => Boolean(error.network), MobileAccessError: class extends Error { constructor(reason, message) { super(message); this.reason = reason; } } },
    '../features/requests/api': {},
    '../auth/offline_workspace': {},
    './acknowledgement': { acknowledgeOperation: async (op, response) => { const values = { status: 'Completed', lastError: null, payload: { ...operation.payload, server_result: response } }; updates.push({ values, scope: op.scope }); Object.assign(operation, values); } },
    './sync_activity': { beginSyncActivity: () => () => {} },
    './database': { getOfflineDatabase: async () => ({ runAsync: async () => {} }) },
    '../features/trips/api': {
      prepareProofOfDelivery: async () => ({ name: 'SERVER-POD', docstatus: alreadySubmitted ? 1 : 0, goods_location: '', items: [
        { name: 'SERVER-ROW', delivery_note_item: 'DNI', delivered_qty: 10, rejected_qty: 0 },
      ] }),
      submitProofOfDelivery: async (_trip, _stop, pod) => {
        calls.push({ pod: structuredClone(pod) });
        if (disconnected) throw Object.assign(new Error('Offline'), { network: true });
        return { proof_of_delivery: 'SERVER-POD', trip: { name: 'TRIP-1', stops: [] } };
      },
      submitTransferProof: async (task, proof) => {
        calls.push({ task, proof: structuredClone(proof) });
        if (locksDuringRequest) currentScope = null;
        if (disconnected) throw Object.assign(new Error('Offline'), { network: true });
        return { name: 'POD-1', outcome: 'Completed' };
      },
      getTripDetails: async () => {
        if (refreshFails) throw new Error('Refresh failed');
        return { trip: { name: 'TRIP-1', stops: [] } };
      },
      prepareTransferProof: async (task, saveDraft) => { preparations.push({ task, saveDraft }); return { task: 'TASK-1', name: 'POD-1', docstatus: saveDraft && !alreadySubmitted ? 0 : 1 }; },
      uploadPODAttachment: async (...args) => {
        uploads.push(args);
        if (uploadFails) throw Object.assign(new Error('Upload disconnected'), { network: true });
        if (failPhotoAt && uploads.filter((entry) => entry[3] === 'evidence').length === failPhotoAt) {
          failPhotoAt = 0;
          throw Object.assign(new Error('Photo upload interrupted'), { network: true });
        }
        return { file_url: '/private/files/' + (args[8]?.id || 'proof'), fieldname: args[3] };
      },
    },
    './cache': {
      getOfflineScope: async () => currentScope,
      getCachedValue: async (namespace, key) => ({ value: cache.get(`${namespace}:${key}`) }),
      setCachedValue: async (namespace, key, value) => cache.set(`${namespace}:${key}`, value),
    },
    './outbox': {
      getEarlierTripOperation: async () => null,
      getOfflineOperation: async () => operation,
      updateOfflineOperation: async (_id, values, scope) => { updates.push({ values, scope }); Object.assign(operation, values); },
    },
    './trip_repository': { cacheSynchronizedTrip: async () => {} },
    './connectivity': {}, './files': { readPODPhotoBase64: async () => 'photo-base64', removePODPhoto: (uri) => { if (uri) removed.push(uri); } }, react: {},
  };
  const evaluate = (file, deps) => {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/', file), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, { exports, require: (name) => deps[name] });
    return exports;
  };
  framework['./evidence'] = { removeEvidencePhotos: (values) => values.forEach((photo) => removed.push(photo.uri)) };
  framework['./evidence_upload'] = evaluate('offline/evidence_upload.ts', {
    '../features/trips/api': framework['../features/trips/api'], '../features/evidence/types': { MAX_EVIDENCE_PHOTOS: 10 },
    './cache': framework['./cache'], './files': framework['./files'],
  });
  const source = fs.readFileSync(path.join(__dirname, '../src/offline/sync.tsx'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, require: (name) => {
    assert.ok(framework[name], `Unexpected dependency ${name}`);
    return framework[name];
  } });
  return { operation, calls, cache, uploads, removed, preparations, updates, restoreConnection: () => { disconnected = false; }, synchronize: () => exports.synchronizeOfflineOperation('OP-1') };
}

test('another account cannot submit or mutate a saved operation', async () => {
  const context = fixture({ ownerChanges: true });
  await assert.rejects(context.synchronize(), /another account or site/);
  assert.equal(context.calls.length, 0);
  assert.equal(context.updates.length, 0);
  assert.equal(context.operation.status, 'Pending');
});

test('unlock expiry during a disconnected request preserves its original owner and retry data', async () => {
  const context = fixture({ disconnected: true, locksDuringRequest: true });
  await assert.rejects(context.synchronize(), /Offline/);
  assert.equal(context.operation.status, 'Failed');
  assert.equal(context.operation.payload.proof.request_id, 'stable-request-id');
  assert.ok(context.updates.every((update) => update.scope === context.operation.scope));
});

test('unlock expiry after server acceptance does not lose the completion acknowledgement', async () => {
  const context = fixture({ locksDuringRequest: true });
  await context.synchronize();
  assert.equal(context.operation.status, 'Completed');
  assert.equal(context.calls.length, 1);
  assert.ok(context.updates.every((update) => update.scope === context.operation.scope));
});

test('queued handover preserves task, stable request ID and exact serial subset', async () => {
  const context = fixture();
  const result = await context.synchronize();
  assert.equal(result.name, 'POD-1');
  assert.equal(context.operation.status, 'Completed');
  assert.equal(context.calls[0].task, 'TASK-1');
  assert.equal(context.calls[0].proof.request_id, 'stable-request-id');
  assert.equal(context.calls[0].proof.items[0].serial_no, 'S1\nS2');
});

test('customer rejection location survives offline storage and server POD row remapping', async () => {
  const context = fixture({ customer: true });
  await context.synchronize();
  assert.equal(context.calls[0].pod.goods_location, 'Left With Customer');
  assert.equal(context.calls[0].pod.name, 'SERVER-POD');
  assert.equal(context.calls[0].pod.items[0].name, 'SERVER-ROW');
  assert.equal(context.calls[0].pod.items[0].delivered_qty, 6);
  assert.equal(context.operation.payload.pod.goods_location, 'Left With Customer');
  assert.equal(context.operation.status, 'Completed');
});

test('failed customer proof sync retains the explicit location for retry', async () => {
  const context = fixture({ customer: true, disconnected: true });
  await assert.rejects(context.synchronize(), /Offline/);
  assert.equal(context.operation.payload.pod.goods_location, 'Left With Customer');
  assert.equal(context.operation.status, 'Failed');
});

test('offline failure keeps evidence queued for retry, not completed', async () => {
  const context = fixture({ disconnected: true });
  await assert.rejects(context.synchronize(), /Offline/);
  assert.equal(context.operation.status, 'Failed');
  assert.equal(context.operation.payload.proof.request_id, 'stable-request-id');
  assert.equal(context.cache.get('transport-proof:TASK-1').docstatus, 0);
});

test('failed refresh after posting does not reopen stock posting', async () => {
  const context = fixture({ refreshFails: true });
  await context.synchronize();
  assert.equal(context.operation.status, 'Completed');
  assert.equal(context.cache.get('transport-proof:TASK-1').docstatus, 1);
  assert.equal(context.cache.get('transport-proof:TASK-1').items[0].qty, 2);
  assert.equal(context.cache.get('transport-proof:TASK-1').received_by, 'Depot clerk');
  assert.equal(context.calls.length, 1);
});

test('depot evidence uses a private persisted POD draft before submitting the unchanged payload', async () => {
  const context = fixture({ evidence: true });
  await context.synchronize();
  assert.equal(context.preparations[0].saveDraft, true);
  assert.equal(context.operation.payload.serverPodName, 'POD-1');
  assert.equal(context.uploads.length, 2);
  assert.deepEqual(context.uploads[0].slice(0, 4), ['TRIP-1', 'STOP-1', 'POD-1', 'signature']);
  assert.equal(context.uploads[1][3], 'delivery_photo');
  assert.equal(context.uploads[1][4], 'photo-base64');
  assert.equal(context.calls[0].proof.request_id, 'stable-request-id');
  assert.equal(context.operation.status, 'Completed');
  assert.deepEqual(context.removed, ['file:///evidence.jpg']);
});

test('interrupted evidence upload keeps the original evidence and prevents stock submission', async () => {
  const context = fixture({ evidence: true, uploadFails: true });
  await assert.rejects(context.synchronize(), /disconnected/);
  assert.equal(context.operation.status, 'Failed');
  assert.equal(context.calls.length, 0);
  assert.equal(context.removed.length, 0);
  assert.equal(context.operation.payload.signatureSvg, '<svg/>');
  assert.equal(context.operation.payload.proof.request_id, 'stable-request-id');
});

test('retry after a lost submission response never uploads to an already submitted proof', async () => {
  const context = fixture({ evidence: true, alreadySubmitted: true });
  await context.synchronize();
  assert.equal(context.uploads.length, 0);
  assert.equal(context.calls[0].proof.request_id, 'stable-request-id');
  assert.equal(context.operation.status, 'Completed');
});

test('foreground submit and background sync share one in-flight evidence operation', async () => {
  const context = fixture({ evidence: true });
  await Promise.all([context.synchronize(), context.synchronize()]);
  assert.equal(context.uploads.length, 2);
  assert.equal(context.calls.length, 1);
});

for (const customer of [true, false]) {
  test(`multiple ${customer ? 'delivery' : 'pickup'} photos retain stable IDs and resume after interruption`, async () => {
    const context = fixture({ customer, photos: true, failPhotoAt: 2 });
    await assert.rejects(context.synchronize(), /interrupted/);
    assert.equal(context.calls.length, 0);
    assert.equal(context.removed.length, 0);
    assert.equal(context.operation.payload.uploadedEvidence.length, 1);
    await context.synchronize();
    const uploaded = context.uploads.filter((entry) => entry[3] === 'evidence');
    assert.equal(uploaded.length, 3, 'only the unfinished photo is retried');
    assert.equal(uploaded[0][8].id, 'photo-1-stable-id');
    assert.equal(uploaded[1][8].id, uploaded[2][8].id);
    assert.equal(uploaded[2][8].source, 'Gallery');
    const sent = context.calls[0].pod || context.calls[0].proof;
    assert.equal(sent.evidence.length, 2);
    assert.equal(context.removed.length, 2);
    assert.equal(context.operation.status, 'Completed');
  });

  test(`already submitted ${customer ? 'delivery' : 'pickup'} never reuploads multiple photos`, async () => {
    const context = fixture({ customer, evidence: true, photos: true, alreadySubmitted: true });
    await context.synchronize();
    assert.equal(context.uploads.length, 0);
    assert.equal(context.operation.status, 'Completed');
  });
}

test('lost customer submission response retries the exact finalized body without uploading evidence again', async () => {
  const context = fixture({ customer: true, photos: true, disconnected: true });
  await assert.rejects(context.synchronize(), /Offline/);
  assert.equal(context.removed.length, 0);
  assert.ok(context.operation.payload.submissionPayload);
  assert.equal(context.uploads.length, 2);
  context.restoreConnection();
  await context.synchronize();
  assert.deepEqual(context.calls[1].pod, context.calls[0].pod);
  assert.equal(context.uploads.length, 2);
  assert.equal(context.operation.status, 'Completed');
});
