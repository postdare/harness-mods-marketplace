// 线条背景：纯 CSS 网格线 + 极淡光晕，不依赖图片。
// 颜色全部取自主题 token（color-mix），亮/暗模式自动跟随，无需 theme 判断。
export default function createMod({ apiVersion, React }) {
  if (apiVersion !== 2) throw new Error("chat-bg-lines requires Mod API v2");
  const h = React.createElement;

  // 想更明显：把两个百分比调大（6% → 10%）；格子更疏：把 32px 调大。
  const LINE = "color-mix(in srgb, var(--text-primary) 6%, transparent)";
  const CELL = 32;
  const GLOW = "color-mix(in srgb, var(--accent) 10%, transparent)";

  return {
    "chat.background": function Lines() {
      return h("div", {
        style: {
          position: "absolute",
          inset: 0,
          backgroundColor: "var(--surface-0)",
          backgroundImage: [
            `linear-gradient(to right, ${LINE} 1px, transparent 1px)`,
            `linear-gradient(to bottom, ${LINE} 1px, transparent 1px)`,
            `radial-gradient(760px 420px at 50% -8%, ${GLOW}, transparent 70%)`,
          ].join(", "),
          backgroundSize: `${CELL}px ${CELL}px, ${CELL}px ${CELL}px, 100% 100%`,
          backgroundPosition: "0 0, 0 0, center top",
          backgroundRepeat: "repeat, repeat, no-repeat",
        },
      });
    },
  };
}
