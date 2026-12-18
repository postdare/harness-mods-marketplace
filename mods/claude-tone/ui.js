// Claude 暖纸：覆盖宿主工作区背景的声明式 UI（overlay.ambient 槽）。
// 浅色用 Claude 暖米白（ivory 系），深色用 Claude 暖深灰，明暗主题跟随。
// 纯装饰：根元素 pointer-events:none、无可聚焦元素，不改任何会话或项目数据。
const css = `
.claude-tone{position:absolute;inset:0;pointer-events:none}
.claude-tone[data-theme="light"]{background:radial-gradient(120% 90% at 18% -10%,#FFFDF8 0%,rgba(255,253,248,0) 55%),linear-gradient(180deg,#FAF9F5 0%,#F4F1EA 100%)}
.claude-tone[data-theme="dark"]{background:radial-gradient(120% 90% at 18% -10%,#2D2C2A 0%,rgba(45,44,42,0) 55%),linear-gradient(180deg,#262624 0%,#1F1E1D 100%)}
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
