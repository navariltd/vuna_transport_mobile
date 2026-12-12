const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const source = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
function safeScreen() {
  const exports = {};
  const jsx = (type, props) => ({ type, props });
  const dependencies = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View', StyleSheet: { create: (styles) => styles } },
    'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
  };
  vm.runInNewContext(ts.transpileModule(source('src/shared/safe_screen.tsx'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, require: (name) => { assert.ok(name in dependencies, name); return dependencies[name]; } });
  return exports.SafeScreen;
}

test('screen insets surround a separate content frame, including absolute footer children', () => {
  const screen = safeScreen();
  const content = [{ type: 'ScrollView' }, { type: 'Footer', style: { position: 'absolute', bottom: 0 } }];
  const result = screen({ children: content, style: { backgroundColor: 'paper' } });
  assert.equal(result.type, 'SafeAreaView');
  assert.deepEqual(Array.from(result.props.edges), ['top', 'right', 'bottom', 'left']);
  assert.equal(result.props.style[1].backgroundColor, 'paper');
  assert.equal(result.props.children.type, 'View');
  assert.equal(result.props.children.props.style.flex, 1);
  assert.equal(result.props.children.props.children, content);
});

test('tab scenes can leave bottom ownership to the safe-area-aware tab bar', () => {
  const edges = ['top', 'left', 'right'];
  assert.equal(safeScreen()({ edges }).props.edges, edges);
  const bar = source('src/shared/mobile_tab_bar.tsx');
  assert.match(bar, /<SafeAreaView edges=\{\['bottom', 'left', 'right'\]\}/);
  for (const file of ['dashboard', 'profile']) {
    assert.match(source(`src/app/(tabs)/${file}.tsx`), /<SafeScreen edges=\{\['top', 'right', 'left'\]\}/);
  }
});

test('delivery action stays in layout flow and no longer covers the final delivery rows', () => {
  const screen = source('src/app/trips/[tripName]/stops/[stopName]/index.tsx');
  assert.match(screen, /<SafeScreen style=\{styles.screen\}>/);
  const footer = screen.match(/footer:\s*\{([^}]+)\}/)?.[1];
  assert.ok(footer);
  assert.doesNotMatch(footer, /position:|bottom:/);
  assert.match(screen, /style=\{\{ flex: 1 \}\}/);
  assert.doesNotMatch(screen, /paddingTop: 58|paddingBottom: 120/);
});

test('proof and request forms protect keyboard-aware content without hard-coded status-bar heights', () => {
  for (const file of ['src/features/proof-of-delivery/pod_form.tsx', 'src/features/requests/components.tsx']) {
    const screen = source(file);
    assert.match(screen, /<SafeScreen style=\{styles.screen\}><KeyboardAvoidingView/);
    assert.doesNotMatch(screen, /paddingTop: (58|64)/);
  }
});

test('the OpenStreetMap fullscreen modal owns its safe area and keeps attribution inside the map frame', () => {
  const exports = {};
  const jsx = (type, props) => ({ type, props });
  const dependencies = {
    'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    react: { useState: (value) => [value, () => {}], useRef: () => ({ current: null }), useMemo: (fn) => fn(), useCallback: (fn) => fn, useEffect: () => {} },
    'react-native': { View: 'View', Modal: 'Modal', Pressable: 'Pressable', Text: 'Text', StyleSheet: { create: (value) => value } },
    'react-native-safe-area-context': { SafeAreaProvider: 'SafeAreaProvider' },
    '@maplibre/maplibre-react-native': { Map: 'Map', Camera: 'Camera' },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    '../../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    '../../offline/components': { ConnectivityBadge: 'ConnectivityBadge' },
    '../../shared/theme': { colors: {}, radius: {} },
    './map_model': { coordinateBounds: () => [], stopCoordinate: () => null, stopLabel: () => '' },
  };
  vm.runInNewContext(ts.transpileModule(source('src/features/trips/openstreet_trip_map.tsx'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, process: { env: {} }, require: (name) => { assert.ok(name in dependencies, name); return dependencies[name]; } });
  const inline = exports.OpenStreetTripMap({ stops: [] });
  const modal = inline.props.children.find((node) => node?.type === 'Modal');
  assert.ok(modal, 'inline map must retain its fullscreen modal');
  assert.equal(modal.props.children.type, 'SafeAreaProvider');
  const frame = modal.props.children.props.children;
  assert.equal(frame.type, 'SafeScreen');
  assert.equal(frame.props.children.type, exports.OpenStreetTripMap);
  assert.equal(frame.props.children.props.fullscreen, true);
  assert.equal(exports.mapStyles.fullscreenControls.top, exports.mapStyles.controls.top);
});
