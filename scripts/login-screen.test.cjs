const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const flush = () => new Promise(resolve => setImmediate(resolve));

async function approvalScreen(check = async () => ({ allowed: false }), options = {}) {
  const state = [], effects = [], dependencies = [];
  let cursor = 0, cleared = 0;
  const routes = [];
  const logins = [];
  const router = { replace: route => routes.push(route) };
  const element = (type, props) => ({ type, props });
  const session = {
    clearSession: async () => { cleared++; },
    getPendingSession: async () => options.signedOut ? null : ({ user: 'driver@example.test' }),
    loginAndRegisterDevice: async (...args) => { logins.push(args); return options.loginResult || { allowed: true }; },
    refreshDeviceRegistration: check,
    MobileAccessError: class extends Error {},
  };
  const modules = {
    'expo-router': { useRouter: () => router, useLocalSearchParams: () => ({ reason: options.reason || 'device' }) },
    '@expo-google-fonts/inter': { useFonts: () => [true] },
    '@expo/vector-icons': { Ionicons: 'Icon' },
    'expo-status-bar': { StatusBar: 'StatusBar' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 40, bottom: 24 }) },
    react: {
      useRef(initial) {
        const slot = cursor++;
        if (!(slot in state)) state[slot] = { current: initial };
        return state[slot];
      },
      useState(initial) {
        const slot = cursor++;
        if (!(slot in state)) state[slot] = initial;
        return [state[slot], value => { state[slot] = typeof value === 'function' ? value(state[slot]) : value; }];
      },
      useEffect(effect, args) {
        const slot = cursor++;
        if (!dependencies[slot] || args.some((arg, index) => arg !== dependencies[slot][index])) {
          dependencies[slot] = args; effects.push(effect);
        }
      },
    },
    'react/jsx-runtime': { jsx: element, jsxs: element },
    'react-native': { ...Object.fromEntries(['ActivityIndicator', 'Image', 'KeyboardAvoidingView', 'Pressable', 'RefreshControl', 'ScrollView', 'Text', 'TextInput', 'View'].map(name => [name, name])),
      Platform: { OS: 'android' }, StyleSheet: { create: styles => styles } },
    '../auth/session': session,
    '../auth/login_theme': { loginColors: { primary: '#C54514', foreground: '#FFFFFF' } },
    '../features/settings/ChangeSite': { ChangeSite: 'ChangeSite' },
    '../offline/sync': { requestOfflineSync() {} },
    '../auth/offline_access': { OfflineUnlockButton: () => null },
    '../offline/components': { ConnectivityBadge: () => null },
    '../storage/onboarding': { getOnboardingRecord: async () => ({ siteUrl: 'https://staging-meru-dairy.m.frappe.cloud/', installationId: 'INSTALL', deviceIdentifier: 'DEVICE' }) },
    '../../assets/vuna-transport-logo.png': 'vuna-logo',
  };
  const module = { exports: {} };
  const source = fs.readFileSync(path.join(__dirname, '../src/app/login.tsx'), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    module, exports: module.exports, Error,
    require(name) { assert.ok(name in modules, `Unexpected login dependency: ${name}`); return modules[name]; },
  });
  let tree;
  async function render() {
    cursor = 0; tree = module.exports.default();
    while (effects.length) effects.shift()();
    await flush();
    cursor = 0; tree = module.exports.default();
    return tree;
  }
  function nodes(value) {
    if (arguments.length === 0) value = tree;
    if (Array.isArray(value)) return value.flatMap(nodes);
    if (!value || typeof value !== 'object') return [];
    return [value, ...nodes(value.props?.children)];
  }
  function text(value) {
    if (arguments.length === 0) value = tree;
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return value.map(text).join(' ');
    return value && typeof value === 'object' ? text(value.props?.children) : '';
  }
  await render();
  return { render, nodes, text, routes, logins, cleared: () => cleared };
}

test('Vuna approval stays concise and keeps site switching in the footer', async () => {
  const screen = await approvalScreen();
  assert.match(screen.text(), /Device approval needed/);
  assert.match(screen.text(), /Ask your administrator to approve this device/);
  assert.doesNotMatch(screen.text(), /Unsynced work stays|previous active phone/);
  assert.equal(screen.nodes().find(node => node.type === 'Image').props.source, 'vuna-logo');
  const changeSite = screen.nodes().find(node => node.type === 'ChangeSite');
  assert.equal(changeSite.props.variant, 'footer');
  assert.equal(changeSite.props.siteUrl, 'https://staging-meru-dairy.m.frappe.cloud/');
  const scroll = screen.nodes().find(node => node.type === 'ScrollView');
  assert.equal(scroll.props.contentContainerStyle[1].paddingTop, 40);
  assert.equal(scroll.props.contentContainerStyle[1].paddingBottom, 24);
});

