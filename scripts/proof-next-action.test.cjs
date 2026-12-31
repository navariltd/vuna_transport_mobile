const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

function load(file, dependencies) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: name => {
    assert.ok(name in dependencies, name);
    return dependencies[name];
  } });
  return exports;
}
const model = load('src/features/trips/task_model.ts', {});
const projection = load('src/offline/trip_state.ts', {});
function fixture() {
  const trip = { name: 'TRIP/A', stops: [{ name: 'STOP/B', delivery_note: 'DN', tasks: [
    { name: 'DELIVERY', task_type: 'Customer Delivery', status: 'Ready', can_record_proof: true },
    { name: 'PICKUP', task_type: 'Return Pickup', status: 'Ready', can_record_proof: true },
  ] }] };
  const state = { trip, operations: [], scope: 'site|driver', failCache: false, checks: 0 };
  const navigation = load('src/features/proof-of-delivery/after_submit.ts', {
    '../trips/task_model': model,
    '../../offline/trip_state': projection,
    '../../offline/cache': { getCachedValue: async () => {
      if (state.failCache) throw Error('Snapshot unavailable');
      return state.trip ? { value: { trip: state.trip } } : null;
    } },
    '../../offline/outbox': { getTripOfflineOperations: async () => state.operations },
    './queue_evidence': { assertProofOwner: async scope => { state.checks += 1; if (scope !== state.scope) throw Error('Account changed'); } },
  });
  return { state, ...navigation };
}

test('a locally queued customer proof returns to Actions when a pickup remains', async () => {
  const f = fixture();
  f.state.operations = [{ operationId: 'PROOF', operationType: 'submit_pod', status: 'Pending', payload: { tripName: 'TRIP/A', stopName: 'STOP/B' } }];
  assert.equal(await f.afterProofSubmission('TRIP/A', 'STOP/B', 'site|driver'), '/trips/TRIP%2FA/transfers/STOP%2FB?completed=1');
  assert.equal(f.state.checks, 2);
});

test('finishing a pickup returns to Actions when a customer delivery remains', () => {
  const f = fixture();
  assert.equal(f.routeAfterProof(f.state.trip, 'STOP/B', 'PICKUP'), '/trips/TRIP%2FA/transfers/STOP%2FB?completed=1');
});

test('blocked work returns to the stop overview without bypassing its dependency', () => {
  const f = fixture();
  f.state.trip.stops[0].tasks[1].blocked_reason = 'Awaiting server confirmation';
  assert.equal(f.routeAfterProof(f.state.trip, 'STOP/B'), '/trips/TRIP%2FA/transfers/STOP%2FB?completed=1');
});

test('completed, cancelled and already queued work do not reopen a proof or skip into another stop', () => {
  const f = fixture();
  for (const status of ['Completed', 'Cancelled', 'Awaiting Sync']) {
    f.state.trip.stops[0].tasks[1].status = status;
    assert.equal(f.routeAfterProof(f.state.trip, 'STOP/B'), '/trips/TRIP%2FA');
  }
  f.state.trip.stops[0].tasks = [f.state.trip.stops[0].tasks[0]];
  assert.equal(f.routeAfterProof(f.state.trip, 'STOP/B'), '/trips/TRIP%2FA');
});

test('proofs needing attention go to Sync Center rather than encouraging another submission', () => {
  const f = fixture();
  f.state.trip.stops[0].tasks[0].status = 'Needs Attention';
  assert.equal(f.routeAfterProof(f.state.trip, 'STOP/B'), '/sync-center');
});

test('missing cached work does not turn a durable save into a submission failure', async () => {
  const f = fixture();
  f.state.failCache = true;
  assert.equal(await f.afterProofSubmission('TRIP/A', 'STOP/B', 'site|driver'), '/trips/TRIP%2FA');
});

test('post-submit navigation still rejects a changed account or locked workspace', async () => {
  const f = fixture();
  f.state.scope = 'another-site|driver';
  await assert.rejects(f.afterProofSubmission('TRIP/A', 'STOP/B', 'site|driver'), /Account changed/);
});
