const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');
const jsx = (type, props) => ({ type, props });
const native = Object.fromEntries(['Image', 'Pressable', 'RefreshControl', 'ScrollView', 'Text', 'TextInput', 'View', 'FlatList'].map((name) => [name, name]));
native.StyleSheet = { create: (value) => value };
function load(file, mocks, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { exports, URL, AbortController, ...globals, require: (name) => {
    assert.ok(name in mocks, 'Unexpected import (no editor/mutation dependencies): ' + name);
    return mocks[name];
  } });
  return exports;
}
function nodes(node) {
  if (!node || typeof node !== 'object') return [];
  return [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)];
}
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(setImmediate); };
const theme = load('src/shared/theme.ts', {});
const components = () => load('src/features/proof-of-delivery/history_components.tsx', {
  'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-native': native,
  '../../shared/theme': { colors: {} }, '../trips/components': { formatDateTime: (v) => v },
});

test('opaque proof keys encode once; search spans party/reference/trip/type/status', () => {
  const model = components();
  for (const key of ['operation:uuid', 'server:POD/a %20?#']) {
    assert.equal(decodeURIComponent(model.proofRoute(key).slice('/proofs/'.length)), key);
  }
  const proof = { party: 'Acme', reference: 'DN-5', tripName: 'TRIP-8', proofType: 'Pickup', status: 'Needs Attention' };
  assert.equal(model.matchesProof(proof, 'acme trip-8 pickup'), true);
  assert.equal(model.matchesProof(proof, 'other'), false);
  assert.equal(model.ProofStatus({ status: 'Awaiting Sync' }).props.children, 'Pending sync');
  assert.equal(model.ProofStatus({ status: 'Synced' }).props.children, 'Synced');
});

function detailModel(extra = {}) {
  return load('src/features/proof-of-delivery/detail_screen.tsx', {
    react: { useCallback: (fn) => fn, useEffect() {}, useState: () => [undefined, () => {}] },
    'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-native': native,
    '@expo/vector-icons': { Ionicons: 'Icon' },
    'expo-router': { router: { push: (route) => extra.routes?.push(route) } },
    'react-native-svg': { SvgXml: 'SvgXml' },
    'expo-status-bar': { StatusBar: 'StatusBar' },
    '../../auth/session': {}, '../../auth/offline_workspace': {}, '../../offline/cache': {},
    '../../offline/proof_history_repository': {}, '../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    '../../shared/theme': theme,
    '../trips/components': { ScreenHeader: 'Header', StateView: 'StateView', formatDateTime: value => value || '' },
    '../trips/task_components': { useTaskFonts: () => [true] },
    './submitted_evidence': { SubmittedEvidence: 'SubmittedEvidence' },
    './history_components': { ProofStatus: 'ProofStatus' },
    './use_proof_history': { useProofHistory: () => ({ data: extra.detail, loading: false, refresh() {} }) },
    ...extra.mocks,
  }, extra.globals);
}
const detail = (status) => ({ summary: { status, error: 'Review required' }, receiverName: 'Receiver',
  remarks: 'Notes', signatureSvg: '<svg/>', photos: [{ id: 'p', uri: 'file:///photo.jpg', caption: 'Local' }],
  evidence: [{ evidence_id: 's', image: '/private/files/a.jpg' }], legacyPhoto: '/private/files/legacy.jpg',
  items: [{ item_code: 'Milk', delivered_qty: 2, rejected_qty: 1, rejection_reason: 'Damaged' }] });

test('pending detail is text/SVG/local thumbnails only; synced uses server evidence and legacy photo', () => {
  const model = detailModel();
  for (const status of ['Awaiting Sync', 'Syncing', 'Synced', 'Needs Attention']) {
    const value = detail(status);
    const tree = nodes(model.ProofDetailContent({ detail: value }));
    assert.equal(tree.some((node) => node.type === 'TextInput'), false);
    assert.equal(tree.some((node) => node.type === 'SvgXml'), true);
    assert.equal(tree.some((node) => node.type === 'Image'), status !== 'Synced');
    const submitted = tree.find((node) => node.type === 'SubmittedEvidence');
    assert.equal(Boolean(submitted), status === 'Synced');
    if (submitted) assert.equal(submitted.props.legacyPhoto, value.legacyPhoto);
    assert.equal(tree.filter((node) => node.type === 'Pressable').length, status === 'Needs Attention' ? 1 : 0);
  }
});

