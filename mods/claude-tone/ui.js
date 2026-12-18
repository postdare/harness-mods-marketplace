// Claude 暖纸：覆盖宿主工作区主题为 Claude 风格暖纸配色（overlay.ambient 槽）。
// 1) 覆盖宿主主题变量：浅色用 :root，暗色用 :root[data-mode="dark"]（宿主暗色选择器
//    特异性 (0,2,0) > 浅色 :root (0,1,0)，所以暗色规则天然盖过浅色，不会串色）。
// 2) 侧边栏与右侧资源面板恢复实色并去掉毛玻璃：宿主 ambient.css 在 overlay.ambient
//    有内容时把它们设为 29% 半透明 + blur（特异性约 (0,6,1) / (1,5,0)），需 !important
//    才能可靠复原为实色 var(--surface-1)。
// 3) 底层 ambient 铺 Claude 页面色轻微暖渐变，主区/线程区透出此层。
// 纯装饰：根元素 pointer-events:none、无可聚焦元素，不改任何会话或项目数据。
const css = `
:root{--surface-0:#FAF9F5;--surface-1:#F0EEE6;--surface-2:#FDFCF9;--surface-3:#FDFCF9;--surface-popover:#FDFCF9;--border:#E8E6DC;--border-strong:#D1CFC5}
:root[data-mode="dark"]{--surface-0:#262624;--surface-1:#1F1E1D;--surface-2:#30302E;--surface-3:#3A3936;--surface-popover:#30302E;--border:rgba(255,255,255,.12);--border-strong:#3D3D3A}
.workspace-grid>aside.bg-surface-1,#resource-pane:not([data-wide="true"]){background-color:var(--surface-1)!important;backdrop-filter:none!important}
.claude-tone{position:absolute;inset:0;pointer-events:none}
.claude-tone[data-theme="light"]{background:linear-gradient(180deg,#FAF9F5 0%,#F5F2EA 100%)}
.claude-tone[data-theme="dark"]{background:linear-gradient(180deg,#262624 0%,#222120 100%)}
`;

export default function createMod({ React }) {
  function ClaudeTone({ theme, visible }) {
    if (!visible) return null;
    const dark = theme === 'dark';
    return React.createElement(
      'div',
      { className: 'claude-tone', 'data-theme': dark ? 'dark' : 'light' },
      React.createElement('style', null, css),
    );
  }
  return { 'overlay.ambient': ClaudeTone };
}
