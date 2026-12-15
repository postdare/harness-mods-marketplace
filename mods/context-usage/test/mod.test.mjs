import assert from "node:assert/strict";
import test from "node:test";
import createMod, {
  formatTokens,
  groupCategories,
  ringGeometry,
  contextEndpoint,
  usageView,
  isCritical,
  CRITICAL_PERCENT,
  SEGMENT_TINTS,
} from "../ui.js";

// 测试用全局：hover/focus 打开会读 window 尺寸并 fetch 端点；stub 掉避免副作用。
// window 需可 add/removeEventListener（打开期间的关闭监听 / 锚点跟踪循环）。
globalThis.window = globalThis.window || {
  innerWidth: 800,
  addEventListener() {},
  removeEventListener() {},
};
globalThis.document = globalThis.document || { addEventListener() {}, removeEventListener() {} };
globalThis.fetch = globalThis.fetch || (() => Promise.resolve({ ok: true, json: async () => ({ contextUsage: null }) }));

// RAF 控制：打开后的锚点重算只通过 ResizeObserver 回调（节流到 rAF），不再有
// 逐帧跟踪循环；测试里手动推进 rAF 队列以执行节流后的重算。
const rafQueue = new Map();
let rafSeq = 0;
globalThis.requestAnimationFrame = (cb) => { const id = ++rafSeq; rafQueue.set(id, cb); return id; };
globalThis.cancelAnimationFrame = (id) => { rafQueue.delete(id); };
const rafTick = () => {
  const cbs = [...rafQueue.values()];
  rafQueue.clear();
  for (const cb of cbs) cb();
};

// ResizeObserver 控制：记录观察的元素与断开状态，让测试可手动触发一次 resize
// 回调（模拟布局变化），并断言观察范围与关闭时的清理。
class FakeResizeObserver {
  constructor(cb) { this.cb = cb; this.observed = []; this.disconnected = false; FakeResizeObserver.instances.push(this); }
  observe(el) { this.observed.push(el); }
  unobserve() {}
  disconnect() { this.disconnected = true; }
}
FakeResizeObserver.instances = [];
globalThis.ResizeObserver = FakeResizeObserver;

// Fake React: createElement builds a plain element tree; hooks are no-ops so
// the mount/panel fetch never runs here. Usage is injected via the optional
// `usage` prop so the button/panel assertions are deterministic.
const React = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  useState: (initial) => [initial, () => {}],
  useEffect: () => {},
  useCallback: (fn) => fn,
  useRef: () => ({ current: null }),
};

/** Collect the text a rendered subtree produces (strings; skips component fns). */
function textOf(node) {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (typeof node === "object") return node.children ? textOf(node.children) : "";
  return "";
}

/** Depth-first find the first element of a given component type ("svg", "button", …). */
function findByType(node, type) {
  if (node == null) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findByType(item, type);
      if (found) return found;
    }
    return null;
  }
  if (typeof node === "object" && node.type === type) return node;
  if (typeof node === "object" && node.children) return findByType(node.children, type);
  return null;
}

/** Expand function components (like the inner Gauge) so svg/circle elements are visible. */
function render(node, parent = null) {
  if (node == null) return node;
  if (typeof node === "string" || typeof node === "number") return node;
  if (Array.isArray(node)) return node.map((n) => render(n, parent));
  if (typeof node === "object") {
    if (typeof node.type === "function") return render(node.type(node.props || {}), parent);
    const out = { type: node.type, props: node.props };
    // 模拟 React：把 ref 挂到渲染出的元素上，供 getBoundingClientRect 读取；
    // 同时串起 parentElement 链，供 ResizeObserver 观察按钮及其容器。
    out.children = node.children ? render(node.children, out) : [];
    out.parentElement = parent;
    if (node.props && node.props.ref) node.props.ref.current = out;
    return out;
  }
  return node;
}

/**
 * 有状态 mini renderer：支持 useState/useRef/useCallback/useEffect 在多次渲染间
 * 保留，便于驱动 hover / focus 事件、运行打开期间的关闭/锚点跟踪 effect，并断言
 * 面板位置与清理。
 *   - refs[i].current 指向渲染出的元素（render 挂载 ref），按钮几何可由
 *     buttonRect 注入（每次渲染重读，可随时改以模拟按钮移动）。
 *   - flush() 运行标脏的 effect（含 cleanup）；unmount() 运行全部 cleanup。
 */