test('Needs Attention only links Sync Center; acknowledgement does not claim server success', () => {
  const routes = [], value = detail('Needs Attention');
  const model = detailModel({ routes, detail: value });
  nodes(model.ProofDetailContent({ detail: value })).find((n) => n.type === 'Pressable').props.onPress();
  assert.deepEqual(routes, ['/sync-center']);
  const tree = nodes(model.default({ proofId: 'operation:one', saved: true }));
  assert.equal(tree.some((n) => n.props.children === 'Saved on phone'), false);
  assert.equal(tree.some((n) => /uploaded|sent|submitted successfully/i.test(String(n.props.children))), false);
});

test('proof details mirror POD quantity columns without editing, submit or outcome controls', () => {
  const model = detailModel(), value = detail('Synced');
  value.summary = { ...value.summary, party: 'Customer', reference: 'DN-1', tripName: 'TRIP', proofType: 'Delivery', savedAt: '2026-12-30' };
  value.items[0] = { ...value.items[0], ordered_qty: 3, uom: 'Pcs' };
  value.receiverPhone = '0700000000';
  const tree = nodes(model.ProofDetailContent({ detail: value }));
  const texts = tree.filter(node => node.type === 'Text').map(node => [node.props.children].flat(Infinity).join(''));
  assert.ok(texts.includes('Customer'));
  assert.ok(texts.includes('DN-1'));
  assert.ok(texts.includes('Accepted · Pcs'));
  assert.ok(texts.includes('Rejected · Pcs'));
  assert.ok(texts.includes('2'));
  assert.ok(texts.includes('1'));
  assert.ok(texts.includes('Receiver name'));
  assert.ok(texts.includes('0700000000'));
  assert.equal(tree.filter(node => node.type === 'TextInput' || node.type === 'Pressable').length, 0);
  assert.ok(!texts.some(text => /Accept all|Reject all|Submit|Saving proof/.test(text)));
  const signature = tree.find(node => node.type === 'SvgXml');
  assert.equal(signature.props.height, 96);
  assert.equal(tree.find(node => node.type === 'SubmittedEvidence').props.showTitle, false);
});

test('pickup review shows collected and uncollected quantities without calling them rejected', () => {
  const model = detailModel(), value = detail('Awaiting Sync');
  value.summary.proofType = 'Return Pickup';
  value.items = [{ item_code: 'MILK', uom: 'Pcs', ordered_qty: 5, delivered_qty: 3, rejected_qty: 0 }];
  const tree = nodes(model.ProofDetailContent({ detail: value }));
  const texts = tree.filter(node => node.type === 'Text').map(node => [node.props.children].flat(Infinity).join(''));
  assert.ok(texts.includes('Collected · Pcs'));
  assert.ok(texts.includes('Uncollected · Pcs'));
  assert.ok(texts.includes('3'));
  assert.ok(texts.includes('2'));
  assert.ok(!texts.some(text => /^Rejected/.test(text)));
  assert.ok(tree.some(node => node.props.title === 'Released by'));
});

test('missing quantities stay unknown, and a synced proof never keeps the old save confirmation', () => {
  const model = detailModel({ detail: detail('Synced') }), value = detail('Synced');
  value.items = [{ item_code: 'MILK' }];
  const tree = nodes(model.ProofDetailContent({ detail: value }));
  assert.equal(tree.filter(node => node.type === 'Text' && node.props.children === '—').length, 2);
  const screen = nodes(model.default({ proofId: 'server:POD', saved: true }));
  assert.equal(screen.some(node => node.props.children === 'Saved on phone'), false);
});

