// 上下文用量指示器（composer.action）
//
// 复刻 assistant-ui ComposerContext 的结构与行为，但视觉用 harness token，
// 让它融入 harness UI：触发器是一个**纯圆环**（无按钮背景/边框/投影），
// 面板在 **hover / 键盘 focus** 时打开（仍保留点击打开，不冲突），展示
// header + 大百分比、System/Tools/Messages 三段堆叠条与明细、Total 行。
//
// 作为 composer.action 贡献点挂载：manifest 声明 kind:"status"（只读状态 chip），
// host 把它渲染为 Mod 的 React 组件（chips["ctx-usage"]），可承载 hover/点击弹面板。
// 数据契约（只读，不改宿主）：
//   thread scope：       GET /thread/:id/context                          → { contextUsage }
//   orchestrator scope： GET /orchestrator/context?project=<projectId>    → { contextUsage: ContextUsage | null }
//   project scope：      宿主把「编排器作用域」（threadId 为 null、projectRef 非空）呈现为
//                        {kind:"project", id:selectedProjectId}，无独立 orchestrator 标识；
//                        project scope 也映射到编排器端点（与 orchestrator 同源）。
//   无 scope / 其他 scope 渲染 null。
//   orchestrator 无会话时返回 { contextUsage: null }：按钮只显圆环（0%），面板显「—」。
//   ContextUsage 见 ../harness/shared/interaction.ts（usedTokens / maxTokens /
//   categories）。分类 name 由 usageFromEntries 生成：System prompt、Tool
//   definitions、Tool calls、Tool results、User messages、Assistant messages、
//   Assistant thinking、Autocompact buffer。
//
// 刷新策略：不做轮询。挂载时取一次让按钮显示真实数字；每次打开面板（hover /
// focus / 点击）再取一次。失败/无数据时按钮只显圆环（无进度），面板显示「—」。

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

/**
 * 数据端点：按 scope 决定只读上下文用量接口。
 *   thread scope       → /thread/:id/context
 *   project / orchestrator scope → /orchestrator/context?project=<projectId>（无 projectId 时省略参数）
 *   无 scope / 其他 scope → null（渲染 null）
 *
 * 说明：宿主在编排器作用域（threadId=null、projectRef 非空）给 composer.action 注入点
 * 传 {kind:"project", id:selectedProjectId}，没有独立 orchestrator 标识；因此 project
 * scope 也映射到编排器端点（编排器有会话时显示真实用量，无会话时返回
 * {contextUsage:null} → 空环 0%、面板「—」）。
 */
export function contextEndpoint(scope, projectId) {
  if (!scope) return null;
  if (scope.kind === "thread" && scope.id) return `/thread/${encodeURIComponent(scope.id)}/context`;
  if (scope.kind === "project" || scope.kind === "orchestrator") {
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
    zIndex: 60,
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

  function Meter(props) {
    // chip 契约 props：{ projectId, scope, theme }。thread 走 /thread/:id/context；
    // project / orchestrator scope 走 /orchestrator/context?project=<projectId>
    // （宿主把编排器作用域呈现为 {kind:"project"}，故 project 也映射编排器端点）；
    // 无 scope / 其他 scope 没有对应端点，渲染 null。
    const endpoint = contextEndpoint(props.scope, props.projectId);
    if (!endpoint) return null;

    // 测试/预览可注入 usage；宿主只传 chip 契约 props，此时走挂载 fetch。
    const injectedUsage = props.usage;
    const [open, setOpen] = useState(false);
    const [focused, setFocused] = useState(false);
    const [fetchedUsage, setFetchedUsage] = useState(null);
    const [anchor, setAnchor] = useState(null);
    const buttonRef = useRef(null);
    const hoverTimer = useRef(null);

    const usage = injectedUsage || fetchedUsage;
    const view = usageView(usage);

    const load = useCallback(async () => {
      try {
        const res = await fetch(endpoint);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const next = data && data.contextUsage ? data.contextUsage : null;
        setFetchedUsage(next);
      } catch (error) {
        setFetchedUsage(null);
      }
    }, [endpoint]);

    // 挂载时取一次（不做轮询）：让按钮立即显示真实数字。
    useEffect(() => {
      void load();
    }, [load]);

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

    // 计算面板锚点：bottom 对齐按钮 top、向上 8px 间隙；水平按按钮左缘，
    // clamp 到视口 [8, innerWidth - width - 8]。width 取 min(280, innerWidth-16)。
    // 单独抽出，供打开瞬间与布局变化的轻量重算共用，保证同一套几何。
    const computeAnchor = useCallback(() => {
      const rect = buttonRef.current && buttonRef.current.getBoundingClientRect();
      if (!rect) return null;
      const viewportWidth = window.innerWidth;
      const width = Math.min(280, viewportWidth - 16);
      const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));
      return { left, top: rect.top, width };
    }, []);

    // 面板锚定：**打开时定位一次**（openPanel 已按按钮矩形 setAnchor），此后
    // **不做 requestAnimationFrame 逐帧跟踪**——雾湖的 canvas 动画 /
    // backdrop-filter 重绘会让按钮矩形出现亚像素抖动，逐帧 setAnchor 会让
    // React 每帧重渲染、composer（含昂贵 backdrop-filter）反复重绘 → 视觉抖动
    // + 主线程被占用 + 点击被吞（"点击无法响应"）。
    //
    // 改为轻量重算：ResizeObserver 观察按钮及少量祖先容器（composer 布局），
    // 只在尺寸**实际变化**时触发（不随 paint 逐帧）；回调节流到一次 rAF，且
    // 重算结果与当前锚点差 < ANCHOR_THRESHOLD（2px）时不更新——亚像素抖动
    // 不触发重渲染。编排器作用域数据加载导致 composer 高度变化时，观察的祖先
    // 容器尺寸变化 → 触发重算，面板仍贴住触发器；关闭 / 卸载时断开观察者、
    // 取消节流 rAF，无泄漏。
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
      void load(); // 悬停/聚焦/点击打开时取一次（重开再取）
    }, [computeAnchor, load]);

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

  return { chips: { "ctx-usage": Meter } };
}