function createMount() {
  const state = [];
  const refs = [];
  const callbacks = [];
  const effects = [];
  let idx = 0;
  let cbIdx = 0;
  let effectIdx = 0;

  const depsEqual = (a, b) => {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    return a.every((v, i) => Object.is(v, b[i]));
  };

  const statefulReact = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (initial) => {
      const i = idx++;
      if (!(i in state)) state[i] = initial;
      return [state[i], (v) => { state[i] = typeof v === "function" ? v(state[i]) : v; }];
    },
    useCallback: (fn, deps) => {
      const i = cbIdx++;
      if (!callbacks[i]) callbacks[i] = { fn, deps };
      const slot = callbacks[i];
      if (!depsEqual(slot.deps, deps)) { slot.fn = fn; slot.deps = deps; }
      return slot.fn;
    },
    useEffect: (fn, deps) => {
      const i = effectIdx++;
      if (!effects[i]) effects[i] = { fn, deps, cleanup: null, prevDeps: null };
      const slot = effects[i];
      const changed = !slot.prevDeps || !depsEqual(slot.prevDeps, deps);
      slot.fn = fn;
      slot.deps = deps;
      if (changed) slot.dirty = true;
    },
    useRef: () => {
      const i = idx++;
      if (!refs[i]) refs[i] = { current: null };
      return refs[i];
    },
  };

  const view = createMod({ React: statefulReact }).chips["ctx-usage"];
  const mount = {
    state,
    refs,
    // 按钮几何（可随时改以模拟按钮移动 / 视口边界）。
    buttonRect: { left: 0, top: 0, width: 22, height: 22 },
    render(props) {
      idx = 0;
      cbIdx = 0;
      effectIdx = 0;
      const tree = render(view(props));
      const button = findByType(tree, "button");
      if (button) button.getBoundingClientRect = () => ({ ...mount.buttonRect });
      return tree;
    },
    // 运行标脏的 effect（先 cleanup 再执行），返回是否有 effect 运行。
    flush() {
      let ran = false;
      for (let i = 0; i < effects.length; i++) {
        const slot = effects[i];
        if (!slot || !slot.dirty) continue;
        slot.dirty = false;
        ran = true;
        if (slot.cleanup) { slot.cleanup(); slot.cleanup = null; }
        slot.cleanup = typeof slot.fn === "function" ? slot.fn() : undefined;
        slot.prevDeps = slot.deps;
      }
      return ran;
    },
    // 卸载：运行全部 cleanup（模拟组件卸载）。
    unmount() {
      for (const slot of effects) {
        if (slot && slot.cleanup) { slot.cleanup(); slot.cleanup = null; }
        if (slot) { slot.prevDeps = null; slot.dirty = false; }
      }
    },
  };
  return mount;
}

const fakeUsage = {
  usedTokens: 182000,
  maxTokens: 200000,
  percentage: 91,
  model: "claude",
  categories: [
    { name: "System prompt", tokens: 12000, kind: "used" },
    { name: "Tool definitions", tokens: 8000, kind: "used" },
    { name: "User messages", tokens: 162000, kind: "used" },
  ],
};

const normalUsage = {
  usedTokens: 50000,
  maxTokens: 200000,
  percentage: 25,
  model: "claude",
  categories: [
    { name: "System prompt", tokens: 12000, kind: "used" },
    { name: "Tool definitions", tokens: 8000, kind: "used" },
    { name: "User messages", tokens: 30000, kind: "used" },
  ],
};

test("createMod returns a chips.ctx-usage renderer", () => {
  const mod = createMod({ React });
  assert.ok(mod.chips["ctx-usage"]);
});