test('proof quantity colours distinguish accepted, rejected and uncollected without treating zero as an exception', () => {
  const model = detailModel();
  const backgrounds = tree => tree.filter(node => node.type === 'View' && Array.isArray(node.props.style) && node.props.style[0]?.flex === 1)
    .map(node => Object.assign({}, ...node.props.style.filter(Boolean)).backgroundColor);
  const value = detail('Synced');
  value.summary.proofType = 'Delivery';
  let tree = nodes(model.ProofDetailContent({ detail: value }));
  assert.ok(backgrounds(tree).includes(theme.colors.successSoft));
  assert.ok(backgrounds(tree).includes(theme.colors.dangerSoft));
  value.items[0].rejected_qty = 0;
  tree = nodes(model.ProofDetailContent({ detail: value }));
  assert.ok(!backgrounds(tree).includes(theme.colors.dangerSoft));
  value.summary.proofType = 'Return Pickup';
  value.items[0].ordered_qty = 3;
  tree = nodes(model.ProofDetailContent({ detail: value }));
  assert.ok(backgrounds(tree).includes(theme.colors.warningSoft));
  assert.ok(!backgrounds(tree).includes(theme.colors.dangerSoft));
  value.items = [{ item_code: 'UNKNOWN' }];
  tree = nodes(model.ProofDetailContent({ detail: value }));
  assert.ok(!backgrounds(tree).includes(theme.colors.successSoft));
  assert.ok(!backgrounds(tree).includes(theme.colors.warningSoft));
});

test('main navigation has only Home and Profile, not a separate proof workflow', () => {
  const routes = [];
  const model = load('src/shared/mobile_tab_bar.tsx', {
    'expo-router': { router: { navigate: (route) => routes.push(route) }, usePathname: () => '/profile' },
    '@expo/vector-icons': { Ionicons: 'Icon' }, 'react-native': native,
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' }, 'react/jsx-runtime': { jsx, jsxs: jsx },
    './theme': { colors: {} },
  });
  const tree = nodes(model.MobileTabBar()), tabs = tree.filter((n) => n.type === 'Pressable');
  assert.deepEqual(tree.filter((n) => n.type === 'Text').map((n) => n.props.children), ['Home', 'Profile']);
  assert.equal(tabs[1].props.accessibilityState.selected, true);
  tabs[1].props.onPress(); assert.deepEqual(routes, ['/profile']);
});

test('stop proof review isolates delivery, pickup, trip and stop; pending proof wins over server fallback', () => {
  let key;
  const routes = [];
  const model = load('src/features/proof-of-delivery/stop_proof_link.tsx', {
    react: { useCallback: (fn) => fn },
    'expo-router': { router: { push: (route) => routes.push(route) } },
    'react-native': native,
    '../../offline/proof_history_repository': {},
    '../../shared/theme': { colors: {} },
    './history_components': { proofRoute: (value) => '/proofs/' + encodeURIComponent(value) },
    './use_proof_history': { useProofHistory: () => ({ data: key }) },
    'react/jsx-runtime': { jsx, jsxs: jsx },
  });
  const proofs = [
    { key: 'wrong-trip', tripName: 'OTHER', stopName: 'STOP' },
    { key: 'wrong-stop', tripName: 'TRIP', stopName: 'OTHER' },
    { key: 'pickup', tripName: 'TRIP', stopName: 'STOP', taskName: 'PICKUP' },
    { key: 'operation:local', tripName: 'TRIP', stopName: 'STOP' },
  ];
  assert.equal(model.stopProofKey(proofs, 'TRIP', 'STOP', undefined, 'POD'), 'operation:local');
  assert.equal(model.stopProofKey(proofs, 'TRIP', 'STOP', 'PICKUP'), 'pickup');
  assert.equal(model.stopProofKey(proofs, 'TRIP', 'STOP', 'MISSING'), undefined);
  assert.equal(model.stopProofKey([], 'TRIP', 'STOP', undefined, 'POD'), 'server:POD');
  assert.equal(model.StopProofLink({ tripName: 'TRIP', stopName: 'STOP' }), null);
  key = 'operation:local';
  const tree = nodes(model.StopProofLink({ tripName: 'TRIP', stopName: 'STOP' }));
  tree.find((node) => node.type === 'Pressable').props.onPress();
  assert.deepEqual(routes, ['/proofs/operation%3Alocal']);
});

