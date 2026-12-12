const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function load(file, dependencies) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: (name) => {
    assert.ok(name in dependencies, 'Unexpected dependency: ' + name);
    return dependencies[name];
  } });
  return exports;
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const turn = () => new Promise(setImmediate);
const photos = [{ id: 'PHOTO', uri: 'cache:photo', filename: 'proof.jpg', source: 'Camera' }];
function fixture() {
  const state = { scope: 'site|driver', events: [], copies: [], removed: [], operations: [], signals: 0,
    persistGate: null, enqueueGate: null, persistError: null, enqueueError: null, signalError: null,
    sync: deferred(), active: null };
  const queue = load('src/features/proof-of-delivery/queue_evidence.ts', {
    '../../offline/cache': { getOfflineScope: async () => state.scope },
    '../../offline/evidence': {
      persistEvidencePhotos: async (input) => {
        state.events.push('persist-start');
        if (state.persistGate) await state.persistGate.promise;
        if (state.persistError) throw state.persistError;
        const saved = input.map((photo) => ({ ...photo, uri: 'document:' + photo.id }));
        state.copies.push(...saved);
        state.events.push('persist-done');
        return saved;
      },
      removeEvidencePhotos: (saved) => state.removed.push(...saved),
    },
    '../../offline/outbox': {
      getActiveOfflineOperation: async () => state.active,
      enqueueOfflineOperation: async (type, key, payload) => {
        state.events.push('enqueue-start');
        if (state.enqueueGate) await state.enqueueGate.promise;
        if (state.enqueueError) throw state.enqueueError;
        state.operations.push({ type, key, payload });
        state.events.push('enqueue-done');
        return 'OPERATION';
      },
    },
  });
  const { saveProofOnDevice } = load('src/features/proof-of-delivery/save_proof.ts', {
    './queue_evidence': queue,
    '../../offline/sync': { requestOfflineSync: () => {
      state.signals++;
      state.events.push('sync-signal');
      if (state.signalError) throw state.signalError;
      return state.sync.promise; // A server round trip which deliberately never completes.
    } },
  });
  return { state, save: (type = 'submit_pod', key = 'TRIP:STOP') =>
    saveProofOnDevice(type, key, 'site|driver', photos, (saved) => ({ evidencePhotos: saved, received_by: 'Receiver' })) };
}

test('customer and transport proofs resolve after durable enqueue without waiting for sync', async () => {
  for (const type of ['submit_pod', 'submit_transport_pod']) {
    const f = fixture();
    f.state.persistGate = deferred();
    f.state.enqueueGate = deferred();
    let settled = false;
    const saving = f.save(type).then((id) => { settled = true; return id; });
    await turn();
    assert.equal(settled, false);
    assert.equal(f.state.signals, 0);
    assert.equal(f.state.operations.length, 0);
    f.state.persistGate.resolve();
    await turn();
    assert.equal(settled, false);
    assert.equal(f.state.signals, 0);
    f.state.enqueueGate.resolve();
    await turn();
    assert.equal(settled, true, 'Save must not wait on the unresolved sync promise');
    assert.equal(await saving, 'OPERATION');
    assert.deepEqual(f.state.events, ['persist-start', 'persist-done', 'enqueue-start', 'enqueue-done', 'sync-signal']);
    assert.equal(f.state.operations[0].type, type);
    assert.equal(f.state.operations[0].payload.evidencePhotos[0].uri, 'document:PHOTO');
    assert.equal(photos[0].uri, 'cache:photo', 'Never replace caller-owned originals');
  }
});

test('photo persistence failure rejects without enqueueing or signalling sync', async () => {
  const f = fixture();
  f.state.persistError = Error('Storage full');
  await assert.rejects(f.save(), /Storage full/);
  assert.equal(f.state.operations.length, 0);
  assert.equal(f.state.signals, 0);
});

test('enqueue failure removes new copies and emits no sync signal; retry can succeed', async () => {
  const f = fixture();
  f.state.enqueueError = Error('SQLite transaction failed');
  await assert.rejects(f.save(), /SQLite transaction failed/);
  assert.equal(f.state.signals, 0);
  assert.equal(f.state.removed[0].uri, 'document:PHOTO');
  assert.equal(photos[0].uri, 'cache:photo');
  f.state.enqueueError = null;
  assert.equal(await f.save(), 'OPERATION');
  assert.equal(f.state.operations.length, 1);
});

test('a synchronous sync-signal error cannot turn a durable save into failure', async () => {
  const f = fixture();
  f.state.signalError = Error('Scheduler stopped');
  assert.equal(await f.save(), 'OPERATION');
  assert.equal(f.state.operations.length, 1);
  assert.equal(f.state.removed.length, 0);
});

test('double taps share durable persistence and enqueue exactly one operation', async () => {
  const f = fixture();
  f.state.persistGate = deferred();
  const first = f.save(), second = f.save();
  await turn();
  assert.equal(f.state.events.filter((event) => event === 'persist-start').length, 1);
  f.state.persistGate.resolve();
  assert.deepEqual(await Promise.all([first, second]), ['OPERATION', 'OPERATION']);
  assert.equal(f.state.operations.length, 1);
});

test('existing queued proof is reused without copying or replacing its evidence', async () => {
  const f = fixture();
  f.state.active = { operationId: 'EXISTING' };
  assert.equal(await f.save(), 'EXISTING');
  assert.equal(f.state.copies.length, 0);
  assert.equal(f.state.operations.length, 0);
});

test('owner switch during persistence cleans new copies without enqueue or sync', async () => {
  const f = fixture();
  f.state.persistGate = deferred();
  const saving = f.save();
  const rejected = assert.rejects(saving, /account changed|workspace is locked/);
  await turn();
  f.state.scope = 'other-site|other-driver';
  f.state.persistGate.resolve();
  await rejected;
  assert.equal(f.state.operations.length, 0);
  assert.equal(f.state.signals, 0);
  assert.equal(f.state.removed[0].uri, 'document:PHOTO');
});

test('locked workspace rejects before any file or outbox write', async () => {
  const f = fixture();
  f.state.scope = null;
  await assert.rejects(f.save(), /account changed|workspace is locked/);
  assert.equal(f.state.events.length, 0);
  assert.equal(f.state.signals, 0);
});
