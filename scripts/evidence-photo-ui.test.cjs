const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

function load(filename, mocks) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', filename), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { exports, URL, require: (name) => {
    if (!(name in mocks)) throw new Error('Missing mock ' + name);
    return mocks[name];
  } });
  return exports;
}

function pickerHarness(initial = []) {
  let slots = [], cursor = 0, effects = [], cleanups = [], props, tree, calls = [], changes = [], deleted = [], seq = 0;
  const menus = [];
  let result = { canceled: false, assets: [{ uri: 'a' }, { uri: 'b' }, { uri: 'c' }] };
  let prepare = async (asset, source) => ({ id: 'uuid-' + (++seq), uri: 'cache://' + asset.uri, filename: 'photo.jpg', source });
  const react = {
    useRef(value) { const key = cursor++; return slots[key] ||= { current: value }; },
    useState(value) { const key = cursor++; if (!(key in slots)) slots[key] = typeof value === 'function' ? value() : value; return [slots[key], (v) => { slots[key] = v; }]; },
    useEffect(callback, deps) {
      const key = cursor++;
      const previous = slots[key];
      if (!previous || deps.some((dep, i) => dep !== previous[i])) effects.push(() => { const cleanup = callback(); if (cleanup) cleanups.push(cleanup); });
      slots[key] = deps;
    },
  };
  const jsx = (type, props) => ({ type, props });
  const { EvidencePhotoPicker } = load('src/features/evidence/photo_picker.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { ...Object.fromEntries(['Image', 'Pressable', 'ScrollView', 'Text', 'TextInput', 'View'].map((name) => [name, name])), Alert: { alert: (...args) => menus.push(args) }, Keyboard: { dismiss() {} } },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    '../../shared/theme': { colors: {} },
    'expo-file-system': { File: class { constructor(uri) { this.uri = uri; this.exists = true; } delete() { deleted.push(this.uri); } } },
    'expo-image-picker': {
      requestCameraPermissionsAsync: async () => ({ granted: true }),
      launchImageLibraryAsync: async (options) => { calls.push(options); return result; },
      launchCameraAsync: async (options) => { calls.push(options); return result; },
    },
    './types': { MAX_EVIDENCE_PHOTOS: 10 },
    '../requests/incident_evidence': { prepareIncidentPhoto: (...args) => prepare(...args) },
    '../requests/components': { requestStyles: {} },
  });
  props = { photos: initial, onChange: (value) => { changes.push(value); props.photos = value; }, onBusyChange() {}, onError: (message) => { throw new Error(message); } };
  function render(update = {}) { props = { ...props, ...update }; cursor = 0; tree = EvidencePhotoPicker(props); const pending = effects; effects = []; pending.forEach((effect) => effect()); return tree; }
  function nodes(node) {
    if (arguments.length === 0) node = tree;
    if (!node || typeof node !== 'object') return [];
    return [node, ...[node.props?.children].flat(Infinity).flatMap((child) => nodes(child))];
  }
  function button(label) { return nodes().find((node) => node.type === 'Pressable' && (node.props.accessibilityLabel === label || nodes(node).some((child) => child.type === 'Text' && child.props.children === label))); }
  render();
  return { render, button, changes, calls, deleted, nodes, menus,
    setResult(value) { result = value; }, setPrepare(value) { prepare = value; },
    unmount() { cleanups.forEach((fn) => fn()); },
  };
}
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(setImmediate); };
const photos = (count) => Array.from({ length: count }, (_, i) => ({ id: '' + i, uri: 'queued://' + i, filename: 'saved.jpg', source: 'Unknown' }));

test('compact photo attachment opens camera/gallery choices without launching either until selected', async () => {
  const h = pickerHarness();
  h.render({ compact: true });
  assert.equal(h.button('Take photo'), undefined);
  h.button('Attach photos').props.onPress();
  assert.equal(h.calls.length, 0);
  assert.deepEqual(Array.from(h.menus[0][2], choice => choice.text), ['Cancel', 'Take photo', 'Choose photos']);
  h.menus[0][2][2].onPress();
  await settle();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].allowsMultipleSelection, true);
  h.render({ photos: photos(10) });
  assert.equal(h.button('Attach photos').props.disabled, true);
});