test('expired-session notice appears above the sign-in ID and clears when either credential is edited', async () => {
  for (const label of ['Email, phone, or username', 'Password']) {
    const screen = await approvalScreen(undefined, { signedOut: true, reason: 'expired' });
    const nodes = screen.nodes();
    const notice = nodes.findIndex(node => node.type === 'Text' && node.props.children === 'Session expired');
    const field = nodes.findIndex(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Email, phone, or username');
    assert.ok(notice >= 0 && notice < field);
    nodes.find(node => node.type === 'TextInput' && node.props.accessibilityLabel === label).props.onChangeText('typed');
    await screen.render();
    assert.doesNotMatch(screen.text(), /Session expired/);
  }
});

test('sign-in accepts email, mobile number and username without email-only validation or identifier rewriting', async () => {
  for (const identifier of ['driver@example.test', '+254712345678', 'driver.one']) {
    const screen = await approvalScreen(undefined, { signedOut: true });
    screen.nodes().find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Email, phone, or username').props.onChangeText(` ${identifier} `);
    screen.nodes().find(node => node.type === 'TextInput' && node.props.accessibilityLabel === 'Password').props.onChangeText('test-password');
    await screen.render();
    await screen.nodes().find(node => node.type === 'Pressable' && node.props.accessibilityLabel === 'Sign in').props.onPress();
    assert.equal(screen.logins[0][1], identifier);
    assert.deepEqual(screen.routes, ['/dashboard']);
  }
});

test('pending approval rechecks do not show duplicate errors, while connection failures remain visible', async () => {
  let attempts = 0;
  const screen = await approvalScreen(async () => {
    if (++attempts === 2) throw new Error('Could not reach the site.');
    return { allowed: false, message: 'This device is awaiting administrator approval.' };
  });
  const check = () => screen.nodes().find(node => node.type === 'Pressable' && screen.text(node).includes('Check again'));
  check().props.onPress(); await flush(); await screen.render();
  assert.doesNotMatch(screen.text(), /This device is awaiting administrator approval/);
  assert.deepEqual(screen.routes, []);
  check().props.onPress(); await flush(); await screen.render();
  assert.match(screen.text(), /Could not reach the site/);
  assert.equal(screen.cleared(), 0);
});

test('sign-in validates credentials and preserves password visibility, keyboard submit and device registration', async () => {
  const screen = await approvalScreen(undefined, { signedOut: true });
  const input = label => screen.nodes().find(node => node.type === 'TextInput' && node.props.accessibilityLabel === label);
  const submit = () => screen.nodes().find(node => node.type === 'Pressable' && node.props.accessibilityLabel === 'Sign in');
  await submit().props.onPress();
  await screen.render();
  assert.match(screen.text(), /Enter your sign-in ID/);
  assert.match(screen.text(), /Enter your password/);
  assert.equal(screen.logins.length, 0);
  input('Email, phone, or username').props.onChangeText(' driver@example.test ');
  input('Password').props.onChangeText('secret');
  await screen.render();
  assert.equal(input('Password').props.secureTextEntry, true);
  screen.nodes().find(node => node.props.accessibilityLabel === 'Show password').props.onPress();
  await screen.render();
  assert.equal(input('Password').props.secureTextEntry, false);
  assert.equal(input('Password').props.value, 'secret');
  await input('Password').props.onSubmitEditing();
  await flush();
  await screen.render();
  assert.equal(screen.logins.length, 1);
  assert.equal(screen.logins[0][1], 'driver@example.test');
  assert.equal(screen.logins[0][2], 'secret');
  assert.equal(screen.logins[0][3].installation_id, 'INSTALL');
  assert.deepEqual(screen.routes, ['/dashboard']);
  assert.equal(input('Password').props.value, '');
});

test('sign-in focuses on credentials and preserves the primary action, offline access and site footer', async () => {
  const screen = await approvalScreen(undefined, { signedOut: true });
  assert.doesNotMatch(screen.text(), /Welcome back|Sign in to your Vuna Transport workspace/);
  const logo = screen.nodes().find(node => node.type === 'Image');
  assert.equal(logo.props.source, 'vuna-logo');
  assert.equal(logo.props.accessibilityLabel, 'Vuna Transport');
  assert.equal(logo.props.style.height, 56);
  const branding = screen.nodes().find(node => node.type === 'View' && Array.isArray(node.props.children) && node.props.children.includes(logo));
  assert.equal(branding.props.style.flexDirection, 'row');
  assert.equal(branding.props.children.find(node => node.type === 'Text').props.children, 'Vuna Transport');
  const labels = screen.nodes().filter(node => node.type === 'Text' && ['Email, phone, or username', 'Password'].includes(node.props.children));
  assert.equal(labels.length, 2);
  for (const label of labels) {
    assert.equal(label.props.style.position, 'absolute');
    assert.equal(label.props.style.top, -9);
    assert.equal(label.props.style.zIndex, 1);
  }
  const inputs = screen.nodes().filter(node => node.type === 'TextInput');
  assert.equal(inputs.length, 2);
  assert.equal(inputs[0].props.autoFocus, true);
  assert.equal(inputs[0].props.autoCapitalize, 'none');
  assert.equal(inputs[1].props.secureTextEntry, true);
  const signIn = screen.nodes().find(node => node.props.accessibilityLabel === 'Sign in');
  assert.equal(signIn.props.style({ pressed: false })[0].backgroundColor, '#C54514');
  assert.ok(screen.nodes().some(node => typeof node.type === 'function' && node.props.siteUrl && node.props.onUnlocked));
  assert.equal(screen.nodes().find(node => node.type === 'ChangeSite').props.variant, 'footer');
});

test('a successful login that still needs device approval does not open the workspace', async () => {
  const screen = await approvalScreen(undefined, { signedOut: true, loginResult: { allowed: false } });
  const input = label => screen.nodes().find(node => node.type === 'TextInput' && node.props.accessibilityLabel === label);
  input('Email, phone, or username').props.onChangeText('driver');
  input('Password').props.onChangeText('secret');
  await screen.render();
  const button = screen.nodes().find(node => node.props.accessibilityLabel === 'Sign in');
  await button.props.onPress();
  await screen.render();
  assert.match(screen.text(), /Device approval needed/);
  assert.deepEqual(screen.routes, []);
});
