const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const jsx = (type, props) => ({ type, props });
const native = Object.fromEntries(['ActivityIndicator', 'Image', 'KeyboardAvoidingView', 'Modal', 'Pressable', 'RefreshControl', 'ScrollView', 'Text', 'TextInput', 'View'].map(name => [name, name]));
native.StyleSheet = { create: value => value };
function load(file, dependencies) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, Error, require: name => {
    if (name.endsWith('.png')) return name;
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
    return dependencies[name];
  } });
  return exports;
}
const theme = load('src/shared/theme.ts', {});
const expenseAmount = load('src/features/requests/expense_amount.ts', {});

test('expense amount formats keystrokes locally and immediately reports raw decimals without timers', async () => {
  const h = harness(), changes = [];
  const { ExpenseAmountInput } = load('src/features/requests/expense_amount_input.tsx', {
    ...h.dependencies, '../../shared/theme': theme, './expense_amount': expenseAmount,
  });
  const screen = () => ExpenseAmountInput({ amount: '', label: 'Amount', onAmount: value => changes.push(value) });
  for (const [typed, expected, raw] of [['1000', '1,000', '1000'], ['1,000.', '1,000.', '1000.'], ['1,000.25', '1,000.25', '1000.25'], ['', '', '']]) {
    let nodes = await h.render(screen);
    nodes.find(node => node.type === 'TextInput').props.onChangeText(typed);
    assert.equal(changes.at(-1), raw, 'confirmation can read the latest edit without waiting for blur or debounce');
    nodes = await h.render(screen);
    assert.equal(nodes.find(node => node.type === 'TextInput').props.value, expected);
  }
});
function harness() {
  const slots = [], effects = [], routes = [];
  let cursor = 0;
  const router = { push: route => routes.push(route), replace: route => routes.push(route), back: () => routes.push('back') };
  function effect(callback, deps) {
    const index = cursor++, previous = slots[index];
    if (!previous || deps.some((value, i) => value !== previous.deps[i])) {
      previous?.cleanup?.();
      const entry = { deps };
      slots[index] = entry;
      effects.push(() => { entry.cleanup = callback(); });
    }
  }
  const react = {
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial; return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; },
    useEffect: effect,
    useRef(initial) { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index]; },
    useCallback(callback, deps) {
      const index = cursor++, previous = slots[index];
      if (!previous || deps.some((value, i) => value !== previous.deps[i])) slots[index] = { deps, callback };
      return slots[index].callback;
    },
  };
  const dependencies = {
    react,
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'react-native': native,
    'expo-router': { useRouter: () => router, useFocusEffect: callback => effect(callback, [callback]), useLocalSearchParams: () => ({ tripName: 'TRIP/A' }) },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    '@expo-google-fonts/inter': { useFonts: () => [true] },
    'expo-status-bar': { StatusBar: 'StatusBar' },
    'react-native-safe-area-context': { SafeAreaProvider: 'SafeAreaProvider' },
    '../../../offline/use_trip_work_refresh': { useTripWorkRefresh: callback => effect(() => { void callback(); }, [callback]) },
    '../../../../../offline/use_trip_work_refresh': { useTripWorkRefresh: callback => effect(() => { void callback(); }, [callback]) },
  };
  const components = load('src/features/trips/components.tsx', {
    ...dependencies, 'react-native-svg': { default: 'Svg', Path: 'Path' },
    '../../offline/components': { ConnectivityBadge: 'ConnectivityBadge' }, '../../shared/theme': theme,
  });
  function nodes(value) {
    if (Array.isArray(value)) return value.flatMap(nodes);
    if (!value || typeof value !== 'object') return [];
    if (value.type === 'Modal' && !value.props.visible) return [];
    if (typeof value.type === 'function') return nodes(value.type(value.props));
    return [value, ...nodes(value.props?.children)];
  }
  async function render(screen) {
    cursor = 0;
    let result = screen();
    while (effects.length) effects.shift()();
    for (let i = 0; i < 3; i++) await new Promise(setImmediate);
    cursor = 0;
    result = screen();
    return nodes(result);
  }
  return { dependencies, components, render, routes };
}
const trip = (name, status = 'Scheduled') => ({ name, status, vehicle: 'KDT 900Y', stop_count: 3, completed_stop_count: 1, stops: [] });
async function dashboard({ trips = [], offline = false, error = '', linked = true } = {}) {
  const h = harness();
  const state = { trips, error, linked, calls: [], watchers: [] };
  const screen = load('src/app/(tabs)/dashboard.tsx', {
    ...h.dependencies,
    '../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    '../../features/trips/components': h.components,
    '../../features/trips/trip_search': load('src/features/trips/trip_search.ts', {}),
    '../../offline/components': { SyncStatusPill: 'SyncStatusPill' },
    '../../offline/use_trip_work_refresh': { useTripWorkRefresh: callback => h.dependencies.react.useEffect(() => { state.watchers.push(!offline); void callback(); }, [callback]) },
    '../../offline/trip_repository': { loadAssignedTrips: async (...args) => {
      state.calls.push(args);
      if (state.error) throw Error(state.error);
      return { source: offline ? 'cache' : 'server', data: { linked: state.linked, driver: { full_name: 'Jane' }, trips: state.trips } };
    } },
    '../../shared/theme': theme,
    '../../storage/onboarding': { getOnboardingRecord: async () => ({ installationId: 'INSTALL', deviceIdentifier: 'PHONE' }) },
  }).default;
  return { ...h, state, render: () => h.render(screen) };
}
const text = nodes => nodes.filter(node => node.type === 'Text').map(node => node.props.children).flat().join(' ');

test('shared request screens support pull refresh without remounting form content or duplicate requests', async () => {
  const h = harness();
  let calls = 0, finish;
  const components = load('src/features/requests/components.tsx', {
    ...h.dependencies,
    'react-native': { ...native, Platform: { OS: 'android' }, RefreshControl: 'RefreshControl' },
    '../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    '../trips/components': { ScreenHeader: 'Header', StateView: 'StateView' },
    '../../shared/theme': theme,
  });
  const props = { title: 'Request', children: jsx('Text', { children: 'Draft preserved' }), footer: jsx('Text', { children: 'Pinned action' }), onRefresh: () => { calls++; return new Promise(resolve => { finish = resolve; }); } };
  const render = () => h.render(() => components.RequestScreen(props));
  let nodes = await render();
  const keyboardLayout = nodes.find(node => node.type === 'KeyboardAvoidingView');
  assert.equal(keyboardLayout.props.children[0].type, 'ScrollView');
  assert.equal(keyboardLayout.props.children[1].props.children.props.children, 'Pinned action');
  const primaryAction = components.SubmitButton({ label: 'Submit', pinned: true, onPress() {} });
  assert.equal(primaryAction.props.style[1].backgroundColor, theme.colors.primary);
  assert.equal(primaryAction.props.style[1].marginTop, 0);
  const refresh = nodes.find(node => node.type === 'ScrollView').props.refreshControl.props.onRefresh;
  refresh(); refresh();
  nodes = await render();
  assert.equal(calls, 1);
  assert.equal(nodes.find(node => node.type === 'ScrollView').props.refreshControl.props.refreshing, true);
  assert.match(text(nodes), /Draft preserved/);
  finish();
  nodes = await render();
  assert.equal(nodes.find(node => node.type === 'ScrollView').props.refreshControl.props.refreshing, false);
  assert.match(text(nodes), /Draft preserved/);
});

async function materialRequestForm({ purposes = ['Purchase', 'Material Issue'], pending = null, limit = 20 } = {}) {
  const h = harness();
  const saved = [];
  const state = { items: [{ name: 'GLOVES', item_name: 'Work gloves', stock_uom: 'Pair' }, { name: 'SOAP', item_name: 'Soap', stock_uom: 'Pcs' }], calls: [] };
  const picker = load('src/features/requests/material_item_picker.tsx', {
    ...h.dependencies,
    'react-native': { ...native, Platform: { OS: 'android' }, FlatList: ({ data, renderItem, ListEmptyComponent, onRefresh, refreshing, numColumns, columnWrapperStyle }) => jsx('Catalogue', { onRefresh, refreshing, numColumns, columnWrapperStyle, children: data.length ? data.map(item => renderItem({ item })) : ListEmptyComponent }) },
    '../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    '../../shared/theme': theme,
  });
  const screen = load('src/app/trips/[tripName]/requests/material-request.tsx', {
    ...h.dependencies,
    '../../../../features/requests/material_item_picker': picker,
    '../../../../shared/theme': theme,
    '../../../../features/requests/material_request_result': { MaterialRequestResult: 'MaterialRequestResult' },
    '../../../../features/requests/components': {
      RequestScreen: ({ children, error, onRefresh, footer }) => jsx('RequestScreen', { onRefresh, children: [jsx('Text', { children: error }), children, footer] }),
      FieldError: ({ message }) => jsx('Text', { children: message }),
      OptionList: 'OptionList', SubmitButton: 'SubmitButton',
      requestStyles: {},
    },
    '../../../../offline/driver_request_repository': {
      pendingDriverAction: async () => pending,
      reviewDriverAction: async () => pending,
      loadDriverMaterialOptions: async (...args) => { state.calls.push(args); return ({
        setup: { permissions: { material_request: true }, warehouses: [{ name: 'WH', warehouse_name: 'Store' }] },
        items: [...state.items],
        policy: { offline_allowed: true, purposes, max_items: limit },
      }); },
      saveDriverAction: async (...args) => { saved.push(args); return { operationId: 'OP' }; },
    },
  }).default;
  return { saved, state, render: () => h.render(screen) };
}

