// 上下文用量指示器（composer.action）
//
// 复刻 assistant-ui ComposerContext 的结构与行为，但视觉用 harness token，
// 让它融入 harness UI：触发器是一个**纯圆环**（无按钮背景/边框/投影），
// 面板在 **hover / 键盘 focus** 时打开（仍保留点击打开，不冲突），展示
// header + 大百分比、System/Tools/Messages 三段堆叠条与明细、Total 行。
//
// 作为 composer.action 贡献点挂载：manifest 声明 kind:"status"（只读状态 chip），
// host 把它渲染为 Mod 的 React 组件（chips["ctx-usage"]），可承载 hover/点击弹面板。
// 订阅当前输入框的只读用量，打开时向宿主请求分类明细。

/** 超过该百分比（含）进入告警态：ring / 百分比 / Total 变红。 */
export const CRITICAL_PERCENT = 85;

// 锚点重算阈值（px）：位置/尺寸变化小于该值不更新锚点，避免亚像素抖动触发重渲染。
const ANCHOR_THRESHOLD = 2;

// 观察按钮及其祖先容器的最大深度（含按钮），覆盖 composer 布局区域（数据加载 / 高度变化）。
const ANCHOR_OBSERVE_DEPTH = 4;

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
 * deferred）的行不计入。categories 为空时三行全为 0。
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

/** percent ≥ 85（且有限）→ 告警态（ring / 百分比 / Total 变红）。 */
export function isCritical(percent) {
  return Number.isFinite(percent) && percent >= CRITICAL_PERCENT;
}

/**
 * 三段堆叠条与明细的固定 tint：System/Tools/Messages 用同一 harness
 * accent（--panel-accent）以递增透明度呈现，不可逐段覆盖（与 assistant-ui
 * ComposerContext 的固定色一致）。opacity 由低到高。
 */
export const SEGMENT_TINTS = [
  { label: "System", opacity: 0.32 },
  { label: "Tools", opacity: 0.6 },
  { label: "Messages", opacity: 0.9 },
];

/**
 * 归纳一次用量读数为面板/圆环需要的视图模型（纯函数，便于测试）：
 *   groups:      {System, Tools, Messages}
 *   used:        三段合计（有 categories 时）；否则回退 usedTokens；无则 null
 *   maxTokens:   上下文窗口，非正或缺失为 null
 *   hasWindow:   used !== null && maxTokens !== null
 *   percent:     0–100（无窗口 → 0）
 *   critical:    percent ≥ 85
 *   rows:        [{label, value, tint}] 供分段明细（value 为原始 token 数）
 */
export function usageView(usage) {
  const groups = groupCategories(usage ? usage.categories : null);
  const hasCategories = Boolean(usage && usage.categories && usage.categories.length);
  const usedTokens = usage && typeof usage.usedTokens === "number" ? usage.usedTokens : null;
  const maxTokens = usage && typeof usage.maxTokens === "number" && usage.maxTokens > 0 ? usage.maxTokens : null;
  const groupedSum = groups.System + groups.Tools + groups.Messages;
  // 圆环/堆叠条/Total 的「已用」以三段合计为准（与 assistant-ui 一致）；无
  // 分类数据时回退宿主上报的 usedTokens。
  const used = hasCategories ? groupedSum : usedTokens;
  const hasWindow = used !== null && maxTokens !== null;
  const percent = hasWindow ? Math.max(0, Math.min(100, (used / maxTokens) * 100)) : 0;
  const rows = SEGMENT_TINTS.map((tint) => ({
    label: tint.label,
    value: groups[tint.label] || 0,
    tint,
  }));
  return {
    groups,
    used,
    maxTokens,
    hasWindow,
    percent,
    critical: isCritical(percent),
    rows,
    hasCategories,
  };
}