test("non-renderable scopes render null; project/orchestrator scope renders a ring button", () => {
  const view = createMod({ React }).chips["ctx-usage"];
  assert.equal(view({ theme: "dark", scope: null }), null);
  // 编排器作用域（宿主呈现为 {kind:"project"}）：现在渲染圆环按钮（编排器端点）。
  const proj = render(view({ theme: "dark", scope: { kind: "project", id: "p1" }, projectId: "p1", usage: fakeUsage }));
  assert.ok(proj, "project scope should render (not null)");
  assert.equal(proj.type, "div");
  const projButton = proj.children.find((child) => child && child.type === "button");
  assert.ok(projButton, "project scope should contain a <button>");
  assert.equal(projButton.props["aria-label"], "上下文用量 182k / 200k");
  // orchestrator 同样渲染圆环按钮（端点 /orchestrator/context?project=…）。
  const orch = render(view({ theme: "dark", scope: { kind: "orchestrator", id: "global" }, projectId: "p1", usage: fakeUsage }));
  assert.ok(orch, "orchestrator scope should render (not null)");
  assert.equal(orch.type, "div");
  const button = orch.children.find((child) => child && child.type === "button");
  assert.ok(button, "orchestrator scope should contain a <button>");
  assert.equal(button.props["aria-label"], "上下文用量 182k / 200k");
});

test("contextEndpoint selects the read-only usage endpoint per scope", () => {
  assert.equal(contextEndpoint({ kind: "thread", id: "t1" }, "p1"), "/thread/t1/context");
  assert.equal(contextEndpoint({ kind: "thread", id: "t 1" }, "p1"), "/thread/t%201/context");
  // project（编排器作用域呈现形式）与 orchestrator 都用编排器端点。
  assert.equal(contextEndpoint({ kind: "project", id: "p1" }, "p1"), "/orchestrator/context?project=p1");
  assert.equal(contextEndpoint({ kind: "project", id: "p1" }, "a b"), "/orchestrator/context?project=a%20b");
  assert.equal(contextEndpoint({ kind: "project", id: "p1" }, null), "/orchestrator/context");
  assert.equal(contextEndpoint({ kind: "orchestrator", id: "global" }, "p1"), "/orchestrator/context?project=p1");
  assert.equal(contextEndpoint({ kind: "orchestrator", id: "global" }, "a b"), "/orchestrator/context?project=a%20b");
  assert.equal(contextEndpoint({ kind: "orchestrator", id: "global" }, null), "/orchestrator/context");
  assert.equal(contextEndpoint(null, "p1"), null);
  assert.equal(contextEndpoint({ kind: "thread", id: null }, "p1"), null);
  assert.equal(contextEndpoint({ kind: "something-else", id: "x" }, "p1"), null);
});

test("thread scope renders a pure-ring trigger (no bg/border/shadow), no text label", () => {
  const view = createMod({ React }).chips["ctx-usage"];
  const root = render(view({ theme: "dark", scope: { kind: "thread", id: "t1" }, usage: normalUsage }));
  assert.equal(root.type, "div");
  assert.match(root.props.className, /cu-meter-wrap/);
  const button = root.children.find((child) => child && child.type === "button");
  assert.ok(button, "root should contain a <button>");
  // 触发器是纯圆环：无背景、无边框、无投影（非 hover/focus 态）。
  assert.equal(button.props.style.background, "transparent");
  assert.equal(button.props.style.border, "none");
  assert.equal(button.props.style.boxShadow, undefined);
  assert.equal(button.props.style.width, "22px");
  assert.equal(button.props.style.height, "22px");
  // 正圆：宽高一致 + borderRadius 50%（无方形底）；appearance:none 去原生 chrome。
  assert.equal(button.props.style.width, button.props.style.height);
  assert.equal(button.props.style.borderRadius, "50%");
  assert.equal(button.props.style.appearance, "none");
  assert.equal(button.props.style.WebkitAppearance, "none");
  assert.equal(button.props["aria-label"], "上下文用量 50k / 200k");
  assert.equal(button.props.title, "50k / 200k");
  // 按钮无文字（只有圆环）。
  assert.equal(textOf(button), "");
  // 圆环存在：svg + 背景环（border-strong）+ 进度环（accent，strokeDasharray 计算）。
  const svg = findByType(button, "svg");
  assert.ok(svg, "button should contain an svg ring");
  const circles = (svg.children || []).filter((child) => child && child.type === "circle");
  assert.equal(circles.length, 2, "ring should have background + progress circles");
  const progress = circles.find((child) => child.props && child.props.strokeDasharray != null);
  assert.ok(progress, "progress circle should carry strokeDasharray");
  assert.equal(progress.props.stroke, "var(--accent)");
  const background = circles.find((child) => child !== progress);
  assert.equal(background.props.stroke, "var(--border-strong)");
  // 无窗口：maxTokens 为 null 时按钮仍只有圆环，aria 回退为「上下文用量」。
  const noWindow = render(view({ theme: "dark", scope: { kind: "thread", id: "t1" },
    usage: { ...fakeUsage, maxTokens: null, percentage: null } }));
  const button2 = noWindow.children.find((child) => child && child.type === "button");
  assert.equal(button2.props["aria-label"], "上下文用量");
  assert.equal(button2.props.title, "上下文用量");
  assert.equal(textOf(button2), "");
});

