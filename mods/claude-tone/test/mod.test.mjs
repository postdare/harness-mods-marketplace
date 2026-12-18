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

test('createMod returns an overlay.ambient renderer', () => {
  const mod = createMod({ React });
  assert.ok(mod['overlay.ambient']);
});

test('hidden view renders nothing', () => {
  const view = createMod({ React })['overlay.ambient'];
  assert.equal(view({ visible: false }), null);
});

test('visible view renders a claude-tone div with a non-interactive style', () => {
  const view = createMod({ React })['overlay.ambient'];
  for (const theme of ['light', 'dark']) {
    const scene = view({ theme, visible: true });
    assert.equal(scene.type, 'div');
    // The root expresses pointer-events:none through the class, not a style prop.
    assert.match(scene.props.className, /claude-tone/);
    const kinds = scene.children.map((child) => child.type);
    assert.ok(kinds.includes('style'), 'children should include a <style> element');
    const style = scene.children.find((child) => child.type === 'style');
    assert.match(style.children[0], /pointer-events\s*:\s*none/);
  }
});

test('theme selects one of two palettes via data-theme', () => {
  const view = createMod({ React })['overlay.ambient'];
  assert.equal(view({ theme: 'light', visible: true }).props['data-theme'], 'light');
  assert.equal(view({ theme: 'dark', visible: true }).props['data-theme'], 'dark');
  // Both palettes are declared in the injected CSS.
  const style = view({ theme: 'light', visible: true }).children.find((child) => child.type === 'style');
  const css = style.children[0];
  assert.match(css, /\[data-theme=["']?light/);
  assert.match(css, /\[data-theme=["']?dark/);
  assert.match(css, /#FAF9F5/i); // light ivory base
  assert.match(css, /#262624/i); // dark warm-grey base
});

test('no focusable elements; children are only style nodes', () => {
  const view = createMod({ React })['overlay.ambient'];
  for (const theme of ['light', 'dark']) {
    const scene = view({ theme, visible: true });
    assert.equal(scene.props.tabIndex, undefined);
    assert.ok(scene.children.every((child) => child.type === 'style'));
  }
});