test('gallery batches only remaining slots and cap disables both entry points', async () => {
  const ui = pickerHarness(photos(8));
  ui.button('Choose from gallery').props.onPress();
  await settle(); ui.render();
  assert.equal(ui.calls[0].allowsMultipleSelection, true);
  assert.equal(ui.calls[0].selectionLimit, 2);
  assert.equal(ui.changes[0].length, 10);
  assert.equal(ui.changes[0][8].source, 'Gallery');
  assert.equal(ui.button('Choose from gallery').props.disabled, true);
  assert.equal(ui.button('Take photo').props.disabled, true);
  ui.button('Choose from gallery').props.onPress();
  await settle();
  assert.equal(ui.calls.length, 1);
});

test('gallery cancellation leaves photos unchanged and busy state clears', async () => {
  const ui = pickerHarness(photos(1));
  ui.setResult({ canceled: true, assets: null });
  ui.button('Choose from gallery').props.onPress();
  await settle(); ui.render();
  assert.equal(ui.changes.length, 0);
  assert.equal(ui.deleted.length, 0);
  assert.equal(ui.button('Choose from gallery').props.disabled, false);
});

test('queued review has no add/remove controls and captions cannot mutate', () => {
  const ui = pickerHarness(photos(2));
  ui.render({ disabled: true });
  assert.equal(ui.button('Take photo'), undefined);
  assert.equal(ui.button('Choose from gallery'), undefined);
  assert.equal(ui.button('Remove photo 1'), undefined);
  const caption = ui.nodes().find((node) => node.type === 'TextInput');
  assert.equal(caption.props.editable, false);
  caption.props.onChangeText('must not change');
  ui.unmount();
  assert.equal(ui.changes.length, 0);
  assert.equal(ui.deleted.length, 0);
});

test('pending picker result is discarded if screen becomes immutable', async () => {
  const ui = pickerHarness();
  let release;
  ui.setPrepare((asset, source) => new Promise((resolve) => { release = () => resolve({ id: 'uuid', uri: 'cache://new', filename: 'photo.jpg', source }); }));
  ui.setResult({ canceled: false, assets: [{ uri: 'a' }] });
  ui.button('Choose from gallery').props.onPress();
  await settle();
  ui.render({ disabled: true });
  release();
  await settle();
  assert.equal(ui.changes.length, 0);
  assert.deepEqual(ui.deleted, ['cache://new']);
});

test('removing queued-origin previews never deletes queue-owned files', () => {
  const ui = pickerHarness(photos(1));
  ui.button('Remove photo 1').props.onPress();
  assert.equal(ui.changes[0].length, 0);
  assert.equal(ui.deleted.length, 0);
});

function queueHarness({ fail = false, changeOwner = false, existing = false } = {}) {
  let scope = 'site|driver', copies = 0, removes = [], enqueues = 0;
  const saved = photos(1);
  const model = load('src/features/proof-of-delivery/queue_evidence.ts', {
    '../../offline/cache': { getOfflineScope: async () => scope },
    '../../offline/evidence': { persistEvidencePhotos: async () => { copies++; if (changeOwner) scope = 'other|driver'; return saved; }, removeEvidencePhotos: (photos) => removes.push(photos) },
    '../../offline/outbox': { getActiveOfflineOperation: async () => existing ? { operationId: 'queued' } : null, enqueueOfflineOperation: async () => { enqueues++; if (fail) throw new Error('disk full'); return 'new'; } },
  });
  return { ...model, stats: () => ({ copies, removes, enqueues }) };
}
test('enqueue failure cleans document copies; accepted queues retain them', async () => {
  const failed = queueHarness({ fail: true });
  await assert.rejects(failed.queueProofEvidence('pod', 'stop', 'site|driver', photos(1), (evidencePhotos) => ({ evidencePhotos })), /disk full/);
  assert.equal(failed.stats().removes.length, 1);
  const success = queueHarness();
  assert.equal(await success.queueProofEvidence('pod', 'stop', 'site|driver', photos(1), (evidencePhotos) => ({ evidencePhotos })), 'new');
  assert.equal(success.stats().removes.length, 0);
});
test('owner change during copies cleans up and never enqueues', async () => {
  const model = queueHarness({ changeOwner: true });
  await assert.rejects(model.queueProofEvidence('pod', 'stop', 'site|driver', photos(1), () => ({})), /account changed/);
  assert.equal(model.stats().enqueues, 0);
  assert.equal(model.stats().removes.length, 1);
});
test('queue guard and simultaneous submits do not create duplicate local copies', async () => {
  const existing = queueHarness({ existing: true });
  assert.equal(await existing.queueProofEvidence('pod', 'stop', 'site|driver', photos(1), () => ({})), 'queued');
  assert.equal(existing.stats().copies, 0);
  const model = queueHarness();
  const first = model.queueProofEvidence('pod', 'stop', 'site|driver', photos(1), () => ({}));
  const second = model.queueProofEvidence('pod', 'stop', 'site|driver', photos(1), () => ({}));
  assert.equal(first, second);
  await first;
  assert.equal(model.stats().copies, 1);
});
test('submitted private evidence uses same-site auth and rejects foreign URLs', () => {
  const model = load('src/features/proof-of-delivery/submitted_evidence.tsx', {
    react: {}, 'react/jsx-runtime': {}, 'react-native': {}, '../../auth/session': {}, '../../offline/cache': {}, '../requests/components': {},
  });
  const source = model.serverEvidenceSource('/private/files/proof.jpg', 'https://transport.example', 'secret');
  assert.equal(source.uri, 'https://transport.example/private/files/proof.jpg');
  assert.equal(source.headers.Cookie, 'sid=secret');
  assert.equal(model.serverEvidenceSource('https://foreign.example/private/files/proof.jpg', 'https://transport.example', 'secret'), null);
  assert.equal(model.serverEvidenceSource('//foreign.example/files/proof.jpg', 'https://transport.example', 'secret'), null);
  assert.equal(model.serverEvidenceSource('/api/method/unsafe', 'https://transport.example', 'secret'), null);
  assert.equal(model.serverEvidenceSource('/files/public.jpg', 'https://transport.example', 'secret'), null);
});