test('picker opening and pull refresh load fresh choices without clearing quantities or request remarks', async () => {
  const f = await materialRequestForm();
  let nodes = await f.render();
  nodes.find(node => node.type === 'TextInput' && node.props.multiline).props.onChangeText('Keep my draft');
  f.state.items.push({ name: 'NEW', stock_uom: 'Pcs' });
  button(nodes, 'Select request items').props.onPress();
  nodes = await f.render();
  assert.deepEqual(f.state.calls.at(-1), ['TRIP/A', true]);
  assert.ok(button(nodes, 'Add NEW'));
  assert.equal(nodes.find(node => node.type === 'Catalogue').props.numColumns, 2);
  assert.equal(nodes.find(node => node.type === 'Catalogue').props.columnWrapperStyle.justifyContent, 'space-between');
  button(nodes, 'Add GLOVES').props.onPress();
  nodes = await f.render();
  nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Quantity for GLOVES').props.onChangeText('2.5');
  nodes = await f.render();
  nodes.find(node => node.type === 'Catalogue').props.onRefresh();
  nodes = await f.render();
  assert.equal(nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Quantity for GLOVES').props.value, '2.5');
  nodes.find(node => node.type === 'Pressable' && node.props.children?.[0]?.props?.children === 'Confirm items').props.onPress();
  nodes = await f.render();
  await nodes.find(node => node.type === 'RequestScreen').props.onRefresh();
  nodes = await f.render();
  assert.equal(nodes.find(node => node.type === 'TextInput' && node.props.multiline).props.value, 'Keep my draft');
  assert.ok(button(nodes, 'Remove GLOVES'));
  assert.equal(f.saved.length, 0);
});

test('material request asks only for items, quantities and remarks, defaulting due dates at submission', async () => {
  const f = await materialRequestForm();
  let nodes = await f.render();
  assert.doesNotMatch(text(nodes), /Purpose|purchasing support|Choices downloaded|Save on this device|Source warehouse|DUE DATE|DESCRIPTION/);
  assert.equal(nodes.filter(node => node.type === 'OptionList').length, 0);
  assert.equal(nodes.find(node => node.type === 'SubmitButton').props.label, 'Submit');
  assert.equal(nodes.find(node => node.type === 'SubmitButton').props.pinned, true);
  await nodes.find(node => node.type === 'SubmitButton').props.onPress();
  nodes = await f.render();
  assert.match(text(nodes), /Select at least one item/);
  assert.equal(f.saved.length, 0);
  button(nodes, 'Select request items').props.onPress();
  nodes = await f.render();
  button(nodes, 'Add GLOVES').props.onPress();
  nodes = await f.render();
  nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Quantity for GLOVES').props.onChangeText('2');
  nodes = await f.render();
  nodes.find(node => node.type === 'Pressable' && node.props.children?.[0]?.props?.children === 'Confirm items').props.onPress();
  nodes = await f.render();
  assert.equal(nodes.some(node => node.type === 'Modal'), false);
  assert.equal(f.saved.length, 0, 'confirming items never submits the request');
  nodes.find(node => node.type === 'TextInput' && node.props.multiline).props.onChangeText('Supplies for the trip');
  nodes = await f.render();
  await nodes.find(node => node.type === 'SubmitButton').props.onPress();
  assert.equal(f.saved.length, 1);
  const [type, tripName, payload] = f.saved[0];
  assert.equal(type, 'create_material_request');
  assert.equal(tripName, 'TRIP/A');
  assert.equal(payload.purpose, 'Material Issue');
  assert.equal('warehouse' in payload, false);
  assert.equal('description' in payload.items[0], false);
  assert.equal(payload.remarks, 'Supplies for the trip');
  const today = new Date();
  const expected = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  assert.equal(payload.items[0].schedule_date, expected);
  assert.equal(payload.items[0].item_code, 'GLOVES');
  assert.equal(payload.items[0].qty, 2);
});

test('item picker searches the authorized catalogue, enforces the selection limit and rejects invalid quantities', async () => {
  const f = await materialRequestForm({ limit: 1 });
  let nodes = await f.render();
  button(nodes, 'Select request items').props.onPress();
  nodes = await f.render();
  button(nodes, 'Add GLOVES').props.onPress();
  nodes = await f.render();
  assert.equal(button(nodes, 'Add SOAP').props.disabled, true);
  nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Search request items').props.onChangeText('soap');
  nodes = await f.render();
  assert.equal(button(nodes, 'Increase GLOVES'), undefined);
  assert.ok(button(nodes, 'Add SOAP'));
  nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Search request items').props.onChangeText('');
  nodes = await f.render();
  button(nodes, 'Cart, 1 items').props.onPress();
  nodes = await f.render();
  assert.equal(button(nodes, 'Add SOAP'), undefined);
  nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Quantity for GLOVES').props.onChangeText('0');
  nodes = await f.render();
  nodes.find(node => node.type === 'Pressable' && node.props.children?.[0]?.props?.children === 'Confirm items').props.onPress();
  nodes = await f.render();
  assert.match(text(nodes), /quantity greater than zero/);
  assert.ok(nodes.find(node => node.type === 'Modal'));
  assert.equal(f.saved.length, 0);
});

test('hardware Back cancels cart edits without changing confirmed items or remarks', async () => {
  const f = await materialRequestForm();
  let nodes = await f.render();
  nodes.find(node => node.type === 'TextInput' && node.props.multiline).props.onChangeText('Keep this remark');
  button(nodes, 'Select request items').props.onPress();
  nodes = await f.render();
  button(nodes, 'Add GLOVES').props.onPress();
  nodes = await f.render();
  nodes.find(node => node.type === 'Pressable' && node.props.children?.[0]?.props?.children === 'Confirm items').props.onPress();
  nodes = await f.render();
  button(nodes, 'Select request items').props.onPress();
  nodes = await f.render();
  button(nodes, 'Increase GLOVES').props.onPress();
  nodes = await f.render();
  nodes.find(node => node.type === 'Modal').props.onRequestClose();
  nodes = await f.render();
  button(nodes, 'Select request items').props.onPress();
  nodes = await f.render();
  assert.equal(nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Quantity for GLOVES').props.value, '1');
  nodes.find(node => node.type === 'Modal').props.onRequestClose();
  nodes = await f.render();
  assert.equal(nodes.find(node => node.type === 'TextInput' && node.props.multiline).props.value, 'Keep this remark');
  button(nodes, 'Remove GLOVES').props.onPress();
  nodes = await f.render();
  assert.match(text(nodes), /Choose items for this request/);
  assert.equal(f.saved.length, 0);
});

test('material request does not bypass a downloaded policy that only allows Purchase', async () => {
  const f = await materialRequestForm({ purposes: ['Purchase'] });
  const nodes = await f.render();
  assert.equal(nodes.some(node => node.type === 'SubmitButton'), false);
  assert.match(text(nodes), /Request options are unavailable/);
  assert.equal(f.saved.length, 0);
});

test('material request preserves an existing queued request instead of replacing its purpose', async () => {
  const pending = { operationId: 'OLD', payload: { purpose: 'Purchase' } };
  const f = await materialRequestForm({ pending });
  const nodes = await f.render();
  assert.equal(nodes.find(node => node.type === 'MaterialRequestResult').props.saved, pending);
  assert.equal(nodes.some(node => node.type === 'SubmitButton'), false);
  assert.equal(f.saved.length, 0);
  assert.equal(pending.payload.purpose, 'Purchase');
});
const button = (nodes, label) => nodes.find(node => node.type === 'Pressable' && node.props.accessibilityLabel === label);

function syncCenter({ offline = false, operations = [], download = { data_complete: true } } = {}) {
  const h = harness();
  const state = { offline, operations, download, scope: 'site|driver', syncs: 0, retries: [], updates: [], clears: 0, activity: { isDownloading: false, isSyncing: false }, reads: 0 };
  const screen = load('src/app/sync-center.tsx', {
    ...h.dependencies,
    react: { ...h.dependencies.react, useMemo: callback => callback() },
    'expo-router': { ...h.dependencies['expo-router'], router: { push: route => h.routes.push(route) } },
    'react-native': { ...native, Alert: { alert: (...args) => { state.alert = args; } } },
    '../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    '../features/trips/components': h.components,
    '../offline/connectivity': { useConnectivity: () => ({ isOffline: state.offline }) },
    '../offline/outbox': {
      getOfflineOperations: async () => { state.reads++; return state.operations; },
      clearCompletedOfflineOperations: async () => { state.clears++; state.operations = state.operations.filter(row => row.status !== 'Completed'); },
      updateOfflineOperation: async (...args) => { state.updates.push(args); },
    },
    '../offline/sync': {
      synchronizePendingOperations: async () => { state.syncs++; if (state.syncHook) await state.syncHook(); },
      synchronizeOfflineOperation: async id => { state.retries.push(id); },
    },
    '../shared/theme': theme,
    '../offline/cache': { getOfflineScope: async () => state.scope, getCachedValue: async () => ({ value: state.download }) },
    '../offline/sync_activity': { getSyncActivity: () => state.activity, subscribeToSyncActivity: callback => { state.changed = callback; return () => {}; } },
  }).default;
  return { state, routes: h.routes, render: () => h.render(screen) };
}
const syncOperation = (id, status, extra = {}) => ({ scope: 'site|driver', operationId: id, operationType: 'create_material_request', entityKey: 'TRIP/A', payload: { tripName: 'TRIP/A', server_result: { doctype: 'Material Request', name: 'MR-' + id } }, status, attemptCount: 1, updatedAt: '2026-12-30T10:00:00Z', ...extra });

test('Sync Center collapses completed work and uses actual document references and shared request review', async () => {
  const f = syncCenter({ operations: [syncOperation('DONE', 'Completed')] });
  let nodes = await f.render();
  assert.match(text(nodes), /All synced/);
  assert.equal(button(nodes, 'Sync now'), undefined);
  assert.doesNotMatch(text(nodes), /MR-DONE|No saved submissions|attempt/);
  assert.equal(button(nodes, 'Completed history').props.accessibilityState.expanded, false);
  button(nodes, 'Completed history').props.onPress(); nodes = await f.render();
  assert.match(text(nodes), /MR-DONE/);
  assert.equal(nodes.find(node => node.type === 'Text' && node.props.children === 'MR-DONE').props.numberOfLines, undefined);
  assert.equal(button(nodes, 'Retry MR-DONE'), undefined);
  button(nodes, 'Review MR-DONE').props.onPress();
  assert.deepEqual(JSON.parse(JSON.stringify(f.routes)), [{ pathname: '/requests/[doctype]/[name]', params: { doctype: 'Material Request', name: 'MR-DONE' } }]);
});

test('Sync Center puts problems before waiting work and coalesces duplicate sync/retry taps', async () => {
  const f = syncCenter({ operations: [syncOperation('DONE', 'Completed'), syncOperation('WAIT', 'Pending'), syncOperation('FAIL', 'Failed', { lastError: 'Warehouse unavailable' })] });
  let nodes = await f.render();
  assert.ok(text(nodes).indexOf('MR-FAIL') < text(nodes).indexOf('MR-WAIT'));
  assert.match(text(nodes), /Warehouse unavailable/);
  assert.doesNotMatch(text(nodes), /MR-DONE/);
  let finish; f.state.syncHook = () => new Promise(resolve => { finish = resolve; });
  button(nodes, 'Sync now').props.onPress(); button(nodes, 'Sync now').props.onPress();
  button(nodes, 'Retry MR-FAIL').props.onPress();
  assert.equal(f.state.syncs, 1);
  assert.equal(f.state.retries.length, 0);
  nodes = await f.render();
  assert.equal(button(nodes, 'Sync now').props.disabled, true);
  assert.equal(button(nodes, 'Retry MR-FAIL').props.disabled, true);
  finish(); nodes = await f.render();
  assert.equal(button(nodes, 'Sync now').props.disabled, false);
});

test('offline Sync Center retains review and error details without enabling network writes', async () => {
  const f = syncCenter({ offline: true, operations: [syncOperation('FAIL', 'Needs Attention', { lastError: 'Delivery Note was cancelled' })] });
  const nodes = await f.render();
  assert.match(text(nodes), /Offline|Delivery Note was cancelled/);
  assert.equal(button(nodes, 'Sync now'), undefined);
  assert.equal(button(nodes, 'Retry MR-FAIL').props.disabled, true);
  assert.ok(button(nodes, 'Review MR-FAIL'));
  assert.equal(f.state.syncs, 0);
  assert.equal(f.state.updates.length, 0);
});

test('Sync Center preserves download diagnostics and reflects background transfer events without polling', async () => {
  const f = syncCenter({ download: { data_complete: false, issues: [{ reference: 'DN-1', message: 'Could not download items' }], action_issues: [{ reference: 'Trip options', message: 'Could not download incident choices' }] } });
  let nodes = await f.render();
  assert.doesNotMatch(text(nodes), /All synced/);
  assert.match(text(nodes), /Offline download incomplete|Could not download items|Could not download incident choices/);
  f.state.activity = { isDownloading: true, isSyncing: false }; f.state.changed(); nodes = await f.render();
  assert.match(text(nodes), /Downloading…/);
  const reads = f.state.reads; await new Promise(setImmediate);
  assert.equal(f.state.reads, reads);
  f.state.activity = { isDownloading: false, isSyncing: false }; f.state.download = { data_complete: true }; f.state.changed(); nodes = await f.render();
  assert.match(text(nodes), /All synced/);
});

test('completed-history clearing requires confirmation and never removes waiting work', async () => {
  const f = syncCenter({ operations: [syncOperation('DONE', 'Completed'), syncOperation('WAIT', 'Pending')] });
  let nodes = await f.render(); button(nodes, 'Completed history').props.onPress(); nodes = await f.render();
  button(nodes, 'Clear completed history').props.onPress();
  assert.equal(f.state.clears, 0);
  assert.equal(f.state.alert[0], 'Clear completed history?');
  assert.ok(f.state.alert[2].some(action => action.text === 'Cancel'));
  await f.state.alert[2].find(action => action.text === 'Clear').onPress(); nodes = await f.render();
  assert.equal(f.state.clears, 1);
  assert.deepEqual(f.state.operations.map(row => row.operationId), ['WAIT']);
  assert.match(text(nodes), /MR-WAIT/);
});

test('Sync Center retains sync failures after reloading and rejects retrying another account’s operation', async () => {
  const f = syncCenter({ operations: [syncOperation('WAIT', 'Pending')] });
  f.state.syncHook = async () => { throw Error('Server unavailable'); };
  let nodes = await f.render(); button(nodes, 'Sync now').props.onPress(); nodes = await f.render();
  assert.match(text(nodes), /Server unavailable/);
  f.state.scope = 'other-site|other-driver';
  button(nodes, 'Retry MR-WAIT').props.onPress(); await f.render();
  assert.equal(f.state.updates.length, 0);
  assert.equal(f.state.retries.length, 0);
  assert.match(f.state.alert[1], /account changed/);
});

function incidentsScreen({ offline = false, pending = null, operationId } = {}) {
  const h = harness();
  const state = { offline, pending, saves: [], resolves: [], reads: [], session: {}, data: {
    trip: { name: 'TRIP/A', vehicle: 'KDT 900Y' }, incident_types: ['Accident', 'Breakdown'], severities: ['Low', 'Medium', 'High', 'Critical'],
    incidents: [{ name: 'VI-1', incident_type: 'Breakdown', description: 'Engine stopped', severity: 'High', resolution_status: 'Open', vehicle_immobilized: 1 }, { name: 'VI-2', incident_type: 'Accident', description: 'Reviewed', severity: 'Low', resolution_status: 'Resolved' }],
  } };
  const deps = { ...h.dependencies, 'react-native': { ...native,
    BackHandler: { addEventListener: (_name, callback) => { state.back = callback; return { remove: () => { state.back = null; } }; } },
    Alert: { alert: (...args) => { state.alert = args; } },
  } };
  const picker = load('src/features/requests/incident_choice_dialog.tsx', { ...deps, '../../shared/safe_screen': { SafeScreen: 'SafeScreen' }, '../../shared/theme': theme });
  const screen = load('src/app/trips/[tripName]/incidents.tsx', {
    ...deps,
    'expo-router': { useLocalSearchParams: () => ({ tripName: 'TRIP/A', operationId }), router: { push: route => h.routes.push(route) } },
    '../../../features/requests/components': { RequestScreen: ({ children, footer, error, title, onRefresh, onBack }) => jsx('IncidentRequest', { title, onRefresh, onBack, children: [jsx('Text', { children: error }), children, footer] }), SubmitButton: 'SubmitButton' },
    '../../../features/requests/incident_choice_dialog': picker,
    '../../../features/trips/api': { resolveTripIncident: async (...args) => { state.resolves.push(args); } },
    '../../../shared/theme': theme,
    '../../../auth/session': { getSession: async () => state.session },
    '../../../offline/connectivity': { useConnectivity: () => ({ isOffline: state.offline }) },
    '../../../offline/driver_request_repository': {
      loadDriverIncidents: async (...args) => { state.reads.push(args); if (state.loadError) throw Error(state.loadError); return state.data; },
      pendingDriverAction: async () => state.pending,
      reviewDriverAction: async () => state.pending,
      saveDriverAction: async (...args) => {
        state.saves.push(args);
        if (state.saveHook) await state.saveHook();
        return { operationId: 'PRIVATE-INCIDENT-ID', status: 'Pending', draft: { payload: args[2], evidencePhotos: args[3] } };
      },
    },
    '../../../offline/evidence': { normalizeEvidencePhotos: photos => photos || [] },
    '../../../features/proof-of-delivery/submitted_evidence': { SubmittedEvidence: 'SubmittedEvidence' },
    '../../../features/requests/incident_photo': { IncidentEvidenceReview: 'IncidentEvidenceReview', IncidentPhotoPicker: 'IncidentPhotoPicker' },
  }).default;
  return { state, routes: h.routes, render: () => h.render(screen) };
}
const incidentSubmit = nodes => nodes.find(node => node.type === 'SubmitButton');

test('incident history and reporting are separate, with server choices in dialogs and fresh pull refresh', async () => {
  const f = incidentsScreen();
  let nodes = await f.render();
  assert.doesNotMatch(text(nodes), /Downloaded incident choices|Current location is recorded|What happened\?/);
  assert.equal(incidentSubmit(nodes).props.label, 'Report incident');
  assert.ok(button(nodes, 'Resolve VI-1'));
  assert.equal(button(nodes, 'Resolve VI-2'), undefined);
  await nodes.find(node => node.type === 'IncidentRequest').props.onRefresh();
  assert.deepEqual(f.state.reads.at(-1), ['TRIP/A', true]);
  incidentSubmit(nodes).props.onPress(); nodes = await f.render();
  assert.equal(nodes.find(node => node.type === 'IncidentRequest').props.title, 'Report incident');
  assert.equal(incidentSubmit(nodes).props.pinned, true);
  assert.equal(incidentSubmit(nodes).props.label, 'Submit');
  assert.doesNotMatch(text(nodes), /Engine stopped|Reported incidents/);
  button(nodes, 'Incident type').props.onPress(); nodes = await f.render();
  button(nodes, 'Breakdown').props.onPress(); nodes = await f.render();
  assert.equal(nodes.some(node => node.type === 'Modal'), false);
  button(nodes, 'Severity').props.onPress(); nodes = await f.render();
  button(nodes, 'Critical').props.onPress(); nodes = await f.render();
  assert.match(text(nodes), /Breakdown|Critical/);
  assert.equal(nodes.find(node => node.type === 'IncidentPhotoPicker').props.compact, true);
});

test('incident submit keeps evidence and impact flags, blocks photo-busy and repeated taps, then becomes read-only', async () => {
  const f = incidentsScreen({ offline: true });
  let nodes = await f.render(); incidentSubmit(nodes).props.onPress(); nodes = await f.render();
  await incidentSubmit(nodes).props.onPress(); nodes = await f.render();
  assert.match(text(nodes), /Select what happened/);
  button(nodes, 'Incident type').props.onPress(); nodes = await f.render(); button(nodes, 'Accident').props.onPress(); nodes = await f.render();
  nodes.find(node => node.type === 'TextInput').props.onChangeText('Minor collision');
  button(nodes, 'Cargo affected').props.onPress();
  const picker = nodes.find(node => node.type === 'IncidentPhotoPicker');
  picker.props.onChange([{ id: 'PHOTO-1', uri: 'file://photo', filename: 'photo.jpg' }]);
  picker.props.onBusyChange(true); nodes = await f.render();
  assert.equal(incidentSubmit(nodes).props.disabled, true);
  await incidentSubmit(nodes).props.onPress(); assert.equal(f.state.saves.length, 0);
  picker.props.onBusyChange(false); nodes = await f.render();
  let finish; f.state.saveHook = () => new Promise(resolve => { finish = resolve; });
  const first = incidentSubmit(nodes).props.onPress();
  await incidentSubmit(nodes).props.onPress();
  assert.equal(f.state.saves.length, 1);
  assert.equal(f.state.saves[0][0], 'report_incident');
  assert.equal(f.state.saves[0][2].cargo_affected, true);
  assert.equal(f.state.saves[0][2].description, 'Minor collision');
  assert.equal(f.state.saves[0][3][0].id, 'PHOTO-1');
  finish(); await first; nodes = await f.render();
  assert.match(text(nodes), /Read-only|Saved offline/);
  assert.doesNotMatch(text(nodes), /PRIVATE-INCIDENT-ID|Synced|Open Sync Center/);
  assert.equal(incidentSubmit(nodes), undefined);
  assert.equal(nodes.find(node => node.type === 'IncidentEvidenceReview').props.photos[0].id, 'PHOTO-1');
});

test('incident save failure retains the draft, while Back requires confirmation before discarding', async () => {
  const f = incidentsScreen(); let nodes = await f.render();
  incidentSubmit(nodes).props.onPress(); nodes = await f.render();
  button(nodes, 'Incident type').props.onPress(); nodes = await f.render(); button(nodes, 'Breakdown').props.onPress(); nodes = await f.render();
  nodes.find(node => node.type === 'TextInput').props.onChangeText('Engine overheating');
  f.state.saveHook = async () => { throw Error('Storage unavailable'); };
  nodes = await f.render(); await incidentSubmit(nodes).props.onPress(); nodes = await f.render();
  assert.match(text(nodes), /Storage unavailable/);
  assert.equal(nodes.find(node => node.type === 'TextInput').props.value, 'Engine overheating');
  f.state.back();
  assert.equal(f.state.alert[0], 'Discard changes?');
  nodes = await f.render();
  assert.equal(nodes.find(node => node.type === 'IncidentRequest').props.title, 'Report incident');
  f.state.alert[2].find(action => action.text === 'Discard').onPress(); nodes = await f.render();
  assert.equal(incidentSubmit(nodes).props.label, 'Report incident');
});

test('incident resolution remains online-only and uses a keyboard-aware editor rather than the old sheet', async () => {
  const f = incidentsScreen({ offline: true }); let nodes = await f.render();
  button(nodes, 'Resolve VI-1').props.onPress(); nodes = await f.render();
  assert.match(text(nodes), /Connect to the internet/);
  assert.equal(incidentSubmit(nodes).props.label, 'Report incident');
  f.state.offline = false; nodes = await f.render(); button(nodes, 'Resolve VI-1').props.onPress(); nodes = await f.render();
  assert.equal(nodes.find(node => node.type === 'IncidentRequest').props.title, 'Resolve incident');
  assert.equal(nodes.some(node => node.type === 'Modal'), false);
  nodes.find(node => node.type === 'TextInput').props.onChangeText('Vehicle repaired'); nodes = await f.render();
  f.state.session = null; await incidentSubmit(nodes).props.onPress(); nodes = await f.render();
  assert.equal(f.state.resolves.length, 0);
  assert.match(text(nodes), /online sign-in/);
  f.state.session = {}; await incidentSubmit(nodes).props.onPress(); nodes = await f.render();
  assert.deepEqual(f.state.resolves, [['TRIP/A', 'VI-1', 'Vehicle repaired']]);
  assert.equal(incidentSubmit(nodes).props.label, 'Report incident');
});

test('saved incident review stays available when history fails and attention links only to Sync Center', async () => {
  const pending = { operationId: 'PRIVATE-ID', status: 'Needs Attention', lastError: 'Vehicle reassigned', draft: { payload: { incident_type: 'Breakdown', description: 'Engine stopped' } } };
  const f = incidentsScreen({ pending, operationId: 'PRIVATE-ID' });
  f.state.loadError = 'Offline';
  const nodes = await f.render();
  assert.match(text(nodes), /Read-only|Needs attention|Vehicle reassigned/);
  assert.doesNotMatch(text(nodes), /PRIVATE-ID/);
  assert.equal(incidentSubmit(nodes), undefined);
  nodes.find(node => node.type === 'Pressable' && node.props.children?.[0]?.props?.children === 'Review sync issue').props.onPress();
  assert.deepEqual(f.routes, ['/sync-center']);
});

async function profileScreen() {
  const h = harness();
  const state = { calls: [], events: [], profile: { linked: true, driver: { name: 'DRIVER-1', full_name: 'A Driver', status: 'Active', cell_number: '0700000000', license_number: 'LIC-1', expiry_date: '2027-12-31', employee_details: { company: 'A company with a long legal name', designation: 'Driver' } } } };
  const screen = load('src/app/(tabs)/profile.tsx', {
    ...h.dependencies,
    '../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    '../../shared/theme': theme,
    '../../auth/session': { clearSession: async () => { state.events.push('session'); } },
    '../../offline/cache': { clearCurrentOfflineCache: async () => { state.events.push('cache'); if (state.logoutError) throw Error(state.logoutError); } },
    '../../offline/components': { ConnectivityBadge: 'ConnectivityBadge' },
    '../../offline/profile_repository': { loadDriverProfile: async (...args) => { state.calls.push(args); if (state.error) throw Error(state.error); return { data: state.profile }; } },
    '../../storage/onboarding': { getOnboardingRecord: async () => ({ siteUrl: 'https://private.example', installationId: 'INSTALL', deviceIdentifier: 'PHONE' }) },
    '../../features/appUpdates/AppUpdateCard': { AppUpdateCard: 'AppUpdateCard' },
    '../../features/settings/ChangeSite': { ChangeSite: 'ChangeSite' },
  }).default;
  return { state, routes: h.routes, render: () => h.render(screen) };
}

test('compact Profile preserves driver details and private site handling, and pulls fresh profile data', async () => {
  const f = await profileScreen();
  let nodes = await f.render();
  assert.match(text(nodes), /A Driver/);
  assert.match(text(nodes), /DRIVER-1/);
  assert.match(text(nodes), /A company with a long legal name/);
  assert.match(text(nodes), /0700000000|LIC-1|2027-12-31/);
  assert.doesNotMatch(text(nodes), /Your ERPNext Driver profile|https:\/\/private.example/);
  assert.ok(nodes.some(node => node.type === 'AppUpdateCard'));
  assert.equal(nodes.find(node => node.type === 'ChangeSite').props.siteUrl, 'https://private.example');
  const company = nodes.find(node => node.type === 'Text' && node.props.children === 'A company with a long legal name');
  assert.equal(company.props.numberOfLines, undefined);
  nodes.find(node => node.type === 'ScrollView').props.refreshControl.props.onRefresh();
  nodes = await f.render();
  assert.deepEqual(f.state.calls.at(-1), ['INSTALL', 'PHONE', true]);
  button(nodes, 'Legal notices').props.onPress();
  assert.deepEqual(f.routes, ['/legal']);
  nodes.find(node => node.type === 'ChangeSite').props.onBusyChange(true);
  nodes = await f.render();
  assert.equal(button(nodes, 'Log out').props.disabled, true);
});

test('Profile shows refresh failures without hiding cached identity, and clears a newly unlinked driver', async () => {
  const f = await profileScreen();
  let nodes = await f.render();
  f.state.error = 'Could not refresh profile';
  nodes.find(node => node.type === 'ScrollView').props.refreshControl.props.onRefresh();
  nodes = await f.render();
  assert.match(text(nodes), /Could not refresh profile/);
  assert.match(text(nodes), /A Driver/);
  f.state.error = ''; f.state.profile = { linked: false };
  nodes.find(node => node.type === 'ScrollView').props.refreshControl.props.onRefresh();
  nodes = await f.render();
  assert.match(text(nodes), /No driver profile is linked/);
  assert.doesNotMatch(text(nodes), /A Driver|DRIVER-1/);
});

test('Profile logout preserves cleanup order and stays signed in when cleanup fails', async () => {
  const f = await profileScreen();
  let nodes = await f.render();
  f.state.logoutError = 'Could not clear saved data';
  await button(nodes, 'Log out').props.onPress();
  nodes = await f.render();
  assert.match(text(nodes), /Could not clear saved data/);
  assert.deepEqual(f.state.events, ['cache']);
  assert.deepEqual(f.routes, []);
  f.state.logoutError = '';
  await button(nodes, 'Log out').props.onPress();
  await f.render();
  assert.deepEqual(f.state.events, ['cache', 'cache', 'session']);
  assert.deepEqual(f.routes, ['/login']);
});

test('compact update row preserves checking, installation and busy-state behaviour', async () => {
  const h = harness(), calls = [];
  const state = { status: 'idle', supported: true, release: null, error: '', check: async manual => calls.push(['check', manual]), install: async () => calls.push(['install']) };
  const { AppUpdateCard } = load('src/features/appUpdates/AppUpdateCard.tsx', {
    ...h.dependencies,
    'expo-application': { nativeApplicationVersion: '1.2.0', nativeBuildVersion: '1002000' },
    '../../shared/theme': theme,
    './AppUpdateProvider': { useAppUpdate: () => state },
  });
  const render = () => h.render(() => AppUpdateCard({ compact: true }));
  let nodes = await render();
  assert.match(text(nodes), /1\.2\.0\s+· build 1002000/);
  button(nodes, 'Check for updates').props.onPress();
  assert.deepEqual(calls, [['check', true]]);
  state.status = 'checking'; nodes = await render();
  assert.equal(button(nodes, 'Checking…').props.disabled, true);
  state.status = 'ready'; state.release = { versionName: '1.3.0' }; nodes = await render();
  button(nodes, 'Install update').props.onPress();
  assert.deepEqual(calls.at(-1), ['install']);
  assert.match(text(nodes), /Version\s+1\.3\.0\s+ready to install/);
  state.status = 'error'; state.error = 'Could not check for updates'; nodes = await render();
  assert.match(text(nodes), /Could not check for updates/);
  assert.equal(button(nodes, 'Retry update check').props.disabled, false);
  state.supported = false; nodes = await render();
  assert.equal(button(nodes, 'App updates unavailable').props.disabled, true);
});

test('settings-style Change Site still requires confirmation and locks while switching', async () => {
  const h = harness(), state = { changes: [], busy: [] };
  const { ChangeSite } = load('src/features/settings/ChangeSite.tsx', {
    ...h.dependencies,
    'react-native': { ...native, Alert: { alert: (...args) => { state.alert = args; } } },
    '../../auth/change_site': { changeSite: async site => { state.changes.push(site); } },
    '../../shared/theme': theme,
  });
  const render = () => h.render(() => ChangeSite({ siteUrl: 'https://private.example', variant: 'settings', onBusyChange: value => state.busy.push(value) }));
  let nodes = await render();
  assert.doesNotMatch(text(nodes), /private.example/);
  button(nodes, 'Change site').props.onPress();
  assert.equal(state.changes.length, 0);
  assert.equal(state.alert[0], 'Change connected site?');
  nodes = await render();
  assert.equal(button(nodes, 'Change site').props.disabled, true);
  state.alert[2].find(action => action.text === 'Cancel').onPress();
  nodes = await render();
  assert.equal(button(nodes, 'Change site').props.disabled, false);
  assert.deepEqual(state.busy, [true, false]);
});

test('offline gate shows only a neutral check until access resolves, then a concise primary sign-in action', async () => {
  const h = harness(), state = { clears: 0 };
  const checking = { checking: true, locked: true, workspace: null };
  const { OfflineAccessGate } = load('src/auth/offline_access.tsx', {
    ...h.dependencies,
    'react-native-safe-area-context': { SafeAreaProvider: 'SafeAreaProvider', useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) },
    '../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    '../shared/theme': theme,
    './session': { clearSession: async () => { state.clears++; }, getSession: async () => ({}), subscribeToSessionChange: () => () => {} },
    './offline_workspace': { getUnlockedOfflineWorkspace: async () => null, subscribeToOfflineWorkspace: () => () => {} },
    './offline_access_watch': { checkingOfflineAccess: checking, watchOfflineAccess: (_offline, onChange) => { state.change = onChange; return () => {}; } },
    '../offline/connectivity': { useConnectivity: () => ({ isOffline: false, isResolved: true }) },
  });
  let nodes = await h.render(OfflineAccessGate);
  assert.ok(nodes.some(node => node.type === 'ActivityIndicator' && node.props.accessibilityLabel === 'Checking access'));
  assert.doesNotMatch(text(nodes), /Sign in to continue|Online sign-in needed/);
  state.change({ checking: false, locked: true, workspace: null });
  nodes = await h.render(OfflineAccessGate);
  assert.match(text(nodes), /Sign in to continue/);
  assert.doesNotMatch(text(nodes), /Online sign-in needed|renew offline access|Saved submissions|Sign in online/);
  const action = nodes.find(node => node.type === 'Pressable' && node.props.children?.props?.children === 'Sign in');
  assert.equal(action.props.style.backgroundColor, theme.colors.primary);
  await action.props.onPress();
  assert.equal(state.clears, 1);
  assert.deepEqual(h.routes, ['/login']);
  state.change({ checking: false, locked: false, workspace: null });
  nodes = await h.render(OfflineAccessGate);
  assert.equal(nodes.some(node => node.type === 'Modal'), false);
});

async function requestHistory(tripName) {
  const h = harness(), calls = [], detailCalls = [];
  const rows = [
    { doctype: 'Expense Claim', name: 'HR-EXP-2026-000012345', status: 'Draft', delivery_trip: 'TRIP-1', date: '2026-12-30', currency: 'KES', amount: 2000 },
    { doctype: 'Material Request', name: 'MAT-MR-2026-000012345', status: 'Pending', document_status: 'Partially Issued', delivery_trip: 'TRIP-1', date: '2026-12-30', purpose: 'Material Issue', item_count: 2 },
  ];
  const screen = load('src/app/(tabs)/requests.tsx', {
    ...h.dependencies,
    '../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    '../../shared/theme': theme,
    '../../features/trips/components': h.components,
    '../../offline/components': { ConnectivityBadge: 'ConnectivityBadge' },
    '../../offline/request_repository': {
      loadMobileRequestHistory: async (...args) => { calls.push(args); return { data: rows }; },
      loadMobileRequestDetails: async (...args) => { detailCalls.push(args); return { data: { ...rows[0], items: [] } }; },
    },
  }).default;
  return { calls, detailCalls, routes: h.routes, render: () => h.render(() => screen({ tripName })) };
}

test('trip requests keep complete references and one trip label, with refresh and read-only details intact', async () => {
  const f = await requestHistory('TRIP-1');
  let nodes = await f.render();
  assert.doesNotMatch(text(nodes), /Your requests|Requests raised from|Delivery Trip/);
  assert.equal(nodes.filter(node => node.type === 'Text' && node.props.children === 'TRIP-1').length, 1);
  const reference = nodes.find(node => node.type === 'Text' && node.props.children === 'HR-EXP-2026-000012345');
  assert.ok(reference);
  assert.equal(reference.props.numberOfLines, undefined, 'document references can wrap rather than truncate');
  assert.match(text(nodes), /KES 2,000.00/);
  assert.match(text(nodes), /Material Issue · 2 items/);
  assert.match(text(nodes), /Partially Issued/);
  nodes.find(node => node.type === 'ScrollView').props.refreshControl.props.onRefresh();
  nodes = await f.render();
  assert.deepEqual(f.calls.at(-1), ['TRIP-1', true]);
  await button(nodes, 'Open Expense Claim HR-EXP-2026-000012345').props.onPress();
  nodes = await f.render();
  assert.deepEqual(JSON.parse(JSON.stringify(f.routes)), [{ pathname: '/requests/[doctype]/[name]', params: { doctype: 'Expense Claim', name: 'HR-EXP-2026-000012345' } }]);
  assert.deepEqual(f.detailCalls, [], 'history navigates rather than fetching a popup');
  assert.equal(nodes.some(node => node.type === 'Modal'), false);
});

test('all-requests list retains trip identity on each compact card', async () => {
  const f = await requestHistory();
  const nodes = await f.render();
  assert.equal(nodes.filter(node => node.type === 'Text' && node.props.children === 'TRIP-1').length, 2);
  assert.ok(nodes.some(node => node.type === 'ConnectivityBadge'));
  assert.doesNotMatch(text(nodes), /Your requests|Follow the approval/);
});

function historyDetails(doctype = 'Material Request') {
  const h = harness();
  const state = { scope: 'site|driver', doctype, name: 'DOC/123', calls: [], detail: { doctype, name: 'DOC/123', status: 'Draft', delivery_trip: 'TRIP-1', items: [] } };
  const { RequestDetailScreen } = load('src/features/requests/request_detail_screen.tsx', {
    ...h.dependencies,
    '../../auth/session': { subscribeToSessionChange: callback => { state.session = callback; return () => {}; } },
    '../../auth/offline_workspace': { subscribeToOfflineWorkspace: callback => { state.workspace = callback; return () => {}; } },
    '../../offline/cache': { getOfflineScope: async () => state.scope },
    '../../offline/request_repository': { loadMobileRequestDetails: async (...args) => {
      state.calls.push(args);
      if (state.loadHook) await state.loadHook();
      return { source: 'cache', data: state.detail };
    } },
    './components': { RequestScreen: ({ children, title, error, onRefresh }) => jsx('RequestScreen', { title, onRefresh, children: [jsx('Text', { children: error }), children] }) },
    './expense_claim_result': { ExpenseClaimDetails: 'ExpenseClaimDetails' },
    './material_request_result': { MaterialRequestDetails: 'MaterialRequestDetails' },
  });
  return { state, render: () => h.render(() => RequestDetailScreen({ doctype: state.doctype, name: state.name })) };
}

test('history details reuse both existing read-only layouts and refresh cached documents explicitly', async () => {
  for (const doctype of ['Material Request', 'Expense Claim']) {
    const f = historyDetails(doctype);
    let nodes = await f.render();
    assert.deepEqual(f.state.calls[0], [doctype, 'DOC/123', false]);
    assert.equal(nodes.find(node => node.type === 'RequestScreen').props.title, 'DOC/123');
    assert.equal(nodes.find(node => node.type === (doctype === 'Material Request' ? 'MaterialRequestDetails' : 'ExpenseClaimDetails')).props.detail, f.state.detail);
    assert.equal(nodes.some(node => node.type === 'Modal' || node.type === 'SubmitButton' || node.type === 'TextInput'), false);
    await nodes.find(node => node.type === 'RequestScreen').props.onRefresh();
    nodes = await f.render();
    assert.deepEqual(f.state.calls.at(-1), [doctype, 'DOC/123', true]);
  }
});

test('history details reject unsupported documents and clear private content on workspace lock', async () => {
  const invalid = historyDetails('Sales Invoice');
  assert.match(text(await invalid.render()), /Select a valid request/);
  assert.equal(invalid.state.calls.length, 0);
  const f = historyDetails();
  await f.render();
  f.state.scope = null; f.state.workspace();
  let nodes = await f.render();
  assert.equal(nodes.some(node => node.type === 'MaterialRequestDetails'), false);
  f.state.scope = 'other-site|other-driver'; f.state.session();
  nodes = await f.render();
  assert.equal(nodes.some(node => node.type === 'MaterialRequestDetails'), false);
  assert.equal(f.state.calls.length, 1, 'a mounted screen cannot switch its document owner');
});

test('a late history-detail download cannot restore content after an account switch', async () => {
  const f = historyDetails('Expense Claim');
  let finish;
  f.state.loadHook = () => new Promise(resolve => { finish = resolve; });
  await f.render();
  f.state.scope = 'other-site|other-driver'; f.state.session();
  await f.render(); finish();
  const nodes = await f.render();
  assert.equal(nodes.some(node => node.type === 'ExpenseClaimDetails'), false);
});

async function expenseClaimForm({ permitted = true } = {}) {
  const h = harness(), state = { types: ['Meals', 'Parking'], submissions: [], scope: 'site|driver', nextId: 0 };
  const picker = load('src/features/requests/expense_type_picker.tsx', {
    ...h.dependencies,
    'react-native': { ...native, Platform: { OS: 'android' }, FlatList: ({ data, renderItem, numColumns, onRefresh }) => jsx('ExpenseCatalogue', { numColumns, onRefresh, children: data.map(item => renderItem({ item })) }) },
    '../../shared/theme': theme,
    '../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    './expense_amount_input': { ExpenseAmountInput: ({ amount, label, onAmount }) => jsx('TextInput', { accessibilityLabel: label, value: expenseAmount.formatExpenseAmountInput(amount), onChangeText: value => onAmount(value.replace(/,/g, '')) }) },
  });
  const screen = load('src/app/trips/[tripName]/requests/expense-claim.tsx', {
    ...h.dependencies,
    'expo-crypto': { randomUUID: () => `ID-${++state.nextId}` },
    '../../../../features/requests/api': {
      getMobileRequestSetup: async () => ({ expense_types: [...state.types], permissions: { expense_claim: permitted } }),
      createExpenseClaim: async (...args) => {
        state.submissions.push(args);
        if (state.submitHook) return state.submitHook();
        return { name: 'EXP-1', doctype: 'Expense Claim', status: 'Draft' };
      },
    },
    '../../../../features/requests/components': {
      RequestScreen: ({ children, footer, error, onRefresh }) => jsx('ExpenseRequest', { onRefresh, children: [jsx('Text', { children: error }), children, footer] }),
      SubmitButton: 'SubmitButton', FieldError: ({ message }) => jsx('Text', { children: message }), requestStyles: {},
    },
    '../../../../features/requests/expense_type_picker': picker,
    '../../../../features/requests/expense_claim_result': { ExpenseClaimResult: 'ExpenseClaimResult' },
    '../../../../features/requests/expense_amount': expenseAmount,
    '../../../../offline/cache': { getOfflineScope: async () => state.scope },
    '../../../../shared/theme': theme,
  }).default;
  return { state, render: () => h.render(screen) };
}
const confirmExpensesButton = nodes => nodes.find(node => node.type === 'Pressable' && node.props.children?.[0]?.props?.children === 'Confirm expenses');

test('full-width expense picker shows one amount per type; submission preserves grouped amounts and defaults dates to today', async () => {
  const f = await expenseClaimForm();
  let nodes = await f.render();
  assert.doesNotMatch(text(nodes), /HRMS review|1 of 20 rows|Expense 1/);
  assert.equal(nodes.find(node => node.type === 'SubmitButton').props.label, 'Submit');
  assert.equal(nodes.find(node => node.type === 'SubmitButton').props.pinned, true);
  button(nodes, 'Select claim expenses').props.onPress();
  nodes = await f.render();
  assert.equal(nodes.find(node => node.type === 'ExpenseCatalogue').props.numColumns, 1);
  const addMeals = button(nodes, 'Add Meals').props.onPress;
  addMeals();
  nodes = await f.render();
  nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Amount for Meals 1').props.onChangeText('1,125.50');
  assert.equal(button(nodes, 'Add Meals'), undefined);
  assert.doesNotMatch(text(nodes), /Add another/);
  addMeals(); // A stale or repeated tap must not insert the same expense type twice.
  nodes = await f.render();
  assert.equal(nodes.filter(node => node.type === 'TextInput' && node.props.accessibilityLabel?.startsWith('Amount for Meals')).length, 1);
  button(nodes, 'Add Parking').props.onPress();
  nodes = await f.render();
  nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Amount for Parking 1').props.onChangeText('50');
  nodes = await f.render();
  assert.equal(nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Amount for Meals 1').props.value, '1,125.50');
  confirmExpensesButton(nodes).props.onPress();
  nodes = await f.render();
  assert.equal(f.state.submissions.length, 0);
  assert.match(text(nodes), /1,175.50/);
  assert.doesNotMatch(text(nodes), /Expense date|Description/);
  assert.equal(nodes.filter(node => node.type === 'TextInput').length, 1, 'only Remarks is editable on the review screen');
  await nodes.find(node => node.type === 'ExpenseRequest').props.onRefresh();
  nodes = await f.render();
  assert.match(text(nodes), /1,175.50/);
  await nodes.find(node => node.type === 'SubmitButton').props.onPress();
  assert.equal(f.state.submissions.length, 1);
  const [tripName, payload, scope] = f.state.submissions[0];
  assert.equal(tripName, 'TRIP/A'); assert.equal(scope, 'site|driver');
  assert.equal(payload.expenses.length, 2);
  assert.equal('description' in payload.expenses[0], false);
  assert.equal(payload.expenses[0].amount, 1125.5);
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  assert.equal(payload.expenses[0].expense_date, today);
  assert.equal(payload.expenses[1].expense_date, today);
  nodes = await f.render();
  assert.equal(nodes.find(node => node.type === 'ExpenseClaimResult').props.created.name, 'EXP-1');
  assert.equal(nodes.some(node => node.type === 'SubmitButton'), false);
});

test('expense picker cancels changes, rejects nonfinite amounts and supports searching and live choice refresh', async () => {
  const f = await expenseClaimForm();
  let nodes = await f.render();
  button(nodes, 'Select claim expenses').props.onPress(); nodes = await f.render();
  button(nodes, 'Add Meals').props.onPress(); nodes = await f.render();
  nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Amount for Meals 1').props.onChangeText('Infinity');
  nodes = await f.render(); confirmExpensesButton(nodes).props.onPress(); nodes = await f.render();
  assert.match(text(nodes), /amount greater than zero/);
  f.state.types.push('Tolls');
  nodes.find(node => node.type === 'ExpenseCatalogue').props.onRefresh(); nodes = await f.render();
  assert.ok(button(nodes, 'Add Tolls'));
  nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Search expense types').props.onChangeText('parking');
  nodes = await f.render(); assert.ok(button(nodes, 'Add Parking')); assert.equal(button(nodes, 'Add Meals'), undefined);
  nodes.find(node => node.type === 'Modal').props.onRequestClose(); nodes = await f.render();
  assert.match(text(nodes), /Choose expenses for this claim/);
  assert.equal(f.state.submissions.length, 0);
});

test('expense submission blocks empty claims and duplicate taps; retries retain the same idempotency key', async () => {
  const f = await expenseClaimForm();
  let nodes = await f.render();
  await nodes.find(node => node.type === 'SubmitButton').props.onPress(); nodes = await f.render();
  assert.match(text(nodes), /Select at least one expense/);
  button(nodes, 'Select claim expenses').props.onPress(); nodes = await f.render();
  button(nodes, 'Add Meals').props.onPress(); nodes = await f.render();
  nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Amount for Meals 1').props.onChangeText('20');
  nodes = await f.render(); confirmExpensesButton(nodes).props.onPress(); nodes = await f.render();
  let fail;
  f.state.submitHook = () => new Promise((_resolve, reject) => { fail = reject; });
  const submit = nodes.find(node => node.type === 'SubmitButton').props.onPress;
  const first = submit(); await new Promise(setImmediate); await submit();
  assert.equal(f.state.submissions.length, 1);
  fail(Error('Offline')); await first;
  f.state.submitHook = null; nodes = await f.render();
  await nodes.find(node => node.type === 'SubmitButton').props.onPress();
  assert.equal(f.state.submissions[0][1].request_id, f.state.submissions[1][1].request_id);
});

test('expense API binds submission to the account that owns the draft', async () => {
  const calls = [];
  const api = load('src/features/requests/api.ts', {
    '../../auth/session': { callMobileMethod: async (...args) => { calls.push(args); return {}; } },
    '../../storage/onboarding': { getOnboardingRecord: async () => ({ installationId: 'I', deviceIdentifier: 'D' }) },
  });
  await api.createExpenseClaim('TRIP', { expenses: [] }, 'site|driver');
  assert.equal(calls[0][0], 'vuna_transport.api.create_mobile_trip_expense_claim');
  assert.equal(calls[0][4], 'site|driver');
});

test('created expense claim shows read-only actual workflow details and clears on workspace lock', async () => {
  const h = harness();
  const state = { scope: 'site|driver' };
  const props = { created: { name: 'EXP-1', doctype: 'Expense Claim', status: 'Draft' }, ownerScope: 'site|driver', expenses: [{ id: 'ROW', expenseType: 'Meals', amount: '20', expenseDate: '2026-01-01', description: '' }], remarks: 'Trip expenses', tripName: 'TRIP' };
  const { ExpenseClaimResult } = load('src/features/requests/expense_claim_result.tsx', {
    ...h.dependencies,
    '../../auth/session': { subscribeToSessionChange: callback => { state.session = callback; return () => {}; } },
    '../../auth/offline_workspace': { subscribeToOfflineWorkspace: callback => { state.workspace = callback; return () => {}; } },
    '../../offline/cache': { getOfflineScope: async () => state.scope },
    '../../offline/request_repository': { loadMobileRequestDetails: async (kind, name, refresh) => {
      assert.equal(kind, 'Expense Claim'); assert.equal(name, 'EXP-1'); assert.equal(refresh, true);
      return { data: { ...props.created, currency: 'KES', delivery_trip: 'TRIP', amount: 20, items: [{ expense_type: 'Meals', amount: 20, expense_date: '2026-01-01' }] } };
    } },
    '../../shared/theme': theme,
    './expense_amount': expenseAmount,
    './components': { RequestScreen: ({ title, children, error }) => jsx('ExpenseDetails', { title, children: [jsx('Text', { children: error }), children] }) },
  });
  const render = () => h.render(() => ExpenseClaimResult(props));
  let nodes = await render();
  assert.equal(nodes.find(node => node.type === 'ExpenseDetails').props.title, 'EXP-1');
  assert.match(text(nodes), /Read-only/); assert.match(text(nodes), /Draft/); assert.match(text(nodes), /Meals/); assert.match(text(nodes), /20.00/);
  assert.doesNotMatch(text(nodes), /Approved|Tap to return/);
  assert.equal(nodes.some(node => node.type === 'TextInput' || node.type === 'Pressable'), false);
  state.scope = null; state.workspace(); nodes = await render();
  assert.equal(nodes.find(node => node.type === 'ExpenseDetails').props.title, 'Expense Claim');
  assert.doesNotMatch(text(nodes), /Meals|20.00|Trip expenses/);
});

async function materialRequestResult(status = 'Completed') {
  const h = harness();
  const state = {
    scope: 'site|driver', callbacks: {}, routes: [], syncing: false,
    saved: { operationId: 'PRIVATE-OP-ID', status, draft: {
      tripName: 'TRIP/A', occurredAt: '2026-12-30T11:40:51Z',
      payload: { items: [{ item_code: 'GLOVES', qty: 2 }], remarks: 'Supplies for tomorrow' },
      server_result: { doctype: 'Material Request', name: 'MR-0001', status: 'Draft' },
    } },
    detail: { name: 'MR-0001', doctype: 'Material Request', status: 'Draft', items: [{ item_code: 'GLOVES', item_name: 'Work gloves', qty: 2, uom: 'Pair' }] },
  };
  const { MaterialRequestResult } = load('src/features/requests/material_request_result.tsx', {
    ...h.dependencies,
    'expo-router': { router: { replace: value => state.routes.push(value), push: value => state.routes.push(value) } },
    '../../auth/session': { subscribeToSessionChange: callback => { state.callbacks.session = callback; return () => {}; } },
    '../../auth/offline_workspace': { subscribeToOfflineWorkspace: callback => { state.callbacks.workspace = callback; return () => {}; } },
    '../../offline/cache': { getOfflineScope: async () => state.scope },
    '../../offline/driver_request_repository': {
      reviewDriverAction: async (id, type, tripName) => { assert.equal(id, 'PRIVATE-OP-ID'); assert.equal(type, 'create_material_request'); assert.equal(tripName, 'TRIP/A'); return state.saved; },
      loadDriverMaterialOptions: async () => ({ items: [{ name: 'GLOVES', item_name: 'Work gloves', stock_uom: 'Pair' }] }),
    },
    '../../offline/request_repository': { loadMobileRequestDetails: async (doctype, name, refresh) => {
      assert.equal(doctype, 'Material Request'); assert.equal(name, 'MR-0001'); assert.equal(refresh, true);
      if (state.detailHook) await state.detailHook();
      return { data: state.detail };
    } },
    '../../offline/sync_activity': { getSyncActivity: () => ({ isSyncing: state.syncing }), subscribeToSyncActivity: callback => { state.callbacks.sync = callback; return () => {}; } },
    '../../shared/theme': theme,
    '../trips/components': { formatDateTime: () => '30 Dec 2026, 14:40' },
    './components': { RequestScreen: ({ children, footer, error, onRefresh, title }) => jsx('RequestScreen', { title, onRefresh, children: [jsx('Text', { children: error }), children, footer] }), SubmitButton: 'SubmitButton' },
  });
  return { state, render: () => h.render(() => MaterialRequestResult({ saved: state.saved, tripName: 'TRIP/A' })) };
}

test('submitted request shows real document details without UUIDs, editing or unnecessary sync actions', async () => {
  const f = await materialRequestResult();
  const nodes = await f.render();
  assert.equal(nodes.find(node => node.type === 'RequestScreen').props.title, 'MR-0001');
  assert.doesNotMatch(text(nodes), /MR-0001/, 'document number is not duplicated in the content');
  assert.match(text(nodes), /Read-only/);
  assert.match(text(nodes), /Requested items/);
  assert.ok(nodes.some(node => node.type === 'Icon' && node.props.name === 'lock-closed-outline'));
  assert.match(text(nodes), /Draft/);
  assert.match(text(nodes), /Work gloves/);
  assert.match(text(nodes), /Pair/);
  assert.match(text(nodes), /Supplies for tomorrow/);
  assert.doesNotMatch(text(nodes), /PRIVATE-OP-ID|T11:40|Synced|Sync Center|incident history|Approved/);
  assert.equal(nodes.some(node => node.type === 'TextInput'), false);
  assert.equal(nodes.some(node => node.type === 'SubmitButton'), false);
  assert.doesNotMatch(text(nodes), /Back to trip/);
  assert.deepEqual(f.state.routes, []);
});

test('offline request details remain read-only and become real document details after background sync', async () => {
  const f = await materialRequestResult('Pending');
  let nodes = await f.render();
  assert.match(text(nodes), /Saved offline/);
  assert.match(text(nodes), /Read-only/);
  assert.equal(nodes.find(node => node.type === 'RequestScreen').props.title, 'Material Request');
  assert.match(text(nodes), /Work gloves/);
  assert.doesNotMatch(text(nodes), /MR-0001|PRIVATE-OP-ID|Approved/);
  f.state.syncing = true; f.state.callbacks.sync();
  f.state.saved = { ...f.state.saved, status: 'Completed' };
  f.state.syncing = false; f.state.callbacks.sync();
  nodes = await f.render();
  assert.equal(nodes.find(node => node.type === 'RequestScreen').props.title, 'MR-0001');
  assert.match(text(nodes), /Draft/);
  assert.doesNotMatch(text(nodes), /Saved offline/);
});

test('request review offers Sync Center only for attention and clears details when the workspace locks', async () => {
  const f = await materialRequestResult('Needs Attention');
  let nodes = await f.render();
  assert.match(text(nodes), /Needs attention/);
  const review = nodes.find(node => node.type === 'Pressable');
  review.props.onPress();
  assert.deepEqual(f.state.routes, ['/sync-center']);
  f.state.scope = null; f.state.callbacks.workspace();
  nodes = await f.render();
  assert.doesNotMatch(text(nodes), /Work gloves|Supplies for tomorrow|MR-0001/);
  assert.equal(nodes.some(node => node.type === 'SubmitButton'), false);
});

test('a late request-detail response cannot reappear after switching or locking the workspace', async () => {
  const f = await materialRequestResult();
  await f.render();
  let finish;
  f.state.detailHook = () => new Promise(resolve => { finish = resolve; });
  let nodes = await f.render();
  nodes.find(node => node.type === 'RequestScreen').props.onRefresh();
  await new Promise(setImmediate);
  f.state.scope = null; f.state.callbacks.session();
  finish();
  nodes = await f.render();
  assert.doesNotMatch(text(nodes), /MR-0001|Work gloves|Supplies for tomorrow/);
});

async function stopActionsScreen({ pending = {}, statuses = ['Ready', 'Ready'] } = {}) {
  const h = harness(), calls = [];
  const model = load('src/features/trips/task_model.ts', {});
  const components = load('src/features/trips/task_components.tsx', {
    ...h.dependencies,
    'expo-linking': { openURL() {} },
    './components': h.components,
    './map_model': load('src/features/trips/map_model.ts', {}),
    './task_model': model,
    '../../shared/theme': theme,
    './use_stop_navigation': { useStopNavigation: () => () => {} },
  });
  const work = { source: 'server', trip: { name: 'TRIP/A' }, pending, stop: {
    name: 'STOP/B', customer: 'BKN Distributors', delivery_note: 'DN-1', customer_address: 'Kerogine, Meru',
    tasks: [
      { name: 'DELIVERY', task_type: 'Customer Delivery', status: statuses[0], delivery_note: 'DN-1' },
      { name: 'PICKUP', task_type: 'Return Pickup', status: statuses[1], return_request: 'RR-1', items: [{ item_code: 'MILK' }] },
    ],
  } };
  const screen = load('src/features/trips/stop_tasks_screen.tsx', {
    ...h.dependencies,
    'expo-router': { ...h.dependencies['expo-router'], router: h.dependencies['expo-router'].useRouter(), useLocalSearchParams: () => ({ tripName: 'TRIP/A', stopName: 'STOP/B' }) },
    '../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    './components': h.components,
    './task_components': components,
    './task_model': model,
    './task_repository': { loadStopWork: async (...args) => { calls.push(args); return work; } },
    '../../offline/transport_proof_repository': { loadTransportProof: async () => ({}) },
    '../../shared/theme': theme,
    '../../offline/connectivity': { useConnectivity: () => ({ isOffline: false }) },
    '../../offline/use_trip_work_refresh': { useTripWorkRefresh: callback => h.dependencies.react.useEffect(() => { void callback(); }, [callback]) },
  }).default;
  return { ...h, calls, components, render: () => h.render(screen) };
}

test('stop overview uses trip-style progress cards while preserving delivery, pickup and refresh routes', async () => {
  const f = await stopActionsScreen();
  const nodes = await f.render();
  assert.match(text(nodes), /BKN Distributors/);
  assert.doesNotMatch(text(nodes), /Actions at this stop/);
  const progress = nodes.find(node => node.props.accessibilityLabel === 'Stop progress');
  assert.equal(progress.props.accessibilityValue.text, '0 of 2 actions recorded');
  const delivery = button(nodes, 'Customer delivery, DN-1, Ready');
  const pickup = button(nodes, 'Collect returns, RR-1, Ready');
  assert.ok(delivery.props.style({ pressed: false }).some(style => style?.borderColor === theme.colors.primary));
  delivery.props.onPress();
  pickup.props.onPress();
  assert.deepEqual(f.routes, ['/trips/TRIP%2FA/stops/STOP%2FB', '/trips/TRIP%2FA/tasks/PICKUP?stopName=STOP%2FB']);
  nodes.find(node => node.type === 'ScrollView').props.refreshControl.props.onRefresh();
  await new Promise(setImmediate);
  assert.equal(f.calls.at(-1)[2], true);
});

test('completed stop actions keep their progress rail and queued pickups still link Sync Center', async () => {
  const f = await stopActionsScreen({ statuses: ['Completed', 'Ready'], pending: { PICKUP: 'Pending' } });
  const nodes = await f.render();
  assert.equal(nodes.find(node => node.props.accessibilityLabel === 'Stop progress').props.accessibilityValue.now, 50);
  assert.ok(nodes.some(node => node.type === 'View' && Array.isArray(node.props.style) && node.props.style.some(style => style?.backgroundColor === theme.colors.success)));
  assert.match(text(nodes), /Awaiting Sync/);
  assert.doesNotMatch(text(nodes), /Next action/);
  const sync = nodes.find(node => node.type === 'Pressable' && node.props.children?.props?.children === 'Open Sync Center');
  sync.props.onPress();
  assert.equal(f.routes[0], '/sync-center');
});

test('Home keeps cached trips, opens exact trip IDs, and retains sync access', async () => {
  const f = await dashboard({ offline: true, trips: [trip('TRIP/A', 'In Transit')] });
  const nodes = await f.render();
  assert.match(text(nodes), /Good day, Jane\./);
  assert.doesNotMatch(text(nodes), /Your trips/);
  assert.match(text(nodes), /Continue/);
  assert.match(text(nodes), /1\s+of\s+3\s+stops completed/);
  assert.doesNotMatch(text(nodes), /%/);
  assert.equal(nodes.find(node => node.props.accessibilityRole === 'progressbar').props.accessibilityValue.now, 33);
  assert.ok(nodes.some(node => node.type === 'SyncStatusPill'));
  assert.deepEqual(f.state.watchers, [false]);
  button(nodes, 'Open trip TRIP/A, KDT 900Y, In Transit').props.onPress();
  assert.deepEqual(f.routes, ['/trips/TRIP%2FA']);
});

test('search finds completed trips without expanding history and clearing restores active work', async () => {
  const f = await dashboard({ trips: [trip('ACTIVE'), trip('DONE', 'Completed')] });
  let nodes = await f.render();
  assert.ok(button(nodes, 'Open trip ACTIVE, KDT 900Y, Scheduled'));
  assert.equal(button(nodes, 'Open trip DONE, KDT 900Y, Completed'), undefined);
  nodes.find(node => node.type === 'TextInput').props.onChangeText('done');
  nodes = await f.render();
  assert.ok(button(nodes, 'Open trip DONE, KDT 900Y, Completed'));
  assert.equal(button(nodes, 'Open trip ACTIVE, KDT 900Y, Scheduled'), undefined);
  button(nodes, 'Clear trip search').props.onPress();
  nodes = await f.render();
  assert.ok(button(nodes, 'Open trip ACTIVE, KDT 900Y, Scheduled'));
  nodes.find(node => node.type === 'Pressable' && node.props.accessibilityState?.expanded === false).props.onPress();
  nodes = await f.render();
  assert.ok(button(nodes, 'Open trip DONE, KDT 900Y, Completed'));
});

test('load failures are retryable and do not also claim that no trips are assigned', async () => {
  const f = await dashboard({ error: 'No connection. Saved work is unavailable.' });
  let nodes = await f.render();
  assert.match(text(nodes), /No connection/);
  assert.doesNotMatch(text(nodes), /No assigned trips yet/);
  f.state.error = '';
  f.state.trips = [trip('RECOVERED')];
  nodes.find(node => node.type === 'Pressable' && node.props.children?.props?.children === 'Try again').props.onPress();
  nodes = await f.render();
  assert.ok(button(nodes, 'Open trip RECOVERED, KDT 900Y, Scheduled'));
  assert.equal(f.state.calls[1][2], true);
});

test('unlinked and empty profiles show distinct states rather than duplicate instructions', async () => {
  const unlinked = await dashboard({ linked: false });
  const unlinkedNodes = await unlinked.render();
  assert.match(text(unlinkedNodes), /driver profile is not linked/);
  assert.doesNotMatch(text(unlinkedNodes), /No assigned trips yet/);
  const empty = await dashboard();
  assert.match(text(await empty.render()), /No assigned trips yet/);
});

async function tripScreen(data, params = {}) {
  const h = harness();
  h.dependencies['expo-router'].useLocalSearchParams = () => ({ tripName: 'TRIP/A', ...params });
  const actions = [];
  const screen = load('src/app/trips/[tripName]/index.tsx', {
    ...h.dependencies,
    '../../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    '../../../features/trips/components': h.components,
    '../../../features/requests/components': { TaskErrorBanner: 'TaskErrorBanner' },
    '../../../offline/trip_repository': { loadTripDetails: async () => ({ data: { trip: data } }) },
    '../../../offline/trip_actions': { recordTripAction: async (...args) => actions.push(args) },
    '../../../offline/trip_state': { canCompleteOfflineTrip: value => Boolean(value.actions?.can_complete) },
    '../../../shared/theme': theme,
    '../../../features/trips/trip_map': { TripMap: 'TripMap' },
  }).default;
  return { ...h, actions, render: () => h.render(screen) };
}

test('trip redesign preserves trip-action permissions and customer versus collection routing', async () => {
  const f = await tripScreen({ ...trip('TRIP/A', 'In Transit'), actions: { can_start: false, can_report_incident: true }, stops: [
    { name: 'CUSTOMER/A', idx: 1, customer: 'Customer', tasks: [{ task_type: 'Customer Delivery' }] },
    { name: 'PICKUP/B', idx: 2, location_label: 'Depot', tasks: [{ task_type: 'Return Pickup' }] },
  ] });
  let nodes = await f.render();
  assert.doesNotMatch(text(nodes), /Start trip|Complete trip/);
  assert.doesNotMatch(text(nodes), /%/);
  assert.ok(nodes.some(node => node.type === 'Path' && typeof node.props.strokeDashoffset === 'number'));
  assert.equal(nodes.find(node => node.props.accessibilityRole === 'progressbar').props.accessibilityValue.text, '1 of 3 stops completed');
  const stops = nodes.filter(node => node.type === 'Pressable' && typeof node.props.style === 'function');
  assert.equal(stops.length, 2);
  stops[0].props.onPress(); stops[1].props.onPress();
  assert.deepEqual(f.routes, ['/trips/TRIP%2FA/stops/CUSTOMER%2FA', '/trips/TRIP%2FA/transfers/PICKUP%2FB']);
  button(nodes, 'Show trip map').props.onPress();
  nodes = await f.render();
  assert.equal(f.routes.at(-1).pathname, '/trips/[tripName]/map');
  assert.equal(f.routes.at(-1).params.tripName, 'TRIP/A');
  assert.equal(nodes.find(node => node.type === 'TripMap'), undefined);
  assert.equal(button(nodes, 'Hide trip map'), undefined);
});

test('trip map loads the cached trip fullscreen, keeps the focused stop, and closes back to the list', async () => {
  const h = harness();
  h.dependencies['expo-router'].useLocalSearchParams = () => ({ tripName: 'TRIP/A', focusStop: 'STOP/B' });
  h.dependencies['expo-router'].useRouter = () => ({ canGoBack: () => true, back: () => h.routes.push('back') });
  const calls = [];
  const data = { ...trip('TRIP/A'), next_stop: 'STOP/A', stops: [{ name: 'STOP/B', idx: 2 }] };
  const screen = load('src/app/trips/[tripName]/map.tsx', {
    ...h.dependencies,
    '../../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    '../../../features/trips/components': h.components,
    '../../../features/trips/trip_map': { TripMap: 'TripMap' },
    '../../../offline/trip_repository': { loadTripDetails: async (...args) => { calls.push(args); return { data: { trip: data } }; } },
    '../../../shared/theme': theme,
  }).default;
  const nodes = await h.render(screen);
  const map = nodes.find(node => node.type === 'TripMap');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'TRIP/A');
  assert.equal(calls[0].length, 1); // No forced server refresh: downloaded trips remain available offline.
  assert.equal(map.props.fullscreen, true);
  assert.equal(map.props.activeStop, 'STOP/B');
  assert.equal(map.props.stops, data.stops);
  map.props.onClose();
  assert.deepEqual(h.routes, ['back']);
});

async function transportTaskScreen({ blocked = false, queued = false, submitted = false, taskType = 'Return Pickup', stopOverrides = {} } = {}) {
  const h = harness(), calls = [];
  h.dependencies['expo-router'].useLocalSearchParams = () => ({ tripName: 'TRIP/A', stopName: 'STOP/B', taskName: 'TASK' });
  const model = load('src/features/trips/task_model.ts', {});
  const task = { name: 'TASK', task_type: taskType, status: submitted ? 'Completed' : 'Ready', can_record_proof: !blocked, blocked_reason: blocked ? 'Awaiting approved stock movement' : undefined, reference_name: 'RR-1', party_name: 'Customer', items: [{ item_code: 'MILK', qty: 20, uom: 'Carton' }] };
  const work = { source: 'server', trip: { name: 'TRIP/A', actual_start: '2026-12-30' }, pending: queued ? { TASK: 'Pending' } : {}, stop: { name: 'STOP/B', customer: 'Customer', customer_address: 'Kerogine, Meru', contact_details: { mobile_no: '0700000000' }, tasks: [task], ...stopOverrides } };
  const proof = { name: 'POD', task: 'TASK', docstatus: submitted ? 1 : 0, reference_name: 'RR-1', items: [{ source_row: 'ROW', item_code: 'MILK', item_name: 'Milk', batch_no: 'B1', planned_qty: 20, qty: 18, uom: 'Carton' }] };
  const components = load('src/features/trips/task_components.tsx', {
    ...h.dependencies,
    'expo-linking': { openURL: url => calls.push(url) },
    './components': h.components,
    './map_model': load('src/features/trips/map_model.ts', {}),
    './task_model': model,
    '../../shared/theme': theme,
    './use_stop_navigation': { useStopNavigation: (tripName, stop) => () => calls.push({ tripName, stopName: stop.name }) },
  });
  const screen = load('src/features/trips/task_detail_screen.tsx', {
    ...h.dependencies,
    '../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    './components': h.components,
    './task_components': components,
    './task_model': model,
    './task_repository': { loadStopWork: async () => work },
    '../../offline/transport_proof_repository': { loadTransportProof: async () => ({ data: proof }) },
    '../../shared/theme': theme,
    '../proof-of-delivery/stop_proof_link': { StopProofLink: 'StopProofLink' },
    '../../offline/use_trip_work_refresh': { useTripWorkRefresh: callback => h.dependencies.react.useEffect(() => { void callback(); }, [callback]) },
  }).default;
  return { ...h, calls, render: () => h.render(screen) };
}

test('return collection matches delivery details with an on-demand map and one orange confirmation footer', async () => {
  const f = await transportTaskScreen();
  const nodes = await f.render();
  assert.match(text(nodes), /RR-1/);
  assert.match(text(nodes), /Customer/);
  assert.match(text(nodes), /Milk/);
  assert.match(text(nodes), /20\s+Carton/);
  assert.equal(nodes.some(node => node.type === 'TripMap'), false);
  const confirm = nodes.find(node => node.type === 'Pressable' && node.props.children?.some?.(child => child?.props?.children === 'Confirm collection'));
  assert.equal(confirm.props.style.backgroundColor, theme.colors.primary);
  confirm.props.onPress();
  assert.equal(f.routes[0], '/trips/TRIP%2FA/transfers/STOP%2FB?taskName=TASK');
  button(nodes, 'View pickup address on map').props.onPress();
  assert.equal(f.routes[1].pathname, '/trips/[tripName]/map');
  assert.equal(f.routes[1].params.focusStop, 'STOP/B');
  button(nodes, 'Open directions').props.onPress();
  assert.deepEqual(f.calls[0], { tripName: 'TRIP/A', stopName: 'STOP/B' });
  button(nodes, 'Call stop contact').props.onPress();
  assert.equal(f.calls[1], 'tel:0700000000');
  assert.equal(button(nodes, 'Stop actions'), undefined);
});

test('collection redesign preserves blocked, queued and submitted proof safeguards', async () => {
  for (const state of [{ blocked: true }, { queued: true }, { submitted: true }]) {
    const f = await transportTaskScreen(state);
    const nodes = await f.render();
    assert.ok(!nodes.some(node => node.type === 'Text' && node.props.children === 'Confirm collection'));
    if (state.blocked) assert.match(text(nodes), /Awaiting approved stock movement/);
    if (state.queued) {
      assert.match(text(nodes), /Handover saved on this device/);
      const sync = nodes.find(node => node.type === 'Pressable' && node.props.children?.props?.children === 'Open Sync Center');
      sync.props.onPress();
      assert.equal(f.routes[0], '/sync-center');
    }
    if (state.submitted) {
      assert.match(text(nodes), /Handover recorded/);
      assert.equal(nodes.find(node => node.type === 'StopProofLink').props.serverName, 'POD');
    }
  }
});

test('pickup direction availability follows address or coordinates without inventing a destination', async () => {
  for (const coordinates of [false, true]) {
    const f = await transportTaskScreen({ stopOverrides: { customer_address: '', ...(coordinates ? { lat: 0.05, lng: 37.65 } : {}) } });
    const nodes = await f.render();
    assert.equal(Boolean(button(nodes, 'Open directions')), coordinates);
    assert.equal(button(nodes, 'View pickup address on map').props.disabled, !coordinates);
  }
});

async function deliveryNoteScreen(stopOverrides = {}) {
  const h = harness();
  h.dependencies['expo-router'].useLocalSearchParams = () => ({ tripName: 'TRIP/A', stopName: 'STOP/B' });
  const calls = [];
  const data = {
    trip: { ...trip('TRIP/A', 'In Transit'), actual_start: '2026-12-30 08:00:00' },
    stop: { name: 'STOP/B', delivery_note: 'DN-1', customer: 'Customer', delivery_status: 'Pending', address_details: { city: 'Meru' }, ...stopOverrides },
    delivery_note: { name: 'DN-1', customer: 'Customer', items: [{ name: 'ROW', item_code: 'MILK', item_name: 'Milk', qty: 10, uom: 'Carton' }] },
  };
  const screen = load('src/app/trips/[tripName]/stops/[stopName]/index.tsx', {
    ...h.dependencies,
    'expo-linking': { openURL: value => calls.push(value) },
    '../../../../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    '../../../../../features/trips/components': h.components,
    '../../../../../features/trips/map_model': load('src/features/trips/map_model.ts', {}),
    '../../../../../features/trips/task_model': load('src/features/trips/task_model.ts', {}),
    '../../../../../offline/trip_repository': { loadDeliveryNoteDetails: async () => ({ data }) },
    '../../../../../shared/theme': theme,
    '../../../../../features/trips/use_stop_navigation': { useStopNavigation: (tripName, stop) => () => calls.push({ tripName, stop }) },
    '../../../../../features/proof-of-delivery/stop_proof_link': { StopProofLink: 'StopProofLink' },
  }).default;
  return { ...h, data, calls, render: () => h.render(screen) };
}

test('Delivery Note prioritizes items without mounting a map and opens directions only on demand', async () => {
  const f = await deliveryNoteScreen();
  const nodes = await f.render();
  assert.match(text(nodes), /Milk/);
  assert.match(text(nodes), /Complete delivery/);
  assert.equal(f.calls.length, 0);
  button(nodes, 'View delivery address on map').props.onPress();
  assert.equal(f.routes[0].pathname, '/trips/[tripName]/map');
  assert.equal(f.routes[0].params.tripName, 'TRIP/A');
  assert.equal(f.routes[0].params.focusStop, 'STOP/B');
  assert.ok(button(nodes, 'Open directions'));
  button(nodes, 'Open directions').props.onPress();
  assert.equal(f.calls[0].tripName, 'TRIP/A');
  assert.equal(f.calls[0].stop, f.data.stop);
  const complete = nodes.find(node => node.type === 'Pressable' && node.props.children?.some?.(child => child?.props?.children === 'Complete delivery'));
  complete.props.onPress();
  assert.equal(f.routes[1], '/trips/TRIP%2FA/stops/STOP%2FB/pod');
  assert.equal(complete.props.style.backgroundColor, theme.colors.primary);
});

test('Delivery Note directions support coordinates alone and hide when neither address nor coordinates exist', async () => {
  for (const coordinates of [true, false]) {
    const f = await deliveryNoteScreen({ address_details: null, ...(coordinates ? { lat: 0.05, lng: 37.65 } : {}) });
    const nodes = await f.render();
    assert.equal(Boolean(button(nodes, 'Open directions')), coordinates);
    assert.equal(button(nodes, 'View delivery address on map').props.disabled, !coordinates);
    assert.match(text(nodes), /Address unavailable/);
  }
});

test('a refreshed delivery exposes its newly assigned pickup without enabling a second failed proof', async () => {
  const f = await deliveryNoteScreen({
    can_complete_delivery: false,
    proof_of_delivery: { name: 'offline-proof', status: 'Needs Attention', docstatus: 0 },
    tasks: [{ name: 'PICKUP', task_type: 'Return Pickup', status: 'Ready' }],
  });
  const nodes = await f.render();
  assert.match(text(nodes), /Stop actions/);
  assert.match(text(nodes), /Needs attention in Sync Center/);
  assert.ok(!nodes.some(node => node.type === 'Text' && node.props.children === 'Complete delivery'));
  const actions = button(nodes, 'Stop actions');
  actions.props.onPress();
  assert.equal(f.routes[0], '/trips/TRIP%2FA/transfers/STOP%2FB');
});

async function podForm(queuedStatus, onSubmit, mode = 'customer') {
  const h = harness();
  const model = load('src/features/proof-of-delivery/form_model.ts', {});
  const initial = model.customerForm({ customer: 'Customer', delivery_note: 'DN', received_by: 'Jane', rejection_reasons: ['Damage'], items: [{ name: 'ROW', item_code: 'MILK', ordered_qty: 10, delivered_qty: 10, uom: 'Carton' }] });
  initial.mode = mode;
  const saved = [];
  const keyboardEvents = [];
  const form = load('src/features/proof-of-delivery/pod_form.tsx', {
    ...h.dependencies,
    'react-native': { ...native, Platform: { OS: 'android' }, Keyboard: { dismiss() {} } },
    'react-native-svg': { SvgXml: 'SvgXml' },
    '../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    '../requests/components': { FieldError: 'FieldError', TaskErrorBanner: 'TaskErrorBanner' },
    '../trips/components': h.components,
    '../trips/task_components': { useTaskFonts: () => [true] },
    './signature_pad': { SignaturePad: 'SignaturePad' },
    './form_model': model,
    '../../offline/evidence': { normalizeEvidencePhotos: () => [] },
    '../evidence/photo_picker': { EvidencePhotoPicker: 'EvidencePhotoPicker' },
    '../../shared/theme': theme,
    '../../shared/use_keyboard_scroll': { useKeyboardScroll: () => ({ onFocusCapture: () => keyboardEvents.push('focus'), onBlurCapture: () => keyboardEvents.push('blur') }) },
  }).PODForm;
  return { ...h, initial, saved, keyboardEvents, render: () => h.render(() => form({ initial, queuedStatus, onSubmit: async value => { saved.push(value); await onSubmit?.(value); } })) };
}

async function confirmationScreen(kind, failSave = false) {
  const h = harness(), events = [];
  const parameters = { tripName: 'TRIP/A', stopName: 'STOP/B', taskName: 'PICKUP' };
  const proof = { name: 'POD', docstatus: 0, task: 'PICKUP', task_type: 'Return Pickup', customer: 'Customer', delivery_note: 'DN', reference_name: 'RR', received_by: 'Jane', items: [] };
  const model = load('src/features/proof-of-delivery/form_model.ts', {});
  const screen = load(`src/features/proof-of-delivery/${kind}_confirmation.tsx`, {
    ...h.dependencies,
    'expo-router': { ...h.dependencies['expo-router'], router: h.dependencies['expo-router'].useRouter(), useLocalSearchParams: () => parameters },
    'expo-crypto': { randomUUID: () => 'REQUEST' },
    '../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    './submitted_evidence': { SubmittedEvidence: 'SubmittedEvidence' },
    './pod_form': { PODForm: 'PODForm' },
    './form_model': model,
    '../trips/components': h.components,
    '../trips/task_components': { taskStyles: {} },
    '../requests/components': { TaskErrorBanner: 'TaskErrorBanner' },
    '../evidence/photo_picker': { EvidencePhotoPicker: 'EvidencePhotoPicker' },
    '../../shared/device_location': { captureDeviceLocation: async () => { events.push('location'); return { status: 'Captured' }; } },
    '../../offline/cache': { getOfflineScope: async () => 'site|driver' },
    '../../offline/outbox': { getActiveOfflineOperation: async () => null },
    '../../offline/evidence': { normalizeEvidencePhotos: () => [] },
    './queue_evidence': { assertProofOwner: async scope => assert.equal(scope, 'site|driver') },
    './save_proof': { saveProofOnDevice: async (type, key, scope, photos, payload) => {
      assert.equal(type, kind === 'customer' ? 'submit_pod' : 'submit_transport_pod');
      assert.equal(scope, 'site|driver');
      assert.equal(payload([]).tripName, 'TRIP/A');
      events.push('save');
      if (failSave) throw Error('Device storage full');
      events.push('durable');
      return 'OPERATION';
    } },
    './after_submit': { afterProofSubmission: async (tripName, stopName, scope, taskName) => {
      assert.equal(events.at(-1), 'durable');
      assert.equal(tripName, 'TRIP/A'); assert.equal(stopName, 'STOP/B'); assert.equal(scope, 'site|driver');
      assert.equal(taskName, kind === 'customer' ? undefined : 'PICKUP');
      events.push('continue');
      return '/trips/TRIP%2FA/transfers/STOP%2FB?completed=1';
    } },
    '../../offline/trip_repository': {
      loadProofOfDeliveryDraft: async () => ({ data: proof }),
      loadTripDetails: async () => ({ data: { trip: { stops: [{ name: 'STOP/B', tasks: [{ name: 'PICKUP', can_record_proof: true }] }] } } }),
    },
    '../../offline/transport_proof_repository': { pendingTransportProof: async () => null, loadTransportProof: async () => ({ data: proof }) },
  }).default;
  const nodes = await h.render(screen);
  const form = nodes.find(node => node.type === 'PODForm');
  assert.ok(form);
  return { ...h, events, submit: () => form.props.onSubmit({ draft: form.props.initial, photos: [], signatureSvg: null }) };
}

test('delivery and pickup adapters continue only after their local proof is durable', async () => {
  for (const kind of ['customer', 'transport']) {
    const f = await confirmationScreen(kind);
    await f.submit();
    assert.deepEqual(f.events, ['location', 'save', 'durable', 'continue']);
    assert.deepEqual(f.routes, ['/trips/TRIP%2FA/transfers/STOP%2FB?completed=1']);
  }
});

test('a local save failure keeps both delivery and pickup forms open for recovery', async () => {
  for (const kind of ['customer', 'transport']) {
    const f = await confirmationScreen(kind, true);
    await assert.rejects(f.submit(), /Device storage full/);
    assert.deepEqual(f.routes, []);
    assert.deepEqual(f.events, ['location', 'save']);
  }
});

test('POD submission shows Submitting and blocks duplicate taps while local storage finishes', async () => {
  let finish;
  const f = await podForm(undefined, () => new Promise(resolve => { finish = resolve; }));
  let nodes = await f.render();
  const submit = nodes.find(node => node.type === 'Pressable' && node.props.children?.some?.(child => child?.props?.children === 'Submit'));
  submit.props.onPress();
  nodes = await f.render();
  assert.match(text(nodes), /Submitting…/);
  assert.doesNotMatch(text(nodes), /Saving proof|Saving on this phone/);
  submit.props.onPress();
  assert.equal(f.saved.length, 1);
  finish();
  nodes = await f.render();
  assert.doesNotMatch(text(nodes), /Submitting…/);
});

test('POD quantities, receiver, phone and remarks reveal the active field; Next focuses phone without submitting', async () => {
  const f = await podForm();
  const nodes = await f.render();
  for (const label of ['Accepted quantity in Carton for MILK', 'Rejected quantity in Carton for MILK', 'Receiver name', 'Phone number (optional)', 'Remarks']) {
    const input = nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === label);
    input.props.onFocus(); input.props.onBlur();
  }
  assert.equal(f.keyboardEvents.filter(event => event === 'focus').length, 5);
  assert.equal(f.keyboardEvents.filter(event => event === 'blur').length, 5);
  const phone = nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Phone number (optional)');
  let focused = false;
  phone.props.ref.current = { focus: () => { focused = true; } };
  const receiver = nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Receiver name');
  assert.equal(receiver.props.returnKeyType, 'next');
  receiver.props.onSubmitEditing();
  assert.equal(focused, true);
  assert.equal(f.saved.length, 0);
});

