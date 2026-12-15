import assert from "node:assert/strict";
import test from "node:test";
import createMod, { formatTokens, groupCategories } from "../ui.js";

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

test("createMod returns a composer.above renderer", () => {
  const mod = createMod({ React });
  assert.ok(mod["composer.above"]);
});

test("non-thread scopes render null", () => {
  const view = createMod({ React })["composer.above"];
  assert.equal(view({ theme: "dark", visible: true, scope: null }), null);
  assert.equal(view({ theme: "dark", visible: true, scope: { kind: "project", id: "p1" } }), null);
  assert.equal(view({ theme: "dark", visible: true, scope: { kind: "orchestrator", id: "global" } }), null);
  assert.equal(view({ theme: "dark", visible: false, scope: { kind: "thread", id: "t1" } }), null);
});

test("thread scope renders a button carrying used/max text", () => {
  const view = createMod({ React })["composer.above"];
  const root = view({ theme: "dark", visible: true, scope: { kind: "thread", id: "t1" }, usage: fakeUsage });
  assert.equal(root.type, "div");
  assert.match(root.props.className, /cu-meter-wrap/);
  const button = root.children.find((child) => child && child.type === "button");
  assert.ok(button, "root should contain a <button>");
  assert.equal(button.props["aria-label"], "上下文用量");
  const label = textOf(button);
  assert.match(label, /182k\s*\/\s*200k/, `button text should carry used/max, got "${label}"`);
  // 无窗口：maxTokens 为 null 时只显已用。
  const noWindow = view({ theme: "dark", visible: true, scope: { kind: "thread", id: "t1" },
    usage: { ...fakeUsage, maxTokens: null, percentage: null } });
  const button2 = noWindow.children.find((child) => child && child.type === "button");
  assert.match(textOf(button2), /已用\s*182k/);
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