test("hover opens the panel; panel shows header, 3 segment rows, and Total row", () => {
  const mount = createMount();
  const props = { theme: "dark", scope: { kind: "thread", id: "t1" }, usage: normalUsage };
  let root = mount.render(props);
  // 首次 render 后 refs 已创建；注入按钮 getBoundingClientRect 供 openPanel 锚定。
  // 初始：面板未打开。
  assert.equal(root.children.some((child) => child && child.props && child.props.className === "cu-meter-popover"), false);

  // hover 进入 → 面板打开。
  root.props.onMouseEnter();
  root = mount.render(props);
  const popover = root.children.find((child) => child && child.props && child.props.className === "cu-meter-popover");
  assert.ok(popover, "hover should open the panel");
  // 面板用 harness popover 样式。
  assert.equal(popover.props.style.background, "var(--surface-popover)");
  assert.equal(popover.props.style.borderRadius, "var(--radius-panel)");
  assert.equal(popover.props.style.border, "1px solid var(--border)");
  assert.equal(popover.props.style.boxShadow, "var(--shadow-popover)");
  // header：标题 + 百分比。
  const header = popover.children.find((child) => child.props && child.props.className === "cu-meter-panel-header");
  assert.ok(header, "panel should contain a header");
  assert.equal(textOf(header.children[0]), "上下文用量");
  assert.equal(textOf(header.children[1]), "25%");
  // 堆叠条：三段（System/Tools/Messages），宽度按各段占总窗口比例。
  const stack = popover.children.find((child) => child.props && child.props.className === "cu-meter-stack");
  assert.ok(stack, "panel should contain the stacked bar");
  const segs = stack.children.filter((child) => child.props && /cu-meter-seg/.test(child.props.className));
  assert.equal(segs.length, 3, "stacked bar should have 3 segments");
  assert.equal(segs[0].props.style.width, "6%");  // 12000/200000
  assert.equal(segs[1].props.style.width, "4%");  // 8000/200000
  assert.equal(segs[2].props.style.width, "15%"); // 30000/200000
  // 三段固定色递增透明度（--panel-accent，opacity 递增）。
  const opacities = segs.map((s) => s.props.style.opacity);
  assert.deepEqual(opacities, [0.32, 0.6, 0.9]);
  // 分段明细：System/Tools/Messages + k 数值。
  const rows = popover.children.filter((child) => child.props && child.props.className === "cu-meter-row");
  assert.equal(rows.length, 3);
  assert.match(textOf(rows[0]), /System/);
  assert.match(textOf(rows[0]), /12k/);
  assert.match(textOf(rows[1]), /Tools/);
  assert.match(textOf(rows[1]), /8k/);
  assert.match(textOf(rows[2]), /Messages/);
  assert.match(textOf(rows[2]), /30k/);
  // Total 行。
  const total = popover.children.find((child) => child.props && child.props.className === "cu-meter-total");
  assert.ok(total, "panel should contain a Total row");
  assert.match(textOf(total), /Total/);
  assert.match(textOf(total), /50k \/ 200k/);
});

