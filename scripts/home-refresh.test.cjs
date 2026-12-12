const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function fixture() {
  const exports = {};
  const timers = new Map();
  let nextTimer = 0;
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/offline/home_refresh.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports,
    setInterval: (callback) => { timers.set(++nextTimer, callback); return nextTimer; },
    clearInterval: (id) => timers.delete(id),
  });
  return { watch: exports.watchAssignedTrips, timers };
}

test('reconnecting retries the download immediately without waiting for the 30-second timer', async () => {
  const { watch, timers } = fixture();
  const calls = [];
  const load = async (refresh = false) => { calls.push(refresh); return refresh ? 'server' : 'cache'; };
  const stopOffline = watch(load, false);
  await new Promise(setImmediate);
  assert.deepEqual(calls, [false]);
  assert.equal(timers.size, 0);
  stopOffline();
  const stopOnline = watch(load, true);
  await new Promise(setImmediate);
  assert.deepEqual(calls, [false, false, true]);
  assert.equal(timers.size, 1);
  [...timers.values()][0]();
  await new Promise(setImmediate);
  assert.equal(calls.at(-1), true);
  stopOnline();
  assert.equal(timers.size, 0);
});

test('losing focus or connectivity cancels a scheduled cache-to-server follow-up', async () => {
  const { watch, timers } = fixture();
  let resolveCache;
  let serverCalls = 0;
  const stop = watch((refresh) => {
    if (refresh) { serverCalls += 1; return Promise.resolve('server'); }
    return new Promise((resolve) => { resolveCache = resolve; });
  }, true);
  stop();
  resolveCache('cache');
  await new Promise(setImmediate);
  assert.equal(serverCalls, 0);
  assert.equal(timers.size, 0);
});

test('an initial server response does not trigger a duplicate immediate download', async () => {
  const { watch } = fixture();
  let calls = 0;
  const stop = watch(async () => { calls += 1; return 'server'; }, true);
  await new Promise(setImmediate);
  assert.equal(calls, 1);
  stop();
});
