// 上下文用量指示器（composer.action）
//
// 复刻 Claude 样式的「上下文用量」入口：输入框右下角的「用量」按钮，点击在
// 按钮旁弹出面板，展示顶部进度条 + System / Tools / Messages 分项 + Total/上限。
//
// 作为 composer.action 贡献点挂载：manifest 声明 kind:"status"（只读状态 chip），
// host 把它渲染为 Mod 的 React 组件（chips["ctx-usage"]），可承载点击弹面板。
// 数据契约（只读，不改宿主）：
//   thread scope：       GET /thread/:id/context                          → { contextUsage }
//   orchestrator scope： GET /orchestrator/context?project=<projectId>    → { contextUsage: ContextUsage | null }
//   project / 其他 scope 渲染 null。
//   orchestrator 无会话时返回 { contextUsage: null }：按钮只显圆环（0%），面板显「—」。
//   ContextUsage 见 ../harness/shared/interaction.ts（usedTokens / maxTokens /
//   categories）。分类 name 由 usageFromEntries 生成：System prompt、Tool
//   definitions、Tool calls、Tool results、User messages、Assistant messages、
//   Assistant thinking、Autocompact buffer。
//
// 刷新策略：不做轮询。挂载时取一次让按钮显示真实数字；每次打开面板再取一次
// （重开再取）。失败/无数据时按钮只显圆环（无进度），面板显示「—」。

/** 1_000_000 → "1M"，200_000 → "200k"，34_234 → "34.2k"，<1000 原样。 */
export function formatTokens(tokens) {
  if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens < 0) return "—";
  if (tokens >= 1_000_000) return `${trimDecimal(tokens / 1_000_000)}M`;
  if (tokens >= 1_000) return `${trimDecimal(tokens / 1_000)}k`;
  return String(Math.round(tokens));
}