function historyHarness({ offline = false, loader } = {}) {
  let state, focus, session, workspace, poll, app, scope = 'site|driver', cleared = false;
  const calls = [];
  const model = load('src/features/proof-of-delivery/use_proof_history.ts', {
    react: { useCallback: (fn) => fn, useRef: (v) => ({ current: v }), useState: (v) => [state ?? v, (next) => { state = typeof next === 'function' ? next(state) : next; }] },
    'react-native': { AppState: { currentState: 'active', addEventListener: (_, fn) => { app = fn; return { remove() {} }; } } },
    'expo-router': { useFocusEffect: (fn) => { focus = fn; } },
    '../../auth/session': { subscribeToSessionChange: (fn) => { session = fn; return () => {}; } },
    '../../auth/offline_workspace': { subscribeToOfflineWorkspace: (fn) => { workspace = fn; return () => {}; } },
    '../../offline/cache': { getOfflineScope: async () => scope },
    '../../offline/connectivity': { useConnectivity: () => ({ isResolved: true, isOffline: offline }) },
  }, { setInterval: (fn) => { poll = fn; return 1; }, clearInterval: () => { cleared = true; } });
  const result = model.useProofHistory('proofs', async (...args) => { calls.push(args); return loader ? loader(...args) : { proofs: ['safe'] }; });
  const cleanup = focus();
  return { result, calls, cleanup, get state() { return state; }, get cleared() { return cleared; },
    session: () => session(), workspace: () => workspace(), poll: () => poll(), app: (v) => app(v), scope: (v) => { scope = v; } };
}

test('cache result appears before server refresh; focus cleanup stops polling/publication', async () => {
  let release;
  const ui = historyHarness({ loader: (refresh) => refresh ? new Promise((resolve) => { release = resolve; }) : { proofs: ['cached'] } });
  await settle(); assert.equal(ui.state.data.proofs[0], 'cached');
  assert.equal(ui.calls[0][0], false); assert.equal(ui.calls[1][0], true);
  ui.cleanup(); release({ proofs: ['late'] }); await settle();
  assert.equal(ui.state.data, undefined); assert.equal(ui.cleared, true);
  ui.poll(); await settle(); assert.equal(ui.calls.length, 2);
});

test('offline reads never request refresh/append; session switch and workspace lock blank old data', async () => {
  const ui = historyHarness({ offline: true });
  await settle(); assert.equal(ui.calls.length, 1); assert.equal(ui.calls[0][0], false);
  ui.result.loadMore(); await settle(); assert.equal(ui.calls.length, 1);
  ui.scope(null); ui.workspace(); assert.equal(ui.state.data, undefined);
  await settle(); assert.equal(ui.state.data, undefined);
  ui.scope('site|new-driver'); ui.session(); await settle();
  assert.equal(ui.state.data.proofs[0], 'safe'); ui.cleanup();
});

test('scope changing mid-load rejects stale driver data, even without subscription event', async () => {
  let release;
  const ui = historyHarness({ loader: () => new Promise((resolve) => { release = resolve; }) });
  await settle(); ui.scope('other-site|other-driver'); release({ proofs: ['private-old'] });
  await settle(); assert.equal(ui.state.data, undefined); ui.cleanup();
});

test('private source helper refuses foreign origins, public files and non-web schemes', () => {
  const model = load('src/features/proof-of-delivery/submitted_evidence.tsx', {
    react: {}, 'react/jsx-runtime': {}, 'react-native': {}, '../../auth/session': {}, '../../offline/cache': {}, '../requests/components': {},
  });
  for (const url of ['https://evil.example/private/files/s.svg', '//evil.example/private/files/s.svg', 'file:///a', '/files/public.svg']) {
    assert.equal(model.serverEvidenceSource(url, 'https://site.example', 'secret'), null);
  }
  assert.equal(model.serverEvidenceSource('/private/files/s.svg', 'https://site.example', 'secret').headers.Cookie, 'sid=secret');
});