test('completed incident review uses server evidence, never deleted local queue URIs', () => {
  const jsx = (type, props) => ({ type, props });
  const model = load('src/features/requests/incident_photo.tsx', {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '../evidence/photo_picker': { EvidencePhotoPicker: 'LocalPicker' },
    '../proof-of-delivery/submitted_evidence': { SubmittedEvidence: 'ServerEvidence' },
  });
  const evidence = [{ evidence_id: 'id', image: '/private/files/accepted.jpg' }];
  const completed = model.IncidentEvidenceReview({ status: 'Completed', photos: photos(1), serverEvidence: evidence });
  assert.equal(completed.type, 'ServerEvidence');
  assert.equal(completed.props.evidence, evidence);
  assert.equal(completed.props.photos, undefined);
  const pending = model.IncidentEvidenceReview({ status: 'Pending', photos: photos(1) });
  assert.equal(pending.type, 'LocalPicker');
  assert.equal(pending.props.disabled, true);
});

test('queued POD locks quantities, remarks, signatures and all action controls', async () => {
  const jsx = (type, props) => ({ type, props });
  const native = Object.fromEntries(['ActivityIndicator', 'KeyboardAvoidingView', 'Modal', 'Pressable', 'ScrollView', 'Text', 'TextInput', 'View'].map((name) => [name, name]));
  let submitted = 0;
  const model = load('src/features/proof-of-delivery/pod_form.tsx', {
    react: { useState: (value) => [typeof value === 'function' ? value() : value, () => {}], useRef: (value) => ({ current: value }), useEffect: () => {} },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { ...native, Platform: { OS: 'android' }, Keyboard: { dismiss() {} }, StyleSheet: { create: (value) => value } },
    '../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    'react-native-safe-area-context': { SafeAreaProvider: 'SafeAreaProvider' },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    'expo-status-bar': { StatusBar: 'StatusBar' },
    'react-native-svg': { SvgXml: 'SvgXml' },
    '../requests/components': { FieldError: 'FieldError', TaskErrorBanner: 'Banner' },
    '../trips/components': { ScreenHeader: 'Header', Section: 'Section' },
    '../trips/task_components': { useTaskFonts: () => [true] },
    './signature_pad': { SignaturePad: 'SignaturePad' },
    './form_model': { rejectedQuantity: (item) => item.planned - Number(item.accepted), validatePODForm: () => ({}), CUSTOMER_GOODS_LOCATIONS: [] },
    '../../offline/evidence': { normalizeEvidencePhotos: (value) => value || [] },
    '../evidence/photo_picker': { EvidencePhotoPicker: 'PhotoPicker' },
    '../../shared/theme': { colors: {}, radius: {}, spacing: {} },
    '../../shared/use_keyboard_scroll': { useKeyboardScroll: () => ({}) },
  });
  const tree = model.PODForm({
    initial: { mode: 'customer', party: 'Customer', reference: 'DN', rejectionReasons: [], receivedBy: 'Receiver', phone: '', remarks: 'Saved', items: [{ id: 'one', itemCode: 'milk', planned: 1, accepted: '1', uom: 'Pcs' }] },
    initialPhotos: photos(1), initialSignature: '<svg/>', queuedStatus: 'Failed', onSubmit: async () => { submitted++; },
  });
  function nodes(node) { if (!node || typeof node !== 'object') return []; return [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)]; }
  const all = nodes(tree);
  const actions = all.filter((node) => node.type === 'Pressable');
  assert.ok(actions.length >= 3);
  assert.ok(actions.every((node) => node.props.disabled === true));
  assert.ok(all.filter((node) => node.type === 'TextInput').every((node) => node.props.editable === false));
  assert.equal(all.some((node) => node.type === 'SignaturePad'), false);
  assert.equal(all.find((node) => node.type === 'PhotoPicker').props.disabled, true);
  actions.at(-1).props.onPress();
  await settle();
  assert.equal(submitted, 0);
});

