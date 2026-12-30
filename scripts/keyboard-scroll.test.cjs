const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function fixture() {
  const listeners = new Map(), frames = new Map(), cleanup = [], calls = [];
  let frameId = 0, focused, keyboard;
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(path.join(__dirname, '../src/shared/use_keyboard_scroll.ts'), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports,
    requestAnimationFrame: callback => { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame: id => frames.delete(id),
    require: name => name === 'react' ? {
      useRef: current => ({ current }), useCallback: callback => callback,
      useEffect: callback => cleanup.push(callback()),
    } : {
      Keyboard: { metrics: () => keyboard, addListener: (event, callback) => { listeners.set(event, callback); return { remove: () => listeners.delete(event) }; } },
      TextInput: { State: { currentlyFocusedInput: () => focused } },
    },
  });
  const bounds = { top: 30, height: 600, inputTop: 500, inputHeight: 52 };
  const input = { measureInWindow: callback => callback(0, bounds.inputTop, 300, bounds.inputHeight) };
  const scroll = { current: { measureInWindow: callback => callback(0, bounds.top, 360, bounds.height), scrollTo: value => calls.push(value) } };
  const handlers = exports.useKeyboardScroll(scroll);
  return { ...exports, handlers, bounds, calls, listeners, frames,
    focus() { focused = input; handlers.onFocusCapture(); },
    setKeyboard(value) { keyboard = value; },
    blur() { focused = undefined; handlers.onBlurCapture(); },
    flush() { const callbacks = Array.from(frames.values()); frames.clear(); callbacks.forEach(callback => callback()); },
    dispose() { cleanup.forEach(callback => callback?.()); },
  };
}

test('keyboard scrolling moves only obscured inputs and keeps tall remarks readable', () => {
  const { keyboardScrollTarget: target } = fixture();
  assert.equal(target(100, 100, 52, 30, 450), 100);
  assert.equal(target(100, 400, 52, 30, 450), 126);
  assert.equal(target(100, 20, 52, 30, 450), 74);
  assert.equal(target(100, 100, 500, 30, 450), 154);
});

test('focus, keyboard changes and Android viewport resize reveal fields without jumping already-visible inputs', () => {
  const f = fixture();
  f.focus(); f.flush();
  assert.equal(f.calls.length, 0);
  f.setKeyboard({ screenY: 450, height: 300 });
  f.listeners.get('keyboardDidShow')(); f.flush();
  assert.equal(f.calls.at(-1).y, 126);
  f.handlers.onScroll({ nativeEvent: { contentOffset: { y: 126 } } });
  f.bounds.inputTop = 374;
  f.handlers.onContentSizeChange(); f.flush();
  assert.equal(f.calls.length, 1);
  f.setKeyboard(undefined); f.bounds.height = 300;
  f.handlers.onLayout(); f.flush();
  assert.equal(f.calls.at(-1).y, 246);
  f.focus(); f.blur(); f.flush();
  assert.equal(f.calls.length, 2);
  f.focus(); f.dispose();
  assert.equal(f.frames.size, 0);
  assert.equal(f.listeners.size, 0);
});
