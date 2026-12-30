const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const jsx = (type, props) => ({ type, props });
const native = Object.fromEntries(['ActivityIndicator', 'Image', 'Modal', 'Pressable', 'RefreshControl', 'ScrollView', 'Text', 'TextInput', 'View'].map(name => [name, name]));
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
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; },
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
    '../../offline/connectivity': { useConnectivity: () => ({ isOffline: offline, isResolved: true }) },
    '../../offline/home_refresh': { watchAssignedTrips: (callback, online) => { state.watchers.push(online); void callback(); return () => {}; } },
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
const button = (nodes, label) => nodes.find(node => node.type === 'Pressable' && node.props.accessibilityLabel === label);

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