test('legacy submitted photo adds one display-only Unknown row without duplicating evidence', () => {
  const model = load('src/features/proof-of-delivery/submitted_evidence.tsx', {
    react: {}, 'react/jsx-runtime': {}, 'react-native': {}, '../../auth/session': {}, '../../offline/cache': {}, '../requests/components': {},
  });
  const evidence = [{ evidence_id: 'existing', image: '/private/files/current.jpg' }];
  assert.equal(model.submittedEvidenceRows(evidence, evidence[0].image), evidence);
  const rows = model.submittedEvidenceRows(evidence, '/private/files/legacy.jpg');
  assert.equal(rows.length, 2);
  assert.equal(rows[1].evidence_id, 'legacy-evidence-photo');
  assert.equal(rows[1].source, 'Unknown');
  assert.equal(evidence.length, 1);
  assert.equal(model.submittedEvidenceRows([], '/private/files/legacy.jpg').length, 1);
});

test('session change cancels partial preview authorization and clears already loaded captions/images', async () => {
  let state, effect, sessionChange, releaseScope;
  let deferred = false;
  const jsx = (type, props) => ({ type, props });
  const model = load('src/features/proof-of-delivery/submitted_evidence.tsx', {
    react: { useState: () => [state, (value) => { state = value; }], useEffect: (callback) => { effect = callback; } },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { Image: 'Image', ScrollView: 'ScrollView', Text: 'Text', View: 'View' },
    '../../auth/session': {
      getSession: async () => ({ siteUrl: 'https://transport.example', user: 'driver', sid: 'private' }),
      subscribeToSessionChange: (listener) => { sessionChange = listener; return () => {}; },
    },
    '../../offline/cache': { getOfflineScope: async () => deferred ? new Promise((resolve) => { releaseScope = resolve; }) : 'https://transport.example|driver' },
    '../requests/components': { requestStyles: {} },
  });
  const evidence = [{ evidence_id: 'new', image: 'https://transport.example/private/files/photo.jpg', caption: 'Private caption' }];
  const props = { evidence, legacyPhoto: '/private/files/photo.jpg' };
  model.SubmittedEvidence(props);
  const cleanup = effect();
  await settle();
  assert.equal(state.sources.length, 1); // resolved relative/absolute duplicate
  assert.equal(state.sources[0].caption, 'Private caption');
  // New document props cannot briefly render the previous document's images.
  const replacement = model.SubmittedEvidence({ evidence: [], legacyPhoto: '/private/files/other.jpg' });
  function nodes(node) { if (!node || typeof node !== 'object') return []; return [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)]; }
  assert.equal(nodes(replacement).some((node) => node.type === 'Image'), false);
  sessionChange(null);
  assert.equal(state, undefined);
  cleanup();
  // A sign-out/account switch between session and scope awaits cannot repopulate state.
  deferred = true;
  model.SubmittedEvidence(props);
  const pendingCleanup = effect();
  await settle();
  sessionChange(null);
  releaseScope('https://transport.example|driver');
  await settle();
  assert.equal(state, undefined);
  pendingCleanup();
});
