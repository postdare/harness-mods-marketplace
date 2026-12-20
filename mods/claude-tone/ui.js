function readTheme(fallback) {
  const mode = globalThis.document?.documentElement?.dataset?.mode;
  return mode === 'dark' || mode === 'light' ? mode : fallback;
}

function watchTheme(fallback, onChange) {
  const documentElement = globalThis.document?.documentElement;
  const Observer = globalThis.MutationObserver;
  const sync = () => onChange(readTheme(fallback));
  sync();
  if (!documentElement || typeof Observer !== 'function') return () => {};
  const observer = new Observer(sync);
  observer.observe(documentElement, { attributes: true, attributeFilter: ['data-mode'] });
  return () => observer.disconnect();
}

export { readTheme, watchTheme };

// The ambient slot owns this stylesheet: removing the view restores host colors.
const css = `
@media not (forced-colors: active) {
  :root {
    --surface-0: #FFFFFF;
    --surface-1: #FFFFFF;
    --claude-sidebar: #EBEAEA;
    --claude-sidebar-top: #DFEBF0;
    --claude-sidebar-wash: linear-gradient(180deg, #DFEBF0 0%, #EBEAEA 42%);
    --surface-2: #FFFFFF;
    --surface-3: #F2F2F2;
    --surface-popover: #FFFFFF;
    --border: #E6E5E5;
    --border-strong: #D5D4D4;
    --text-primary: #191919;
    --text-secondary: #666666;
    --text-muted: #70706E;
    --tint: #FBEEEA;
    --tint-text: #191919;
    --ghost-hover: #F2F2F2;
    --ghost-selected: #ECE9E8;
    --code-bg: #F2F2F2;
    --chip-bg: #F2F2F2;
    --clay: #B95638;
    --link: #A8472C;
    --link-soft: #FBEEEA;
    --link-soft-hover: #F3DFD8;
    --chip-text: #A8472C;
    --command-text: #A8472C;
    --focus-ring: inset 0 0 0 1px var(--surface-1), 0 0 0 1.5px var(--clay), 0 0 6px 1px rgba(185,86,56,.25);
  }
  :root[data-mode="dark"] {
    --surface-0: #262624;
    --surface-1: #262624;
    --claude-sidebar: #1F1E1D;
    --claude-sidebar-top: #1F1E1D;
    --claude-sidebar-wash: none;
    --surface-2: #30302E;
    --surface-3: #3A3936;
    --surface-popover: #30302E;
    --border: rgba(255,255,255,.12);
    --border-strong: #555450;
    --text-primary: #FAF9F5;
    --text-secondary: #C2C0B6;
    --text-muted: #AAA9A2;
    --tint: #30302E;
    --tint-text: #FAF9F5;
    --ghost-hover: #3A3936;
    --ghost-selected: #45433F;
    --code-bg: #30302E;
    --chip-bg: #3A3936;
    --clay: #E5977D;
    --link: #EAA68F;
    --link-soft: rgba(217,119,87,.16);
    --link-soft-hover: rgba(217,119,87,.24);
    --chip-text: #EAA68F;
    --command-text: #EAA68F;
    --focus-ring: inset 0 0 0 1px var(--surface-1), 0 0 0 1.5px var(--clay), 0 0 8px 2px rgba(229,151,125,.3);
  }
  .workspace-grid > aside.bg-surface-1,
  #workspace > header.workspace-topbar > span.bg-surface-1 {
    background-color: var(--claude-sidebar) !important;
    backdrop-filter: none !important;
  }
  .workspace-grid > aside.bg-surface-1 {
    background-image: var(--claude-sidebar-wash) !important;
  }
  #workspace > header.workspace-topbar > span.bg-surface-1 {
    background-color: var(--claude-sidebar-top) !important;
  }
  @media (prefers-reduced-transparency: reduce) {
    .workspace-grid > aside.bg-surface-1 { background-image: none !important; }
    #workspace > header.workspace-topbar > span.bg-surface-1 {
      background-color: var(--claude-sidebar) !important;
    }
  }
  #resource-pane:not([data-wide="true"]) {
    background-color: var(--surface-0) !important;
    backdrop-filter: none !important;
  }
  .app-shell:has(> [data-mod-slot="overlay.ambient"]:not([hidden]):not(:empty)) #workspace .cds-composer:not(.cds-composer-drag)::before {
    background-color: var(--surface-2);
    backdrop-filter: none;
  }
  .claude-tone { position: absolute; inset: 0; pointer-events: none; background: var(--surface-0); }
}
`;

export default function createMod({ React }) {
  function ClaudeTone({ theme, visible }) {
    const rootRef = React.useRef(null);
    if (!visible) return null;
    React.useLayoutEffect(() => watchTheme(theme, nextTheme => {
      if (rootRef.current) rootRef.current.dataset.theme = nextTheme;
    }), [theme, visible]);
    return React.createElement('div',
      { ref: rootRef, className: 'claude-tone', 'data-theme': readTheme(theme) },
      React.createElement('style', null, css));
  }
  return { 'overlay.ambient': ClaudeTone };
}