test('POD retains two-column quantities, outlined receiver fields and conditional rejection details', async () => {
  const f = await podForm();
  let nodes = await f.render();
  assert.doesNotMatch(text(nodes), /Time and current location|Goods Location|Rejection reason/);
  const accepted = nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Accepted quantity in Carton for MILK');
  const quantities = nodes.find(node => node.type === 'View' && node.props.children?.some?.(child => child?.props?.children?.includes?.(accepted)));
  assert.equal(quantities.props.style.flexDirection, 'row');
  const receiver = nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Receiver name');
  assert.equal(receiver.props.placeholder, undefined);
  assert.equal(receiver.props.style[0].borderWidth, 1);
  assert.ok(nodes.some(node => node.type === 'Text' && node.props.children === 'Receiver name' && node.props.style.position === 'absolute'));
  accepted.props.onChangeText('6');
  nodes = await f.render();
  assert.match(text(nodes), /Rejection reason/);
  assert.doesNotMatch(text(nodes), /Goods Location/);
  const acceptAll = nodes.find(node => node.type === 'Pressable' && node.props.children?.some?.(child => child?.props?.children === 'Accept all'));
  acceptAll.props.onPress();
  nodes = await f.render();
  assert.doesNotMatch(text(nodes), /Goods Location|Rejection reason/);
  const save = nodes.find(node => node.type === 'Pressable' && node.props.children?.some?.(child => child?.props?.children === 'Submit'));
  save.props.onPress();
  await f.render();
  assert.equal(f.saved.length, 1);
  assert.equal(f.saved[0].draft.items[0].accepted, '10');
  assert.equal(f.saved[0].draft.receivedBy, 'Jane');
});

