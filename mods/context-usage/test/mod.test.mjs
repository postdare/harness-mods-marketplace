import assert from "node:assert/strict";
import test from "node:test";
import createMod, { formatTokens, groupCategories, ringGeometry, contextEndpoint } from "../ui.js";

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
function render(node) {
  if (node == null) return node;
  if (typeof node === "string" || typeof node === "number") return node;
  if (Array.isArray(node)) return node.map(render);
  if (typeof node === "object") {
    if (typeof node.type === "function") return render(node.type(node.props || {}));
    return { type: node.type, props: node.props, children: node.children ? render(node.children) : [] };
  }
  return node;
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

test("createMod returns a chips.ctx-usage renderer", () => {
  const mod = createMod({ React });
  assert.ok(mod.chips["ctx-usage"]);
});

test("non-renderable scopes render null; orchestrator scope renders a ring button", () => {
  const view = createMod({ React }).chips["ctx-usage"];
  assert.equal(view({ theme: "dark", scope: null }), null);
  assert.equal(view({ theme: "dark", scope: { kind: "project", id: "p1" } }), null);
  // orchestrator 不再返回 null：渲染圆环按钮（端点 /orchestrator/context?project=…）。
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
  assert.equal(contextEndpoint({ kind: "orchestrator", id: "global" }, "p1"), "/orchestrator/context?project=p1");
  assert.equal(contextEndpoint({ kind: "orchestrator", id: "global" }, "a b"), "/orchestrator/context?project=a%20b");
  assert.equal(contextEndpoint({ kind: "orchestrator", id: "global" }, null), "/orchestrator/context");
  assert.equal(contextEndpoint({ kind: "project", id: "p1" }, "p1"), null);
  assert.equal(contextEndpoint(null, "p1"), null);
  assert.equal(contextEndpoint({ kind: "thread", id: null }, "p1"), null);
});

test("thread scope renders a ring-only button (svg ring, no text label)", () => {
  const view = createMod({ React }).chips["ctx-usage"];
  const root = render(view({ theme: "dark", scope: { kind: "thread", id: "t1" }, usage: fakeUsage }));
  assert.equal(root.type, "div");
  assert.match(root.props.className, /cu-meter-wrap/);
  const button = root.children.find((child) => child && child.type === "button");
  assert.ok(button, "root should contain a <button>");
  assert.equal(button.props["aria-label"], "上下文用量 182k / 200k");
  assert.equal(button.props.title, "182k / 200k");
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