test("keyboard focus opens the panel; focus/hover keep the trigger pure-ring (no ghost background)", () => {
  const mount = createMount();
  const props = { theme: "dark", scope: { kind: "thread", id: "t1" }, usage: normalUsage };
  let root = mount.render(props);
  const button0 = root.children.find((child) => child && child.type === "button");
  assert.equal(button0.props.style.background, "transparent");

  // focus → 面板打开；背景保持 transparent（无 --ghost-hover 灰底）；焦点环是
  // **极细中性环**（--border-strong），不应用 accent 蓝环（无蓝色背景块）；
  // 焦点环为圆形跟随（正圆 + 无背景，无方形）。
  button0.props.onFocus();
  root = mount.render(props);
  const button1 = root.children.find((child) => child && child.type === "button");
  assert.equal(button1.props.style.background, "transparent");
  assert.doesNotMatch(button1.props.style.background, /ghost/);
  assert.equal(button1.props.style.borderRadius, "50%");
  assert.equal(button1.props.style.boxShadow, "0 0 0 1px var(--border-strong)");
  assert.doesNotMatch(button1.props.style.boxShadow, /var\(--accent\)/);
  const popover = root.children.find((child) => child && child.props && child.props.className === "cu-meter-popover");
  assert.ok(popover, "focus should open the panel");

  // hover 进入 → 面板打开，但背景仍 transparent（纯圆环，无灰底）。
  const mount2 = createMount();
  let root2 = mount2.render(props);
  root2.props.onMouseEnter();
  root2 = mount2.render(props);
  const button2 = root2.children.find((child) => child && child.type === "button");
  assert.equal(button2.props.style.background, "transparent");
  assert.doesNotMatch(button2.props.style.background, /ghost/);
  assert.equal(button2.props.style.boxShadow, undefined);
  const popover2 = root2.children.find((child) => child && child.props && child.props.className === "cu-meter-popover");
  assert.ok(popover2, "hover should open the panel");
});

test("percent ≥ 85 turns ring, header percent, and Total red", () => {
  const mount = createMount();
  const props = { theme: "dark", scope: { kind: "thread", id: "t1" }, usage: fakeUsage }; // 91%
  let root = mount.render(props);
  root.props.onMouseEnter();
  root = mount.render(props);

  const popover = root.children.find((child) => child && child.props && child.props.className === "cu-meter-popover");
  assert.ok(popover, "panel should open");
  const header = popover.children.find((child) => child.props && child.props.className === "cu-meter-panel-header");
  assert.equal(textOf(header.children[1]), "91%");
  assert.equal(header.children[1].props.style.color, "var(--panel-bad)");
  const total = popover.children.find((child) => child.props && child.props.className === "cu-meter-total");
  const totalValue = total.children[1];
  assert.equal(totalValue.props.style.color, "var(--panel-bad)");
  assert.match(textOf(totalValue), /182k \/ 200k/);
  // ring 进度环也变红。
  const svg = findByType(root, "svg");
  const circles = (svg.children || []).filter((child) => child && child.type === "circle");
  const progress = circles.find((child) => child.props && child.props.strokeDasharray != null);
  assert.equal(progress.props.stroke, "var(--panel-bad)");
});

