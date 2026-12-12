const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const exportsObject = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/offline/sync_status.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, { exports: exportsObject });
const { syncStatus } = exportsObject;
const complete = { isResolved: true, isOffline: false, pendingCount: 0, downloadComplete: true, hasSession: true };

test('active transfers cannot claim Synced even with a previously complete download', () => {
  assert.equal(syncStatus({ ...complete, isDownloading: true }).label, 'Downloading…');
  assert.equal(syncStatus({ ...complete, isSyncing: true }).label, 'Syncing…');
  assert.equal(syncStatus({ ...complete, pendingCount: 2, isSyncing: true }).label, 'Syncing…');
  assert.equal(syncStatus({ ...complete, isDownloading: true, isOffline: true }).label, 'Offline');
});

test('activity is scoped to its owner and stays active until all overlapping tasks finish', () => {
  const activity = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/offline/sync_activity.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: activity });
  let updates = 0;
  const unsubscribe = activity.subscribeToSyncActivity(() => { updates += 1; });
  const first = activity.beginSyncActivity('site|driver', 'download');
  const second = activity.beginSyncActivity('site|driver', 'download');
  const upload = activity.beginSyncActivity('site|driver', 'upload');
  assert.equal(activity.getSyncActivity('other|driver').isDownloading, false);
  assert.equal(activity.getSyncActivity(null).isSyncing, false);
  first(); first();
  assert.equal(activity.getSyncActivity('site|driver').isDownloading, true);
  second();
  assert.equal(activity.getSyncActivity('site|driver').isDownloading, false);
  assert.equal(activity.getSyncActivity('site|driver').isSyncing, true);
  upload();
  assert.equal(activity.getSyncActivity('site|driver').isSyncing, false);
  assert.equal(updates, 6);
  unsubscribe();
  activity.beginSyncActivity('another|driver', 'download')();
  assert.equal(updates, 6);
});

test('download activity covers package persistence and clears on failure or cached reads', async () => {
  const activity = {};
  const compile = (name) => ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/offline', name), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(compile('sync_activity.ts'), { exports: activity });
  let finishPackage;
  let failPackage = false;
  let cached = false;
  const manifest = { assigned: { trips: [] }, delivery_notes: [], synced_at: 'now' };
  const dependencies = {
    '../auth/session': { getOfflineWork: async () => manifest },
    './sync_activity': activity,
    './cache': {
      getOfflineScope: async () => 'site|driver',
      setCachedValue: async () => {},
      getCachedValue: async () => ({ value: { data_complete: true } }),
    },
    './read_through': { readThroughCache: async (_namespace, _key, fetch) =>
      ({ data: cached ? manifest : await fetch(), source: cached ? 'cache' : 'server' }) },
    './work_package': { downloadTripPackage: async () => {
      if (failPackage) throw new Error('Storage unavailable');
      await new Promise((resolve) => { finishPackage = resolve; });
      return { data_complete: true };
    } },
  };
  const repository = {};
  vm.runInNewContext(compile('trip_repository.ts'), {
    exports: repository, require: (name) => dependencies[name] || {},
  });
  const download = repository.loadAssignedTrips('device', null, true);
  while (!finishPackage) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(activity.getSyncActivity('site|driver').isDownloading, true);
  finishPackage();
  await download;
  assert.equal(activity.getSyncActivity('site|driver').isDownloading, false);
  failPackage = true;
  await assert.rejects(repository.loadAssignedTrips('device', null, true), /Storage unavailable/);
  assert.equal(activity.getSyncActivity('site|driver').isDownloading, false);
  let updates = 0;
  activity.subscribeToSyncActivity(() => { updates += 1; });
  cached = true;
  await repository.loadAssignedTrips('device');
  assert.equal(updates, 0, 'reading local data must not advertise a server download');
});

test('offline connectivity takes precedence over queue and download status', () => {
  for (const downloadComplete of [true, false, null]) {
    const result = syncStatus({ ...complete, isOffline: true, pendingCount: 3, downloadComplete });
    assert.equal(result.label, 'Offline');
    assert.equal(result.tone, 'warning');
  }
});

test('incomplete or absent offline data never produces a green Synced label', () => {
  assert.equal(syncStatus({ ...complete, downloadComplete: false }).label, 'Incomplete');
  assert.equal(syncStatus({ ...complete, downloadComplete: null }).label, 'Not downloaded');
  assert.equal(syncStatus({ ...complete, pendingCount: 2, downloadComplete: false }).label, '2 pending');
});

test('failed additional options have their own warning rather than claiming missing deliveries', () => {
  assert.equal(syncStatus({ ...complete, actionIssueCount: 1 }).label, 'Check options');
  assert.equal(syncStatus({ ...complete, actionIssueCount: 1 }).tone, 'warning');
  assert.equal(syncStatus({ ...complete, actionIssueCount: 1, downloadComplete: false }).label, 'Incomplete');
  assert.equal(syncStatus({ ...complete, actionIssueCount: 0 }).label, 'Synced');
});

test('expired sign-in, storage failures and unresolved connectivity cannot claim success', () => {
  assert.equal(syncStatus({ ...complete, hasSession: false }).label, 'Sign in');
  assert.equal(syncStatus({ ...complete, readFailed: true }).label, 'Check sync');
  assert.equal(syncStatus({ ...complete, isResolved: false }).label, 'Checking…');
  assert.equal(syncStatus({ ...complete, hasSession: null }).label, 'Checking…');
});

test('Synced requires a known connection, server session, complete download and empty queue', () => {
  assert.equal(syncStatus(complete).label, 'Synced');
  assert.equal(syncStatus(complete).tone, 'success');
});

test('Home keeps download diagnostics in Sync Center rather than repeating a paragraph', () => {
  const home = fs.readFileSync(path.join(__dirname, '../src/app/(tabs)/dashboard.tsx'), 'utf8');
  const center = fs.readFileSync(path.join(__dirname, '../src/app/sync-center.tsx'), 'utf8');
  assert.doesNotMatch(home, /Some trip data is unavailable offline/);
  assert.match(home, /<SyncStatusPill/);
  assert.match(center, /Offline download incomplete/);
  assert.match(center, /issue.message/);
});