test('queued PODs remain read-only after the layout refresh', async () => {
  const f = await podForm('Pending');
  const nodes = await f.render();
  assert.ok(nodes.filter(node => node.type === 'TextInput').every(node => node.props.editable === false));
  const save = nodes.find(node => node.type === 'Pressable' && node.props.children?.some?.(child => child?.props?.children === 'Submit'));
  assert.equal(save.props.disabled, true);
  save.props.onPress();
  await f.render();
  assert.equal(f.saved.length, 0);
});

test('pickup uncollected quantity is visibly calculated and the collected/requested summary updates live', async () => {
  const f = await podForm(undefined, undefined, 'pickup');
  f.initial.items[0].sourceDocument = 'MAT-DN-2026-00132';
  let nodes = await f.render();
  assert.doesNotMatch(text(nodes), /Requested:|Source:/);
  assert.ok(nodes.some(node => node.type === 'Text' && [node.props.children].flat(Infinity).join('') === 'MILK · MAT-DN-2026-00132'));
  const calculatedLabel = 'Uncollected quantity (calculated) in Carton for MILK';
  const calculated = nodes.find(node => node.props.accessibilityLabel === calculatedLabel);
  assert.equal(calculated.type, 'Text');
  assert.equal(calculated.props.accessibilityState.disabled, true);
  assert.equal(calculated.props.style[1].backgroundColor, theme.colors.divider);
  assert.equal(calculated.props.style[1].color, theme.colors.muted);
  assert.ok(!nodes.some(node => node.type === 'TextInput' && /Uncollected/.test(node.props.accessibilityLabel || '')));
  const collected = nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Collected quantity in Carton for MILK');
  assert.equal(collected.props.editable, true);
  collected.props.onChangeText('6');
  nodes = await f.render();
  assert.equal(nodes.find(node => node.props.accessibilityLabel === calculatedLabel).props.children, 4);
  const calculatedStyle = Object.assign({}, ...nodes.find(node => node.props.accessibilityLabel === calculatedLabel).props.style.filter(Boolean));
  assert.equal(calculatedStyle.backgroundColor, theme.colors.warningSoft);
  assert.equal(calculatedStyle.color, theme.colors.warning);
  const collectedStyle = Object.assign({}, ...nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Collected quantity in Carton for MILK').props.style.filter(Boolean));
  assert.equal(collectedStyle.backgroundColor, theme.colors.successSoft);
  assert.equal(collectedStyle.color, theme.colors.success);
  assert.match(text(nodes), /Collected\s+6\s+of\s+10\s+Carton/);
  collected.props.onChangeText('');
  nodes = await f.render();
  assert.equal(nodes.find(node => node.props.accessibilityLabel === calculatedLabel).props.children, '—');
  assert.match(text(nodes), /Collected\s+—\s+of\s+10\s+Carton/);
});

test('rejection picker searches, stores one reason, closes on selection and cancels without changes', async () => {
  const f = await podForm();
  f.initial.rejectionReasons.push('Expired');
  let nodes = await f.render();
  nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Rejected quantity in Carton for MILK').props.onChangeText('3');
  nodes = await f.render();
  assert.equal(nodes.some(node => node.type === 'TextInput' && /Rejection details/.test(node.props.accessibilityLabel || '')), false);
  assert.equal(button(nodes, 'Damage'), undefined);
  button(nodes, 'Select rejection reason for MILK').props.onPress();
  nodes = await f.render();
  nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Search rejection reasons').props.onChangeText('exp');
  nodes = await f.render();
  assert.equal(button(nodes, 'Damage'), undefined);
  button(nodes, 'Expired').props.onPress();
  nodes = await f.render();
  assert.equal(button(nodes, 'Close rejection reasons'), undefined);
  assert.match(text(nodes), /Expired/);
  button(nodes, 'Select rejection reason for MILK').props.onPress();
  nodes = await f.render();
  assert.equal(button(nodes, 'Expired').props.accessibilityState.selected, true);
  assert.equal(button(nodes, 'Damage').props.accessibilityState.selected, false);
  button(nodes, 'Close rejection reasons').props.onPress();
  nodes = await f.render();
  assert.match(text(nodes), /Expired/);
  assert.equal(f.saved.length, 0);
});

test('bulk reason dialog updates only rejected items and allows a per-item override', async () => {
  const f = await podForm();
  f.initial.items.push({ ...f.initial.items[0], id: 'SECOND', itemCode: 'OTHER' }, { ...f.initial.items[0], id: 'THIRD', itemCode: 'ACCEPTED' });
  f.initial.rejectionReasons.push('Expired');
  let nodes = await f.render();
  for (const code of ['MILK', 'OTHER']) {
    nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === `Rejected quantity in Carton for ${code}`).props.onChangeText('2');
    nodes = await f.render();
  }
  button(nodes, 'Apply rejection reason to all').props.onPress();
  nodes = await f.render();
  button(nodes, 'Damage').props.onPress();
  nodes = await f.render();
  button(nodes, 'Select rejection reason for OTHER').props.onPress();
  nodes = await f.render();
  button(nodes, 'Expired').props.onPress();
  nodes = await f.render();
  nodes.find(node => node.type === 'Pressable' && node.props.children?.some?.(child => child?.props?.children === 'Submit')).props.onPress();
  await f.render();
  assert.deepEqual(f.saved[0].draft.items.map(item => item.reason), ['Damage', 'Expired', undefined]);
  assert.equal(f.saved[0].draft.goodsLocation, 'Still With Vehicle');
  assert.doesNotMatch(text(nodes), /Goods Location/);
});