test("panel anchors on open once (no per-frame rAF loop); ResizeObserver re-anchors on layout change above threshold; sub-pixel jitter does not re-render; cleans up on close", () => {
  // 用可派发事件的 window：打开期间的关闭监听（scroll → close）可被驱动。
  const winListeners = new Map();
  const testWindow = {
    innerWidth: 800,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = winListeners.get(type) || [];
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    },
    dispatch(type, ...args) { for (const fn of winListeners.get(type) || []) fn(...args); },
  };
  const prevWindow = globalThis.window;
  globalThis.window = testWindow;
  try {
    FakeResizeObserver.instances = [];
    const mount = createMount();
    const props = { theme: "dark", scope: { kind: "thread", id: "t1" }, usage: normalUsage };
    let root = mount.render(props);
    mount.flush(); // 挂载 effect（取一次数据）；未打开，无观察者、无 RAF。

    // 按钮初始位置（打开时按钮已就位）：打开瞬间用 computeAnchor 定位一次。
    mount.buttonRect = { left: 100, top: 200, width: 22, height: 22 };
    root.props.onMouseEnter(); // 打开：用当前矩形计算锚点并 setOpen(true)。
    root = mount.render(props);
    mount.flush(); // 打开期间 effect → 建立 ResizeObserver（观察按钮 + 容器）。

    const popoverOf = (r) => r.children.find((c) => c && c.props && c.props.className === "cu-meter-popover");
    let popover = popoverOf(root);
    assert.ok(popover, "hover should open the panel");
    // 面板贴住按钮：left/top 取按钮矩形；bottom 对齐按钮 top（向上 8px 间隙）。
    assert.equal(popover.props.style.left, 100);
    assert.equal(popover.props.style.top, 200);
    assert.equal(popover.props.style.transform, "translateY(calc(-100% - 8px))");
    // 关键修复：打开不再调度逐帧 RAF 跟踪循环（雾湖下不再每帧重渲染）。
    assert.equal(rafQueue.size, 0, "opening must not schedule a per-frame RAF loop");

    // ResizeObserver 观察按钮及其容器（composer 布局）。
    assert.equal(FakeResizeObserver.instances.length, 1, "open should create exactly one ResizeObserver");
    const ro = FakeResizeObserver.instances[0];
    const button = findByType(root, "button");
    assert.ok(ro.observed.includes(button), "ResizeObserver should observe the button");
    assert.ok(button.parentElement, "button should have a container for the observer");
    assert.ok(ro.observed.includes(button.parentElement), "ResizeObserver should observe the button container");
    assert.ok(ro.observed.length >= 2, "ResizeObserver should observe button + container");

    // 布局变化超过阈值（>2px）：ResizeObserver 回调 → 节流 rAF → 重算锚点。
    mount.buttonRect = { left: 320, top: 640, width: 22, height: 22 };
    ro.cb();
    assert.equal(rafQueue.size, 1, "resize callback should schedule exactly one throttled recompute");
    rafTick();
    root = mount.render(props);
    mount.flush();
    popover = popoverOf(root);
    assert.ok(popover, "panel should stay open after the layout change");
    assert.equal(popover.props.style.left, 320);
    assert.equal(popover.props.style.top, 640);

    // 亚像素抖动（<2px）：重算不更新锚点（不触发重渲染，雾湖下不抖）。
    mount.buttonRect = { left: 320.5, top: 640.4, width: 22, height: 22 };
    ro.cb();
    rafTick();
    root = mount.render(props);
    mount.flush();
    popover = popoverOf(root);
    assert.equal(popover.props.style.left, 320, "sub-pixel jitter must not move the panel");
    assert.equal(popover.props.style.top, 640, "sub-pixel jitter must not move the panel");

    // 视口 clamp：按钮移到右缘，left 被夹到 innerWidth - width - 8。
    mount.buttonRect = { left: 790, top: 500, width: 22, height: 22 };
    ro.cb();
    rafTick();
    root = mount.render(props);
    mount.flush();
    popover = popoverOf(root);
    assert.equal(popover.props.style.left, 800 - 280 - 8); // 512

    // 关闭（scroll）→ 断开 ResizeObserver、取消节流 rAF，无泄漏。
    testWindow.dispatch("scroll");
    root = mount.render(props);
    mount.flush();
    popover = popoverOf(root);
    assert.ok(!popover, "scroll should close the panel");
    assert.equal(rafQueue.size, 0, "throttle rAF should be cancelled on close");
    assert.equal(ro.disconnected, true, "ResizeObserver should be disconnected on close");
  } finally {
    globalThis.window = prevWindow;
  }
});

test("ringGeometry computes stroke progress", () => {
  const full = ringGeometry(100);
  assert.equal(full.offset, 0);
  assert.equal(full.filled, 1);
  const empty = ringGeometry(0);
  assert.ok(Math.abs(empty.offset - empty.circumference) < 1e-9);
  assert.equal(empty.filled, 0);
  const half = ringGeometry(50);
  assert.ok(Math.abs(half.offset - half.circumference * 0.5) < 1e-9);
  assert.equal(half.filled, 0.5);
  // 越界夹取 + 非有限值按 0。
  assert.equal(ringGeometry(150).offset, 0);
  assert.equal(ringGeometry(-10).filled, 0);
  assert.equal(ringGeometry(Number.NaN).filled, 0);
  // viewBox 16、r=6 → circumference = 2πr。
  assert.ok(Math.abs(half.circumference - 2 * Math.PI * 6) < 1e-9);
});

test("isCritical threshold is 85 percent (inclusive)", () => {
  assert.equal(CRITICAL_PERCENT, 85);
  assert.equal(isCritical(0), false);
  assert.equal(isCritical(84.9), false);
  assert.equal(isCritical(85), true);
  assert.equal(isCritical(91), true);
  assert.equal(isCritical(100), true);
  assert.equal(isCritical(Number.NaN), false);
  assert.equal(isCritical(Number.POSITIVE_INFINITY), false);
});