function trimDecimal(value) {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * 把 categories 归纳成三行：System = "System prompt"；Tools = "Tool
 * definitions" + "Tool calls" + "Tool results"；Messages = "User messages" +
 * "Assistant messages" + "Assistant thinking"。未知/未命中（free、buffer、
 * deferred）的行不计入。categories 为空时三行全为 0，面板退化为只显 Total。
 */
export function groupCategories(categories) {
  const groups = { System: 0, Tools: 0, Messages: 0 };
  if (!Array.isArray(categories)) return groups;
  for (const category of categories) {
    if (!category || typeof category.tokens !== "number" || !Number.isFinite(category.tokens)) continue;
    const name = category.name || "";
    if (name === "System prompt") groups.System += category.tokens;
    else if (name === "Tool definitions" || name === "Tool calls" || name === "Tool results") groups.Tools += category.tokens;
    else if (name === "User messages" || name === "Assistant messages" || name === "Assistant thinking") groups.Messages += category.tokens;
  }
  return groups;
}

/**
 * 圆环几何：由百分比计算 stroke 进度。radius=6（viewBox 16），背景环整圈用
 * circumference，进度环用 strokeDashoffset = circumference * (1 - filled)。
 * percent 越界（<0 或 >100）时夹到 [0,100]；非有限值按 0 处理。
 */
export function ringGeometry(percent) {
  const radius = 6;
  const circumference = 2 * Math.PI * radius;
  const filled = Math.max(0, Math.min(1, (Number.isFinite(percent) ? percent : 0) / 100));
  return { radius, circumference, offset: circumference * (1 - filled), filled };
}

/**
 * 数据端点：按 scope 决定只读上下文用量接口。
 *   thread scope       → /thread/:id/context
 *   orchestrator scope → /orchestrator/context?project=<projectId>（无 projectId 时省略参数）
 *   project / 其他 / 无 scope → null（渲染 null）
 */
export function contextEndpoint(scope, projectId) {
  if (!scope) return null;
  if (scope.kind === "thread" && scope.id) return `/thread/${encodeURIComponent(scope.id)}/context`;
  if (scope.kind === "orchestrator") {
    return projectId
      ? `/orchestrator/context?project=${encodeURIComponent(projectId)}`
      : "/orchestrator/context";
  }
  return null;
}

export default function createMod({ React }) {
  const h = React.createElement;
  const { useState, useEffect, useCallback, useRef } = React;

  const wrapStyle = { display: "inline-flex", minWidth: 0 };
  // 按钮视觉主体是圆环进度圈（无文字）。背景用不透明 surface + 强边框 + 轻投影，
  // 避免在雾湖（mist-lake）等半透明/浅色 composer 背景下背景透出、降低可读性。
  const buttonStyle = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    height: "22px",
    minWidth: "22px",
    padding: "0 4px",
    borderRadius: "6px",
    border: "1px solid var(--border-strong)",
    background: "var(--surface-1)",
    color: "var(--text-primary)",
    cursor: "pointer",
    fontFamily: "inherit",
    boxShadow: "0 1px 2px rgba(0,0,0,0.18)",
  };
  const trackStyle = {
    height: "8px",
    borderRadius: "4px",
    background: "color-mix(in srgb, var(--accent) 16%, var(--surface-2))",
    overflow: "hidden",
    marginBottom: "10px",
  };
  const fillStyle = {
    height: "100%",
    borderRadius: "4px",
    background: "var(--accent)",
    transition: "width 400ms ease",
  };
  const rowStyle = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "16px",
    padding: "3px 0",
    fontSize: "12px",
    lineHeight: "18px",
  };
  const rowLabelStyle = { display: "inline-flex", alignItems: "center", color: "var(--text-primary)" };
  const dotStyle = {
    width: "7px",
    height: "7px",
    borderRadius: "50%",
    background: "var(--border-strong)",
    display: "inline-block",
    marginRight: "8px",
    flex: "none",
  };
  const valueStyle = { fontVariantNumeric: "tabular-nums", color: "var(--text-primary)" };
  const dividerStyle = { height: "1px", background: "var(--border)", margin: "8px 0" };
  const totalRowStyle = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "16px",
    fontSize: "12px",
    lineHeight: "18px",
  };

  /** 环形用量图标：弧长 = usedTokens/maxTokens，跟随主题 accent。 */
  function Gauge({ percent }) {
    const { radius, circumference, offset } = ringGeometry(percent);
    return h("svg",
      { width: 14, height: 14, viewBox: "0 0 16 16", "aria-hidden": "true", className: "cu-meter-gauge" },
      h("circle", { cx: 8, cy: 8, r: radius, fill: "none", stroke: "var(--border-strong)", strokeWidth: 1.6 }),
      h("circle", {
        cx: 8, cy: 8, r: radius, fill: "none", stroke: "var(--accent)", strokeWidth: 1.6,
        strokeDasharray: circumference, strokeDashoffset: offset, strokeLinecap: "round",
        transform: "rotate(-90 8 8)",
      }),
    );
  }

  function Meter(props) {
    // chip 契约 props：{ projectId, scope, theme }。thread 走 /thread/:id/context，
    // orchestrator 走 /orchestrator/context?project=<projectId>；project / 其他 scope
    // 没有对应端点，渲染 null。
    const endpoint = contextEndpoint(props.scope, props.projectId);
    if (!endpoint) return null;

    // 测试/预览可注入 usage；宿主只传 chip 契约 props，此时走挂载 fetch。
    const injectedUsage = props.usage;
    const [open, setOpen] = useState(false);
    const [fetchedUsage, setFetchedUsage] = useState(null);
    const [failed, setFailed] = useState(false);
    const [anchor, setAnchor] = useState(null);
    const buttonRef = useRef(null);

    const usage = injectedUsage || fetchedUsage;

    const load = useCallback(async () => {
      try {
        const res = await fetch(endpoint);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const next = data && data.contextUsage ? data.contextUsage : null;
        setFetchedUsage(next);
        setFailed(!next);
      } catch (error) {
        setFetchedUsage(null);
        setFailed(true);
      }
    }, [endpoint]);

    // 挂载时取一次（不做轮询）：让按钮立即显示真实数字。
    useEffect(() => {
      void load();
    }, [load]);

    // 打开期间：滚动 / 缩放 / 点到面板与触发器之外关闭。
    useEffect(() => {
      if (!open) return;
      const close = () => setOpen(false);
      const onPointerDown = (event) => {
        const target = event.target;
        if (buttonRef.current && buttonRef.current.contains(target)) return;
        if (target && target.closest && target.closest(".cu-meter-popover")) return;
        close();
      };
      window.addEventListener("scroll", close, true);
      window.addEventListener("resize", close);
      document.addEventListener("pointerdown", onPointerDown, true);
      return () => {
        window.removeEventListener("scroll", close, true);
        window.removeEventListener("resize", close);
        document.removeEventListener("pointerdown", onPointerDown, true);
      };
    }, [open]);

    const usedTokens = usage && typeof usage.usedTokens === "number" ? usage.usedTokens : null;
    const maxTokens = usage && typeof usage.maxTokens === "number" && usage.maxTokens > 0 ? usage.maxTokens : null;
    const hasWindow = usedTokens !== null && maxTokens !== null;
    const fillPercent = hasWindow ? Math.max(0, Math.min(100, (usedTokens / maxTokens) * 100)) : 0;

    // 按钮无文字：视觉主体是圆环进度圈。数字放进 aria-label / title（如
    // `182k / 200k`）便于识别与无障碍；无窗口（缺上限、无数据或失败）时只显
    // 圆环，面板显示「—」。
    const buttonTitle = hasWindow
      ? `${formatTokens(usedTokens)} / ${formatTokens(maxTokens)}`
      : "上下文用量";
    const buttonAriaLabel = hasWindow
      ? `上下文用量 ${formatTokens(usedTokens)} / ${formatTokens(maxTokens)}`
      : "上下文用量";

    const groups = groupCategories(usage ? usage.categories : null);
    const hasCategories = Boolean(usage && usage.categories && usage.categories.length);

    const toggle = () => {
      if (open) {
        setOpen(false);
        return;
      }
      const rect = buttonRef.current && buttonRef.current.getBoundingClientRect();
      if (rect) {
        const width = Math.min(280, window.innerWidth - 16);
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
        setAnchor({ left, top: rect.top, width });
      }
      setOpen(true);
      void load(); // 重开再取
    };

    const popoverStyle = {
      position: "fixed",
      left: anchor ? anchor.left : 8,
      top: anchor ? anchor.top : 0,
      transform: "translateY(calc(-100% - 6px))",
      width: anchor ? anchor.width : 280,
      maxWidth: "calc(100vw - 16px)",
      zIndex: 60,
      boxSizing: "border-box",
      padding: "12px 14px",
      borderRadius: "10px",
      border: "1px solid var(--border-strong)",
      background: "var(--surface-1)",
      boxShadow: "var(--shadow-popover)",
      color: "var(--text-primary)",
    };

    const rows = [
      ["System", groups.System],
      ["Tools", groups.Tools],
      ["Messages", groups.Messages],
    ];

    const totalValue = failed || usedTokens === null
      ? "—"
      : hasWindow
        ? `${formatTokens(usedTokens)} / ${formatTokens(maxTokens)}`
        : `已用 ${formatTokens(usedTokens)}`;

    return h("div", { className: "cu-meter-wrap", style: wrapStyle },
      h("button", {
        ref: buttonRef,
        type: "button",
        className: "cu-meter-button",
        style: buttonStyle,
        onClick: toggle,
        title: buttonTitle,
        "aria-expanded": open,
        "aria-label": buttonAriaLabel,
        "aria-haspopup": "dialog",
      },
        h(Gauge, { percent: fillPercent }),
      ),
      open && h("div", { className: "cu-meter-popover", role: "dialog", "aria-label": "上下文用量", style: popoverStyle },
        h("div", {
          className: "cu-meter-track",
          role: "progressbar",
          "aria-valuemin": 0,
          "aria-valuemax": 100,
          "aria-valuenow": Math.round(fillPercent),
          "aria-label": "上下文用量",
          style: trackStyle,
        },
          h("div", { className: "cu-meter-fill", style: { ...fillStyle, width: `${fillPercent}%` } }),
        ),
        rows.map(([name, value]) => h("div", { key: name, className: "cu-meter-row", style: rowStyle },
          h("span", { className: "cu-meter-row-label", style: rowLabelStyle },
            h("span", { className: "cu-meter-dot", style: dotStyle }),
            name,
          ),
          h("span", { className: "cu-meter-row-value", style: valueStyle }, hasCategories ? formatTokens(value) : "—"),
        )),
        h("div", { className: "cu-meter-divider", style: dividerStyle }),
        h("div", { className: "cu-meter-total", style: totalRowStyle },
          h("span", null, "Total"),
          h("span", { className: "cu-meter-total-value", style: valueStyle }, totalValue),
        ),
      ),
    );
  }

  return { chips: { "ctx-usage": Meter } };
}