test('typing rejected adjusts accepted and switching back to accepted recalculates rejected', async () => {
  const f = await podForm();
  const quantity = (nodes, kind) => nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === `${kind} quantity in Carton for MILK`);
  let nodes = await f.render();
  assert.equal(quantity(nodes, 'Rejected').props.selectTextOnFocus, true);
  quantity(nodes, 'Rejected').props.onChangeText('3');
  nodes = await f.render();
  assert.equal(quantity(nodes, 'Accepted').props.value, '7');
  assert.equal(quantity(nodes, 'Rejected').props.value, '3');
  assert.doesNotMatch(text(nodes), /Goods Location/);
  quantity(nodes, 'Accepted').props.onChangeText('6');
  nodes = await f.render();
  assert.equal(quantity(nodes, 'Rejected').props.value, '4');
  quantity(nodes, 'Rejected').props.onChangeText('');
  nodes = await f.render();
  assert.equal(quantity(nodes, 'Rejected').props.value, '');
  assert.equal(quantity(nodes, 'Accepted').props.value, '6');
  assert.equal(nodes.some(node => node.type === 'FieldError' && /between 0 and 10/.test(node.props.message || '')), false);
  quantity(nodes, 'Rejected').props.onChangeText('13');
  nodes = await f.render();
  assert.equal(quantity(nodes, 'Accepted').props.value, '6');
  assert.equal(quantity(nodes, 'Rejected').props.value, '');
  assert.ok(nodes.some(node => node.type === 'FieldError' && /between 0 and 10/.test(node.props.message || '')));
  quantity(nodes, 'Rejected').props.onChangeText('0');
  nodes = await f.render();
  assert.equal(quantity(nodes, 'Accepted').props.value, '10');
  assert.doesNotMatch(text(nodes), /Goods Location|Rejection reason/);
});

