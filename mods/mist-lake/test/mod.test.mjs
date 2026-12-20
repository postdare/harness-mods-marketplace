import assert from 'node:assert/strict';
import test from 'node:test';
import createMod, { readTheme, watchTheme } from '../ui.js';

// Fake React: createElement builds a plain element tree; hooks are no-ops so
// the repaint/size work in the real effect never runs here. We only assert the
// element structure the renderer returns.
const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useRef: () => ({ current: null }),
  useLayoutEffect: () => {},
};

test('createMod returns an overlay.ambient renderer', () => {
  const mod = createMod({ React });
  assert.ok(mod['overlay.ambient']);
});

test('hidden view renders nothing', () => {
  const view = createMod({ React })['overlay.ambient'];
  assert.equal(view({ visible: false }), null);
});

test('visible view renders a mist-lake div with style and canvas', () => {
  const view = createMod({ React })['overlay.ambient'];
  for (const theme of ['light', 'dark']) {
    const scene = view({ theme, visible: true });
    assert.equal(scene.type, 'div');
    // The root expresses pointer-events:none through the class, not a style prop.
    assert.match(scene.props.className, /mist-lake/);
    const kinds = scene.children.map((child) => child.type);
    assert.ok(kinds.includes('style'), 'children should include a <style> element');
    assert.ok(kinds.includes('canvas'), 'children should include a <canvas> element');
    // The declared CSS keeps the root non-interactive.
    const style = scene.children.find((child) => child.type === 'style');
    assert.match(style.children[0], /pointer-events\s*:\s*none/);
  }
});

test('theme watcher follows document data-mode changes and falls back to the prop', () => {
  const originalDocument = globalThis.document;
  const originalObserver = globalThis.MutationObserver;
  const root = { dataset: {} };
  let callback;
  let disconnected = false;
  globalThis.document = { documentElement: root };
  globalThis.MutationObserver = class {
    constructor(fn) { callback = fn; }
    observe() {}
    disconnect() { disconnected = true; }
  };
  try {
    assert.equal(readTheme('dark'), 'dark');
    const seen = [];
    const stop = watchTheme('dark', theme => seen.push(theme));
    root.dataset.mode = 'dark';
    callback();
    root.dataset.mode = 'light';
    callback();
    assert.deepEqual(seen, ['dark', 'dark', 'light']);
    stop();
    assert.equal(disconnected, true);
  } finally {
    globalThis.document = originalDocument;
    globalThis.MutationObserver = originalObserver;
  }
});

test('structure does not depend on theme', () => {
  const view = createMod({ React })['overlay.ambient'];
  assert.deepEqual(view({ theme: 'light', visible: true }), view({ theme: 'dark', visible: true }));
});