test("usageView computes three segments, sum/total percent, k display, critical", () => {
  const view = usageView(fakeUsage);
  assert.deepEqual(view.groups, { System: 12000, Tools: 8000, Messages: 162000 });
  assert.equal(view.used, 182000);           // 三段合计
  assert.equal(view.maxTokens, 200000);
  assert.equal(view.hasWindow, true);
  assert.equal(view.percent, 91);
  assert.equal(view.critical, true);
  assert.equal(view.rows.length, 3);
  assert.equal(view.rows[0].label, "System");
  assert.equal(view.rows[0].value, 12000);
  assert.equal(view.rows[1].value, 8000);
  assert.equal(view.rows[2].value, 162000);

  // 正常（<85%）：critical=false；无窗口 → percent 0。
  const normal = usageView(normalUsage);
  assert.equal(normal.critical, false);
  assert.equal(normal.percent, 25);
  const noWindow = usageView({ ...fakeUsage, maxTokens: null });
  assert.equal(noWindow.hasWindow, false);
  assert.equal(noWindow.percent, 0);
  assert.equal(noWindow.critical, false);
  // 空 categories → 三段全 0、无 used（回退 usedTokens）。
  const empty = usageView({ usedTokens: 182000, maxTokens: 200000, categories: [] });
  assert.deepEqual(empty.groups, { System: 0, Tools: 0, Messages: 0 });
  assert.equal(empty.used, 182000);
  assert.equal(empty.hasCategories, false);
});

test("SEGMENT_TINTS are fixed colors at increasing opacity", () => {
  assert.equal(SEGMENT_TINTS.length, 3);
  assert.deepEqual(SEGMENT_TINTS.map((s) => s.label), ["System", "Tools", "Messages"]);
  const opacities = SEGMENT_TINTS.map((s) => s.opacity);
  assert.ok(opacities[0] < opacities[1] && opacities[1] < opacities[2], "opacity should increase");
});

test("groupCategories maps categories to System/Tools/Messages", () => {
  const categories = [
    { name: "System prompt", tokens: 12000, kind: "used" },
    { name: "Tool definitions", tokens: 3000, kind: "used" },
    { name: "Tool calls", tokens: 2000, kind: "used" },
    { name: "Tool results", tokens: 3000, kind: "used" },
    { name: "User messages", tokens: 100000, kind: "used" },
    { name: "Assistant messages", tokens: 60000, kind: "used" },
    { name: "Assistant thinking", tokens: 2000, kind: "used" },
    { name: "Autocompact buffer", tokens: 18000, kind: "buffer" },
  ];
  assert.deepEqual(groupCategories(categories), { System: 12000, Tools: 8000, Messages: 162000 });
  // 未知行（free / deferred / 未命中）不计数。
  const extras = [...categories,
    { name: "Unused window", tokens: 99999, kind: "free" },
    { name: "Deferred tools", tokens: 500, kind: "deferred" }];
  assert.deepEqual(groupCategories(extras), { System: 12000, Tools: 8000, Messages: 162000 });
  // 空 categories 全为 0。
  assert.deepEqual(groupCategories([]), { System: 0, Tools: 0, Messages: 0 });
  assert.deepEqual(groupCategories(null), { System: 0, Tools: 0, Messages: 0 });
});

test("formatTokens boundaries", () => {
  assert.equal(formatTokens(500), "500");
  assert.equal(formatTokens(0), "0");
  assert.equal(formatTokens(999), "999");
  assert.equal(formatTokens(12000), "12k");
  assert.equal(formatTokens(162000), "162k");
  assert.equal(formatTokens(200000), "200k");
  assert.equal(formatTokens(34234), "34.2k");
  assert.equal(formatTokens(1000000), "1M");
  assert.equal(formatTokens(1500000), "1.5M");
  // 非法输入 → "—"
  assert.equal(formatTokens(-1), "—");
  assert.equal(formatTokens(Number.NaN), "—");
  assert.equal(formatTokens(Number.POSITIVE_INFINITY), "—");
});