test('signature dialog commits only on Done and cancellation preserves the previous signature', async () => {
  const f = await podForm();
  let nodes = await f.render();
  assert.equal(nodes.some(node => node.type === 'SignaturePad'), false);
  button(nodes, 'Add signature').props.onPress();
  nodes = await f.render();
  assert.equal(button(nodes, 'Use signature').props.disabled, true);
  nodes.find(node => node.type === 'SignaturePad').props.onChange('<svg>signed</svg>');
  nodes = await f.render();
  button(nodes, 'Use signature').props.onPress();
  nodes = await f.render();
  assert.equal(nodes.some(node => node.type === 'SignaturePad'), false);
  assert.equal(nodes.find(node => node.type === 'SvgXml').props.xml, '<svg>signed</svg>');
  button(nodes, 'Replace signature').props.onPress();
  nodes = await f.render();
  nodes.find(node => node.type === 'SignaturePad').props.onChange('<svg>unfinished replacement</svg>');
  button(nodes, 'Cancel signature').props.onPress();
  nodes = await f.render();
  assert.equal(nodes.find(node => node.type === 'SvgXml').props.xml, '<svg>signed</svg>');
  assert.equal(f.saved.length, 0);
});

test('start action still uses the offline trip-action service and completed trips cannot create requests', async () => {
  const f = await tripScreen({ ...trip('TRIP/A'), actions: { can_start: true } });
  let nodes = await f.render();
  nodes.find(node => node.type === 'Pressable' && Array.isArray(node.props.children) && node.props.children.some(child => child.type === 'Text' && child.props.children === 'Start trip')).props.onPress();
  await f.render();
  assert.equal(f.actions[0][0], 'TRIP/A');
  assert.equal(f.actions[0][1], 'start_trip');
  const completed = await tripScreen({ ...trip('TRIP/A', 'Completed'), actions: { can_start: false, can_report_incident: false } });
  nodes = await completed.render();
  assert.doesNotMatch(text(nodes), /New request|Incident/);
  assert.match(text(nodes), /Requests/);
  button(nodes, 'Trip requests').props.onPress();
  assert.deepEqual(completed.routes, ['/trips/TRIP%2FA/requests']);
  assert.equal(button(nodes, 'New request'), undefined);
  assert.equal(button(nodes, 'New material request'), undefined);
  assert.equal(button(nodes, 'New expense claim'), undefined);
});