export default function createMod({ React, state }) {
  const h = React.createElement;
  const { useState, useEffect, useCallback, useRef } = React;

  const wrapStyle = { display: "inline-flex", minWidth: 0 };
  // 触发器是**纯圆环**：无背景/边框/投影。hover/focus 均**不出现任何底色**
  // （用户反馈：--ghost-hover 浅灰圆底也算背景块，目标是无灰底、无蓝底的纯
  // 圆环）。焦点仅用**极细中性环**（--border-strong）作为键盘聚焦提示，而非
  // accent 蓝环：点击/悬停后圆环周围无蓝色背景块，融入 harness UI。
  const buttonStyle = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "22px",
    height: "22px",
    padding: 0,
    // 正圆：宽高一致 + borderRadius 50%。不用 px 半径，避免宿主重置或宽高
    // 不等时退化成椭圆/方形；appearance:none 去掉原生按钮 chrome（默认有
    // 方形底/bevel），确保任何状态下都是纯圆环、无方形底色（用户反馈）。
    borderRadius: "50%",
    border: "none",
    background: "transparent",
    appearance: "none",
    WebkitAppearance: "none",
    color: "var(--text-primary)",
    cursor: "pointer",
    fontFamily: "inherit",
    transition: "background-color var(--dur-base) var(--ease-swift), box-shadow var(--dur-base) var(--ease-swift)",
  };
  // 焦点环：极细、中性（--border-strong）、几乎无感；不应用 accent 蓝环，
  // 避免点击后出现一圈蓝色背景/边框块（用户反馈）。
  const focusButtonStyle = { boxShadow: "0 0 0 1px var(--border-strong)" };

  // 面板用 harness popover 样式：surface-popover / border / radius-panel /
  // shadow-popover / caption 字号 / tabular-nums。
  const panelBaseStyle = {
    position: "fixed",
    inset: "auto",
    margin: 0,
    boxSizing: "border-box",
    padding: "12px 14px",
    borderRadius: "var(--radius-panel)",
    border: "1px solid var(--border)",
    background: "var(--surface-popover)",
    boxShadow: "var(--shadow-popover)",
    color: "var(--text-primary)",
    fontSize: "var(--cds-fs-caption)",
    lineHeight: "1.4",
  };
  const headerStyle = {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: "16px",
  };
  const headerLabelStyle = { color: "var(--text-secondary)" };
  const percentStyle = {
    fontVariantNumeric: "tabular-nums",
    fontSize: "calc(var(--cds-fs-footnote) * 1.35)",
    fontWeight: 600,
    color: "var(--text-primary)",
  };
  const stackTrackStyle = {
    display: "flex",
    height: "8px",
    borderRadius: "4px",
    background: "color-mix(in srgb, var(--accent) 14%, var(--surface-2))",
    overflow: "hidden",
    margin: "10px 0",
  };
  const rowStyle = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "16px",
    padding: "2px 0",
  };
  const rowLabelStyle = { display: "inline-flex", alignItems: "center", color: "var(--text-primary)" };
  const dotStyle = {
    width: "7px",
    height: "7px",
    borderRadius: "50%",
    background: "var(--panel-accent)",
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
    color: "var(--text-secondary)",
  };

  /** 环形用量图标：弧长 = 三段合计/maxTokens，跟随主题 accent（超 85% 变红）。 */
  function Gauge({ percent, critical }) {
    const { radius, circumference, offset } = ringGeometry(percent);
    const arcStroke = critical ? "var(--panel-bad)" : "var(--accent)";
    return h("svg",
      { width: 15, height: 15, viewBox: "0 0 16 16", "aria-hidden": "true", className: "cu-meter-gauge" },
      h("circle", { cx: 8, cy: 8, r: radius, fill: "none", stroke: "var(--border-strong)", strokeWidth: 1.6 }),
      h("circle", {
        cx: 8, cy: 8, r: radius, fill: "none", stroke: arcStroke, strokeWidth: 1.6,
        strokeDasharray: circumference, strokeDashoffset: offset, strokeLinecap: "round",
        transform: "rotate(-90 8 8)",
      }),
    );
  }

  // 雾湖的 backdrop-filter 会让输入框成为 fixed 定位容器。
  // 原生顶层保留 React 事件关系，同时避开祖先定位和滚动裁剪。
  function showPanel(node) {
    if (node && !node.matches(":popover-open")) node.showPopover();
  }

  function Meter({ scope }) {
    const { data: usage } = state.use("session.context", scope);
    const [open, setOpen] = useState(false);
    const [focused, setFocused] = useState(false);
    const [anchor, setAnchor] = useState(null);
    const buttonRef = useRef(null);
    const hoverTimer = useRef(null);

    const view = usageView(usage);

    // 卸载时清 hover 关闭计时器。
    useEffect(() => () => {
      if (hoverTimer.current) clearTimeout(hoverTimer.current);
    }, []);

    // 打开期间：滚动 / 缩放 / 点到面板与触发器之外关闭（touch 无 hover 时仍可关）。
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

    // 分栏时按按钮所属表单限制面板范围，避免编排器浮层跨入相邻线程。
    const computeAnchor = useCallback(() => {
      const button = buttonRef.current;
      if (!button) return null;
      const rect = button.getBoundingClientRect();
      const form = button.form?.getBoundingClientRect();
      const start = Math.max(8, form?.left ?? 0);
      const end = Math.min(window.innerWidth - 8, form?.right ?? window.innerWidth);
      const width = Math.min(280, end - start);
      const preferred = form && rect.left + width > end ? rect.right - width : rect.left;
      const left = Math.max(start, Math.min(preferred, end - width));
      return { left, top: rect.top, width };
    }, []);

    // 仅在容器尺寸变化时重算视口坐标，合并同帧通知并忽略亚像素变化。
    useEffect(() => {
      if (!open) return;
      let raf = 0;
      const recompute = () => {
        raf = 0;
        const next = computeAnchor();
        if (!next) return;
        setAnchor((prev) => {
          if (prev &&
              Math.abs(prev.left - next.left) < ANCHOR_THRESHOLD &&
              Math.abs(prev.top - next.top) < ANCHOR_THRESHOLD &&
              Math.abs(prev.width - next.width) < ANCHOR_THRESHOLD) {
            return prev; // 亚像素级变化：不更新，避免触发重渲染。
          }
          return next;
        });
      };
      const schedule = () => {
        if (raf) return; // 已在本次帧内排队：合并同一帧的多次 resize 回调。
        raf = requestAnimationFrame(recompute);
      };
      // 观察按钮及有限深度祖先：捕捉 composer 布局（高度/宽度）变化导致的按钮
      // 移动，也覆盖按钮自身尺寸变化；深度有界，避免无谓观察整棵 DOM。
      const observed = [];
      let el = buttonRef.current;
      for (let depth = 0; el && depth <= ANCHOR_OBSERVE_DEPTH; depth++, el = el.parentElement) {
        observed.push(el);
      }
      let observer = null;
      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(schedule);
        for (const el of observed) observer.observe(el);
      }
      return () => {
        if (raf) cancelAnimationFrame(raf);
        if (observer) observer.disconnect();
      };
    }, [open, computeAnchor]);

    const openPanel = useCallback(() => {
      const next = computeAnchor();
      if (next) setAnchor(next);
      setOpen(true);
      if (!open) state.refresh("session.context", scope);
    }, [computeAnchor, open, scope]);

    const scheduleClose = useCallback(() => {
      if (hoverTimer.current) clearTimeout(hoverTimer.current);
      hoverTimer.current = setTimeout(() => setOpen(false), 140);
    }, []);

    const cancelClose = useCallback(() => {
      if (hoverTimer.current) {
        clearTimeout(hoverTimer.current);
        hoverTimer.current = null;
      }
    }, []);

    // hover / 键盘 focus 打开；点击也可打开（不冲突）；移出时稍作延迟关闭，
    // 便于指针从按钮移到面板（面板与按钮间有间隙）。
    const handleEnter = () => {
      cancelClose();
      openPanel();
    };
    const handleLeave = () => {
      scheduleClose();
    };
    const handleFocus = () => {
      setFocused(true);
      openPanel();
    };
    const handleBlur = () => {
      setFocused(false);
      scheduleClose();
    };
    const handleClick = () => openPanel();

    const { percent, critical, rows, hasCategories, used, maxTokens, hasWindow } = view;

    // 按钮无文字：视觉主体是纯圆环。数字放进 aria-label / title（如
    // `182k / 200k`）便于识别与无障碍；无窗口（缺上限、无数据或失败）时只显
    // 圆环，面板显示「—」。
    const buttonTitle = hasWindow
      ? `${formatTokens(used)} / ${formatTokens(maxTokens)}`
      : "上下文用量";
    const buttonAriaLabel = hasWindow
      ? `上下文用量 ${formatTokens(used)} / ${formatTokens(maxTokens)}`
      : "上下文用量";

    const popoverStyle = {
      ...panelBaseStyle,
      left: anchor ? anchor.left : 8,
      top: anchor ? anchor.top : 0,
      transform: "translateY(calc(-100% - 8px))",
      width: anchor ? anchor.width : 280,
      maxWidth: "calc(100vw - 16px)",
    };

    const totalValue = used === null
      ? "—"
      : hasWindow
        ? `${formatTokens(used)} / ${formatTokens(maxTokens)}`
        : `已用 ${formatTokens(used)}`;

    const segmentStyle = (tint, value) => {
      const width = hasWindow ? Math.max(0, Math.min(100, (value / maxTokens) * 100)) : 0;
      return {
        height: "100%",
        width: `${width}%`,
        background: "var(--panel-accent)",
        opacity: tint.opacity,
        flex: "none",
      };
    };

    return h("div", {
      className: "cu-meter-wrap",
      style: wrapStyle,
      onMouseEnter: handleEnter,
      onMouseLeave: handleLeave,
    },
      h("button", {
        ref: buttonRef,
        type: "button",
        className: "cu-meter-button",
        style: {
          ...buttonStyle,
          ...(focused ? focusButtonStyle : {}),
        },
        onClick: handleClick,
        onFocus: handleFocus,
        onBlur: handleBlur,
        title: buttonTitle,
        "aria-expanded": open,
        "aria-label": buttonAriaLabel,
        "aria-haspopup": "dialog",
      },
        h(Gauge, { percent, critical }),
      ),
      open && h("div", {
        className: "cu-meter-popover",
        popover: "manual",
        ref: showPanel,
        role: "dialog",
        "aria-label": "上下文用量",
        style: popoverStyle,
        onMouseEnter: cancelClose,
        onMouseLeave: scheduleClose,
      },
        h("div", { className: "cu-meter-panel-header", style: headerStyle },
          h("span", { className: "cu-meter-panel-title", style: headerLabelStyle }, "上下文用量"),
          h("span", {
            className: "cu-meter-panel-percent",
            style: {
              ...percentStyle,
              ...(critical ? { color: "var(--panel-bad)" } : {}),
            },
          }, `${Math.round(percent)}%`),
        ),
        h("div", {
          className: "cu-meter-stack",
          role: "progressbar",
          "aria-valuemin": 0,
          "aria-valuemax": 100,
          "aria-valuenow": Math.round(percent),
          "aria-label": "上下文用量",
          style: stackTrackStyle,
        },
          ...rows.map((row) => h("div", {
            key: row.label,
            className: `cu-meter-seg cu-meter-seg-${row.label.toLowerCase()}`,
            style: segmentStyle(row.tint, row.value),
          })),
        ),
        ...rows.map((row) => h("div", { key: row.label, className: "cu-meter-row", style: rowStyle },
          h("span", { className: "cu-meter-row-label", style: rowLabelStyle },
            h("span", { className: "cu-meter-dot", style: { ...dotStyle, opacity: row.tint.opacity } }),
            row.label,
          ),
          h("span", { className: "cu-meter-row-value", style: valueStyle },
            hasCategories ? formatTokens(row.value) : "—"),
        )),
        h("div", { className: "cu-meter-divider", style: dividerStyle }),
        h("div", { className: "cu-meter-total", style: totalRowStyle },
          h("span", { className: "cu-meter-total-label" }, "Total"),
          h("span", {
            className: "cu-meter-total-value",
            style: {
              ...valueStyle,
              color: critical ? "var(--panel-bad)" : "var(--text-primary)",
            },
          }, totalValue),
        ),
      ),
    );
  }

  function Chip({ scope }) {
    if (!scope?.id || !["thread", "project", "orchestrator"].includes(scope.kind)) return null;
    return h(Meter, { scope });
  }
  return { chips: { "ctx-usage": Chip } };
}
