const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

async function onboarding(platform = 'android') {
  const slots = [], effects = [], saved = [], routes = [];
  let cursor = 0, tree;
  const element = (type, props) => ({ type, props });
  const dependencies = {
    'react/jsx-runtime': { jsx: element, jsxs: element },
    react: {
      useState: initial => { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; },
      useEffect: callback => { const index = cursor++; if (!(index in slots)) { slots[index] = true; effects.push(callback); } },
    },
    'expo-router': { useRouter: () => ({ replace: route => routes.push(route) }) },
    'expo-camera': { useCameraPermissions: () => [{ granted: true }, async () => ({ granted: true })], CameraView: 'CameraView' },
    '@expo-google-fonts/inter': { useFonts: () => [true] },
    'expo-status-bar': { StatusBar: 'StatusBar' },
    'react-native-safe-area-context': { SafeAreaProvider: 'SafeAreaProvider' },
    'react-native': {
      ...Object.fromEntries(['ActivityIndicator', 'Image', 'KeyboardAvoidingView', 'Modal', 'Pressable', 'ScrollView', 'Text', 'TextInput', 'View'].map(name => [name, name])),
      Platform: { OS: platform }, StyleSheet: { create: styles => styles },
    },
    '../shared/safe_screen': { SafeScreen: 'SafeScreen' },
    '../offline/components': { ConnectivityBadge: 'ConnectivityBadge' },
    '../auth/session': { getSession: async () => null, getPendingSession: async () => null },
    '../storage/onboarding': { getOnboardingRecord: async () => null, saveOnboardingRecord: async url => saved.push(url) },
    '../shared/theme': { colors: { primary: '#C54514', onPrimary: '#FFFFFF' } },
    '../../assets/icon.png': 'logo',
  };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname, '../src/app/index.tsx'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { exports, URL, require: name => { assert.ok(name in dependencies, name); return dependencies[name]; } });
  async function render() {
    cursor = 0; tree = exports.default();
    while (effects.length) effects.shift()();
    await new Promise(setImmediate);
    cursor = 0; tree = exports.default();
  }
  function nodes(value) {
    if (arguments.length === 0) value = tree;
    if (Array.isArray(value)) return value.flatMap(nodes);
    if (!value || typeof value !== 'object' || (value.type === 'Modal' && !value.props.visible)) return [];
    return [value, ...nodes(value.props?.children)];
  }
  const text = () => nodes().filter(node => node.type === 'Text').map(node => node.props.children).join(' ');
  const input = () => nodes().find(node => node.type === 'TextInput');
  const submit = () => nodes().find(node => node.type === 'Pressable' && node.props.children?.props?.children === 'Continue');
  await render();
  return { render, nodes, text, input, submit, saved, routes };
}

test('minimal onboarding keeps an accessible URL input, QR setup and orange primary action', async () => {
  const screen = await onboarding();
  assert.doesNotMatch(screen.text(), /Connect to Vuna Transport|Enter the secure site address|VUNA TRANSPORT SITE/);
  assert.equal(screen.input().props.accessibilityLabel, 'Site URL');
  assert.equal(screen.input().props.keyboardType, 'url');
  assert.equal(screen.submit().props.style[0].backgroundColor, '#C54514');
  screen.nodes().find(node => node.type === 'Pressable' && Array.isArray(node.props.children)).props.onPress();
  await screen.render();
  const camera = screen.nodes().find(node => node.type === 'CameraView');
  camera.props.onBarcodeScanned({ data: 'https://qr.example.test/' });
  await screen.render();
  assert.equal(screen.input().props.value, 'https://qr.example.test');
});

test('removing onboarding copy preserves HTTPS validation and setup persistence', async () => {
  const screen = await onboarding();
  screen.input().props.onChangeText('http://insecure.example.test');
  await screen.render();
  await screen.submit().props.onPress();
  await screen.render();
  assert.match(screen.text(), /Enter a valid HTTPS site URL/);
  assert.equal(screen.saved.length, 0);
  screen.input().props.onChangeText(' https://transport.example.test/ ');
  await screen.render();
  await screen.submit().props.onPress();
  await screen.render();
  assert.deepEqual(screen.saved, ['https://transport.example.test']);
  assert.deepEqual(screen.routes, ['/login']);
});

test('onboarding focuses URL entry without auto-capitalizing or altering typed uppercase characters', async () => {
  const screen = await onboarding();
  assert.equal(screen.input().props.autoFocus, true);
  assert.equal(screen.input().props.autoCapitalize, 'none');
  assert.equal(screen.input().props.autoCorrect, false);
  assert.equal(screen.input().props.spellCheck, false);
  screen.input().props.onChangeText('https://example.test/CaseSensitivePath');
  await screen.render();
  assert.equal(screen.input().props.value, 'https://example.test/CaseSensitivePath');
});

test('centered onboarding remains scrollable with keyboard avoidance on Android and iOS', async () => {
  for (const platform of ['android', 'ios']) {
    const screen = await onboarding(platform);
    const avoiding = screen.nodes().find(node => node.type === 'KeyboardAvoidingView');
    assert.equal(avoiding.props.behavior, platform === 'ios' ? 'padding' : 'height');
    const scroll = screen.nodes().find(node => node.type === 'ScrollView');
    assert.equal(scroll.props.contentContainerStyle.flexGrow, 1);
    assert.equal(scroll.props.contentContainerStyle.justifyContent, 'center');
    assert.equal(scroll.props.keyboardShouldPersistTaps, 'handled');
    assert.equal(scroll.props.keyboardDismissMode, 'on-drag');
  }
});