test('three equal-width trip actions stay in one row and keep request viewing direct', async () => {
  const f = await tripScreen({ ...trip('TRIP/A', 'In Transit'), actions: { can_report_incident: true } });
  let nodes = await f.render();
  const requests = button(nodes, 'Trip requests');
  const toolbar = nodes.find(node => node.type === 'View' && Array.isArray(node.props.children) && node.props.children.includes(requests));
  const controls = toolbar.props.children.filter(node => node?.type === 'Pressable');
  assert.equal(controls.length, 3);
  assert.equal(toolbar.props.style.flexDirection, 'row');
  assert.equal(toolbar.props.style.flexWrap, undefined);
  for (const control of controls) {
    const style = Object.assign({}, ...[control.props.style].flat());
    assert.equal(style.flex, 1);
    assert.equal(style.flexBasis, 0);
    assert.ok(style.minHeight >= 48);
  }
  const create = button(nodes, 'New request');
  assert.equal(Object.assign({}, ...create.props.style).backgroundColor, theme.colors.primarySoft);
  assert.equal(Object.assign({}, ...create.props.style).borderColor, theme.colors.primaryBorder);
  assert.equal(create.props.children[0].props.color, theme.colors.primary);
  assert.equal(Object.assign({}, ...create.props.children[1].props.style).color, theme.colors.primary);
  const incident = button(nodes, 'Report incident');
  assert.equal(Object.assign({}, ...incident.props.style).backgroundColor, theme.colors.dangerSoft);
  assert.equal(Object.assign({}, ...incident.props.style).borderColor, theme.colors.dangerBorder);
  assert.equal(Object.assign({}, ...incident.props.children[1].props.style).color, theme.colors.danger);
  requests.props.onPress();
  assert.equal(f.routes.pop(), '/trips/TRIP%2FA/requests');
  assert.equal(button(nodes, 'New material request'), undefined);
  button(nodes, 'Report incident').props.onPress();
  assert.equal(f.routes.pop(), '/trips/TRIP%2FA/incidents');
  for (const [label, route] of [
    ['New material request', 'requests/material-request'],
    ['New expense claim', 'requests/expense-claim'],
  ]) {
    button(nodes, 'New request').props.onPress();
    nodes = await f.render();
    assert.ok(button(nodes, 'Close new request menu'));
    button(nodes, label).props.onPress();
    nodes = await f.render();
    assert.equal(f.routes.pop(), `/trips/TRIP%2FA/${route}`);
    assert.equal(button(nodes, 'New material request'), undefined);
  }
  button(nodes, 'New request').props.onPress();
  nodes = await f.render();
  button(nodes, 'Close new request menu').props.onPress();
  nodes = await f.render();
  assert.equal(button(nodes, 'New material request'), undefined);
  assert.equal(f.actions.length, 0);
});

