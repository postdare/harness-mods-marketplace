import assert from 'node:assert/strict';
import test from 'node:test';
import createMod, { readTheme, watchTheme } from '../ui.js';

const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useRef: value => ({ current: value }),
  useLayoutEffect: effect => effect(),
};
const view = createMod({ React })['overlay.ambient'];
const css = view({ theme: 'light', visible: true }).children[0].children[0];

function tokens(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const block = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(block, `missing ${selector}`);
  return Object.fromEntries([...block[1].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

test('slot is decorative, follows the theme, and disappears when hidden', () => {
  assert.equal(view({ visible: false }), null);
  for (const theme of ['light', 'dark']) {
    const element = view({ theme, visible: true });
    assert.equal(element.type, 'div');
    assert.equal(element.props['data-theme'], theme);
    assert.equal(element.props.tabIndex, undefined);
    assert.deepEqual(element.children.map((child) => child.type), ['style']);
  }
  assert.match(css, /\.claude-tone\s*\{[^}]*pointer-events:\s*none/);
  assert.match(css, /@media not \(forced-colors: active\)/);
});

test('light and dark palettes set readable text and the message bubble', () => {
  const light = tokens(':root');
  const dark = tokens(':root[data-mode="dark"]');
  assert.deepEqual([light['--surface-0'], light['--surface-1'], light['--surface-2']], ['#FFFFFF', '#FFFFFF', '#FFFFFF']);
  assert.deepEqual([light['--tint'], light['--tint-text'], light['--text-secondary']], ['#FBEEEA', '#191919', '#666666']);
  assert.deepEqual([dark['--surface-0'], dark['--surface-1'], dark['--surface-2']], ['#262624', '#262624', '#30302E']);
  assert.deepEqual([dark['--tint'], dark['--tint-text'], dark['--text-secondary']], ['#30302E', '#FAF9F5', '#C2C0B6']);
  assert.equal(light['--claude-sidebar'], '#EBEAEA');
  assert.equal(dark['--claude-sidebar'], '#1F1E1D');
  assert.equal(light['--claude-sidebar-top'], '#DFEBF0');
  assert.match(light['--claude-sidebar-wash'], /^linear-gradient\(/);
  assert.equal(dark['--claude-sidebar-top'], '#1F1E1D');
  assert.equal(dark['--claude-sidebar-wash'], 'none');
  assert.notEqual(light['--surface-1'], light['--claude-sidebar']);
  assert.notEqual(dark['--surface-1'], dark['--claude-sidebar']);
  for (const palette of [light, dark]) {
    for (const name of ['--border', '--border-strong', '--ghost-hover', '--ghost-selected', '--code-bg', '--clay', '--link', '--chip-text', '--command-text']) {
      assert.ok(palette[name], `${name} is required`);
    }
  }
});

test('theme watcher follows document data-mode changes and disconnects', () => {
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

test('sidebar, resource pane and composer use their respective solid surfaces', () => {
  assert.match(css, /\.workspace-grid\s*>\s*aside\.bg-surface-1\s*,\s*#workspace\s*>\s*header\.workspace-topbar\s*>\s*span\.bg-surface-1\s*\{[^}]*background-color:\s*var\(--claude-sidebar\)\s*!important;[^}]*backdrop-filter:\s*none\s*!important/);
  assert.match(css, /\.workspace-grid\s*>\s*aside\.bg-surface-1\s*\{\s*background-image:\s*var\(--claude-sidebar-wash\)\s*!important/);
  assert.match(css, /span\.bg-surface-1\s*\{\s*background-color:\s*var\(--claude-sidebar-top\)\s*!important/);
  assert.match(css, /@media \(prefers-reduced-transparency:\s*reduce\)\s*\{[^}]*background-image:\s*none\s*!important/);
  assert.match(css, /#resource-pane:not\(\[data-wide="true"\]\)\s*\{[^}]*background-color:\s*var\(--surface-0\)\s*!important/);
  assert.match(css, /\.cds-composer:not\(\.cds-composer-drag\)::before\s*\{[^}]*background-color:\s*var\(--surface-2\)/);
  // Background follows the same root theme token as the host's text and surfaces,
  // including before the ambient renderer receives a new theme prop.
  assert.match(css, /\.claude-tone\s*\{[^}]*background:\s*var\(--surface-0\)/);
  assert.doesNotMatch(css, /\.claude-tone\[data-theme=/);
});
