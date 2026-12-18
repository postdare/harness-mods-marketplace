import assert from 'node:assert/strict';
import test from 'node:test';
import createMod from '../ui.js';

// Fake React: createElement builds a plain element tree; hooks are no-ops so the
// real effect never runs here. We only assert the element structure returned.
const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useRef: () => ({ current: null }),
  useLayoutEffect: () => {},
};

const view = () => createMod({ React })['overlay.ambient'];
const styleCss = (theme) => view()({ theme, visible: true })
  .children.find((child) => child.type === 'style').children[0];

test('createMod returns an overlay.ambient renderer', () => {
  assert.ok(createMod({ React })['overlay.ambient']);
});

test('hidden view renders nothing', () => {
  assert.equal(view()({ visible: false }), null);
});

test('visible view renders a claude-tone div with a non-interactive style', () => {
  for (const theme of ['light', 'dark']) {
    const scene = view()({ theme, visible: true });
    assert.equal(scene.type, 'div');
    // The root expresses pointer-events:none through the class, not a style prop.
    assert.match(scene.props.className, /claude-tone/);
    const style = scene.children.find((child) => child.type === 'style');
    assert.match(style.children[0], /pointer-events\s*:\s*none/);
  }
});

test('theme selects one of two ambient palettes via data-theme', () => {
  assert.equal(view()({ theme: 'light', visible: true }).props['data-theme'], 'light');
  assert.equal(view()({ theme: 'dark', visible: true }).props['data-theme'], 'dark');
});

test('overrides host surface tokens for both light and dark themes', () => {
  const css = styleCss('light');
  // 浅色 :root（特异性 0,1,0）覆盖宿主浅色令牌。
  assert.match(css, /:root\s*\{[^}]*--surface-0:\s*#FAF9F5/i);
  assert.match(css, /:root\s*\{[^}]*--surface-1:\s*#F0EEE6/i);
  assert.match(css, /:root\s*\{[^}]*--surface-2:\s*#FDFCF9/i);
  // 暗色 :root[data-mode="dark"]（特异性 0,2,0）覆盖宿主暗色令牌，且盖过浅色 :root。
  assert.match(css, /:root\[data-mode="dark"\]\s*\{[^}]*--surface-0:\s*#262624/i);
  assert.match(css, /:root\[data-mode="dark"\]\s*\{[^}]*--surface-1:\s*#1F1E1D/i);
  assert.match(css, /:root\[data-mode="dark"\]\s*\{[^}]*--surface-2:\s*#30302E/i);
  // 边框与浮层也被覆盖。
  assert.match(css, /--border-strong:\s*#D1CFC5/i);
  assert.match(css, /--surface-popover:/i);
  assert.match(css, /--border-strong:\s*#3D3D3A/i);
});

test('sidebar and resource pane are made solid (not 29% translucent)', () => {
  const css = styleCss('light');
  // 宿主 ambient.css 对这两个选择器做 29% 混合 + blur；Mod 以 !important 复原实色。
  assert.match(css, /\.workspace-grid>aside\.bg-surface-1/);
  assert.match(css, /#resource-pane:not\(\[data-wide="true"\]\)/);
  assert.match(css, /background-color:\s*var\(--surface-1\)\s*!important/);
  assert.match(css, /backdrop-filter:\s*none\s*!important/);
});

test('ambient layer uses a Claude page gradient, no white radial highlight', () => {
  assert.match(styleCss('light'), /\[data-theme="light"\]\{[^}]*background:linear-gradient\(180deg,#FAF9F5/i);
  assert.match(styleCss('dark'), /\[data-theme="dark"\]\{[^}]*background:linear-gradient\(180deg,#262624/i);
  assert.doesNotMatch(styleCss('light'), /radial-gradient/);
  assert.doesNotMatch(styleCss('dark'), /radial-gradient/);
});

test('no focusable elements; children are only style nodes', () => {
  for (const theme of ['light', 'dark']) {
    const scene = view()({ theme, visible: true });
    assert.equal(scene.props.tabIndex, undefined);
    assert.ok(scene.children.every((child) => child.type === 'style'));
  }
});