test('Next stop follows the supplied route pointer, not a focused completed stop, without changing order or statuses', async () => {
  const data = { ...trip('TRIP/A', 'In Transit'), next_stop: 'NEXT', stops: [
    { name: 'DONE', idx: 1, customer: 'Finished customer', visited: 1, delivery_status: 'Rejected' },
    { name: 'NEXT', idx: 2, customer: 'Next customer', visited: 0, delivery_status: 'Pending' },
    { name: 'LATER', idx: 3, customer: 'Later customer', visited: 0, delivery_status: 'Pending' },
  ] };
  const before = JSON.stringify(data);
  const f = await tripScreen(data, { focusStop: 'DONE' });
  const nodes = await f.render();
  const cards = nodes.filter(node => node.type === 'Pressable' && typeof node.props.style === 'function');
  assert.equal(cards.length, 3);
  const labels = nodes.filter(node => node.type === 'Text').map(node => node.props.children);
  assert.equal(labels.filter(label => label === 'Next stop').length, 1);
  assert.ok(labels.indexOf('Rejected') < labels.indexOf('Next stop'));
  assert.ok(labels.indexOf('Next stop') < labels.indexOf('Next customer'));
  assert.ok(labels.indexOf('Next customer') < labels.indexOf('Later customer'));
  for (const card of cards) card.props.onPress();
  assert.deepEqual(f.routes, ['/trips/TRIP%2FA/stops/DONE', '/trips/TRIP%2FA/stops/NEXT', '/trips/TRIP%2FA/stops/LATER']);
  assert.equal(JSON.stringify(data), before);
  const finished = await tripScreen({ ...data, status: 'Completed', actual_completion: '2026-12-30 10:00:00' });
  assert.doesNotMatch(text(await finished.render()), /Next stop/);
});

test('stop cards retain progress lines for both visited and pending stops without changing their outcomes', async () => {
  const h = harness();
  for (const visited of [0, 1]) {
    const stop = { name: 'STOP', idx: 1, customer: 'Customer', visited, delivery_status: visited ? 'Rejected' : 'Pending' };
    const before = JSON.stringify(stop);
    const nodes = await h.render(() => h.components.DeliveryStopCard({ stop, onPress() {} }));
    const line = nodes.find(node => node.type === 'View' && Array.isArray(node.props.style) && node.props.style[0]?.width === 2);
    assert.ok(line);
    const style = Object.assign({}, ...line.props.style.filter(Boolean));
    assert.equal(style.backgroundColor, visited ? theme.colors.success : theme.colors.divider);
    assert.ok(style.minHeight >= 36);
    assert.match(text(nodes), new RegExp(stop.delivery_status));
    assert.equal(JSON.stringify(stop), before);
  }
});

test('trip semicircle shows fractional progress, complete single stops and an empty route safely', async () => {
  const h = harness();
  for (const [completed, total, percent, caption] of [[1, 3, 33, 'STOPS'], [1, 1, 100, 'STOP'], [0, 0, 0, 'STOPS']]) {
    const nodes = await h.render(() => h.components.SemiCircleTripProgress({ completed, total }));
    const progress = nodes.find(node => node.props.accessibilityRole === 'progressbar');
    assert.equal(progress.props.accessibilityValue.now, percent);
    assert.equal(progress.props.accessibilityValue.text, `${completed} of ${total} stops completed`);
    const arc = nodes.find(node => node.type === 'Path' && typeof node.props.strokeDashoffset === 'number');
    assert.ok(Number.isFinite(arc.props.strokeDashoffset));
    assert.ok(arc.props.strokeDashoffset >= 0);
    if (percent === 100) assert.equal(arc.props.strokeDashoffset, 0);
    const fraction = nodes.find(node => node.type === 'Text' && Array.isArray(node.props.children) && node.props.children[1] === '/');
    assert.equal(fraction.props.children.join(''), `${completed}/${total}`);
    assert.ok(nodes.some(node => node.type === 'Text' && node.props.children === caption));
  }
});
