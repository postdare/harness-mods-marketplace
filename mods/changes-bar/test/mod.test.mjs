import assert from "node:assert/strict";
import test from "node:test";
import createMod from "../ui.js";
import { computeTurnDelta, parseNumstat, parseStatusPaths } from "../mod.mjs";

// ---- 轻量 React：createElement 生成可遍历树；useState/useEffect 支持重渲染。 ----
function createElement(type, props, ...children) {
  return { type, props: props || {}, children: children.flat(Infinity).filter((c) => c != null && c !== false) };
}

function textOf(node) {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  return (node.children || []).map(textOf).join("");
}

function buttons(node, out = []) {
  if (!node || typeof node !== "object") return out;
  if (node.type === "button") out.push(node);
  for (const child of node.children || []) buttons(child, out);
  return out;
}

function makeStorage(record) {
  return {
    subscribe(key, listener, opts) {
      if (opts?.emitInitial) listener(record ? { found: true, value: record } : { found: false, value: undefined });
      return () => {};
    },
  };
}

/** 组合 createMod 与一个共享 hook 状态的渲染器，让 Footer 的订阅/状态闭环可测。 */
function makeModAndRenderer(record, { invokeCommand = () => {} } = {}) {
  const store = [];
  let current = null;
  let idx = 0;
  let effectFns = [];
  let props = {};
  function useState(initial) {
    const i = idx++;
    if (!(i in store)) store[i] = { value: initial };
    const setter = (next) => {
      const v = typeof next === "function" ? next(store[i].value) : next;
      if (v !== store[i].value) {
        store[i].value = v;
        current = renderOnce();
      }
    };
    return [store[i].value, setter];
  }
  function useEffect(fn) {
    effectFns.push(fn);
  }
  function renderOnce() {
    idx = 0;
    effectFns = [];
    current = Footer(props);
    for (const fn of effectFns) fn();
    return current;
  }
  const React = { createElement, useState, useEffect };
  const storage = makeStorage(record);
  const { messageFooterViews } = createMod({ React, storage, invokeCommand });
  const Footer = messageFooterViews["changes-bar"];
  function render(nextProps) {
    props = nextProps;
    current = renderOnce();
    return current;
  }
  return { render, get node() { return current; } };
}

// ---- 纯函数：computeTurnDelta ----
test("computeTurnDelta：回合净增文件与行数", () => {
  const delta = computeTurnDelta(
    { vcs: "git", dirtyFiles: 0, additions: 0, deletions: 0 },
    { vcs: "git", dirtyFiles: 2, additions: 10, deletions: 3 },
  );
  assert.deepEqual(delta, { files: 2, additions: 10, deletions: 3 });
});

test("computeTurnDelta：仅行数变化（未新增文件）按至少 1 个文件近似", () => {
  const delta = computeTurnDelta(
    { vcs: "git", dirtyFiles: 3, additions: 20, deletions: 5 },
    { vcs: "git", dirtyFiles: 3, additions: 25, deletions: 5 },
  );
  assert.deepEqual(delta, { files: 1, additions: 5, deletions: 0 });
});

test("computeTurnDelta：增删行被 clamp 到非负", () => {
  const delta = computeTurnDelta(
    { vcs: "git", dirtyFiles: 2, additions: 10, deletions: 0 },
    { vcs: "git", dirtyFiles: 2, additions: 4, deletions: 6 },
  );
  assert.deepEqual(delta, { files: 1, additions: 0, deletions: 6 });
});

test("computeTurnDelta：无净变化 / 缺基线 / 非 git 都返回 null", () => {
  const clean = { vcs: "git", dirtyFiles: 0, additions: 0, deletions: 0 };
  const changed = { vcs: "git", dirtyFiles: 1, additions: 5, deletions: 2 };
  assert.equal(computeTurnDelta(clean, clean), null);
  assert.equal(computeTurnDelta(null, changed), null);
  assert.equal(computeTurnDelta({ vcs: null }, changed), null);
  assert.equal(computeTurnDelta(clean, { vcs: null }), null);
});

test("computeTurnDelta：净删行（无净增）不显示", () => {
  const delta = computeTurnDelta(
    { vcs: "git", dirtyFiles: 1, additions: 5, deletions: 3 },
    { vcs: "git", dirtyFiles: 1, additions: 2, deletions: 1 },
  );
  assert.equal(delta, null);
});

// ---- UI：Footer ----
const threadProps = { conversationId: "thread:t1", turnId: "turn-1", status: "completed", host: null };

test("Footer：completed 且有增量时渲染条，显示文件数与增删行数", () => {
  const { render } = makeModAndRenderer({
    files: 2,
    additions: 12,
    deletions: 5,
    fileDetails: [
      { path: "src/a.ts", additions: 10, deletions: 2 },
      { path: "src/b.ts", additions: 2, deletions: 3 },
    ],
  });
  const bar = render(threadProps);
  assert.ok(bar, "应有条");
  assert.ok(textOf(bar).includes("已编辑 2 个文件"));
  assert.ok(textOf(bar).includes("+12"));
  assert.ok(textOf(bar).includes("−5"));
  assert.ok(textOf(bar).includes("查看变更"));
});

test("Footer：有文件明细时按明细计数", () => {
  const { render } = makeModAndRenderer({ files: 1, additions: 1, deletions: 0, fileDetails: [{ path: "a.ts", additions: 1, deletions: 0 }, { path: "b.ts", additions: 0, deletions: 0 }] });
  assert.ok(textOf(render(threadProps)).includes("已编辑 2 个文件"));
});

test("Footer：缺少 fileDetails（旧记录）时不渲染", () => {
  const { render } = makeModAndRenderer({ files: 2, additions: 12, deletions: 5 });
  assert.equal(render(threadProps), null);
});

test("Footer：running/queued/waiting/cancelled 不渲染", () => {
  const { render } = makeModAndRenderer({ files: 1, additions: 1, deletions: 0, fileDetails: [{ path: "a.ts", additions: 1, deletions: 0 }] });
  for (const status of ["running", "queued", "waiting", "cancelled"]) {
    assert.equal(render({ ...threadProps, status }), null, `status=${status} 应不渲染`);
  }
});

test("Footer：无增量（storage 无记录）不渲染", () => {
  const { render } = makeModAndRenderer(null);
  assert.equal(render(threadProps), null);
});

test("Footer：折叠态切换为单行紧凑条，再点击可展开且头部保持单行无图标", () => {
  const mod = makeModAndRenderer({ files: 1, additions: 2, deletions: 2, fileDetails: [{ path: "src/a.ts", additions: 2, deletions: 2 }] });
  const bar = mod.render(threadProps);
  assert.match(textOf(bar), /a\.ts/);
  assert.doesNotMatch(JSON.stringify(bar), /"type":"rect"/, "展开态不应包含 ± 图标框");
  assert.match(JSON.stringify(bar), /m6 9 6 6 6-6/, "展开态箭头朝下");
  const toggle = buttons(bar).find((b) => textOf(b).includes("已编辑"));
  assert.equal(toggle.props["aria-expanded"], true);
  toggle.props.onClick();
  assert.doesNotMatch(textOf(mod.node), /a\.ts/);
  assert.doesNotMatch(JSON.stringify(mod.node), /"type":"rect"/, "折叠态不应包含 ± 图标框");
  assert.match(JSON.stringify(mod.node), /m9 6 6 6-6 6/, "折叠态箭头朝右");
  assert.match(textOf(mod.node), /已编辑 1 个文件\+2−2/);
  assert.match(textOf(mod.node), /查看变更/);
  const compactToggle = buttons(mod.node).find((b) => textOf(b).includes("已编辑"));
  assert.equal(compactToggle.props["aria-expanded"], false);
  compactToggle.props.onClick();
  assert.match(textOf(mod.node), /a\.ts/);
  assert.equal(buttons(mod.node).find((b) => textOf(b).includes("已编辑")).props["aria-expanded"], true);
});

test("Footer：查看变更打开未提交 diff", () => {
  const calls = [];
  const { render } = makeModAndRenderer({ files: 1, additions: 2, deletions: 2, fileDetails: [{ path: "a.ts", additions: 2, deletions: 2 }] });
  const bar = render({ ...threadProps, host: { openResource: (k, o) => calls.push([k, o]) } });
  const review = buttons(bar).find((b) => textOf(b).includes("查看变更"));
  review.props.onClick();
  assert.deepEqual(calls, [["changes", { mode: "uncommitted" }]]);
});

test("Footer：orchestrator 作用域也显示查看变更 diff 入口", () => {
  const { render } = makeModAndRenderer({ files: 1, additions: 2, deletions: 2, fileDetails: [{ path: "a.ts", additions: 2, deletions: 2 }] });
  const bar = render({ ...threadProps, conversationId: "orchestrator:prj_x" });
  assert.ok(buttons(bar).some((b) => textOf(b).includes("查看变更")));
});

test("Footer：只使用宿主 token，无硬编码颜色", () => {
  const { render } = makeModAndRenderer({ files: 1, additions: 2, deletions: 2, fileDetails: [{ path: "a.ts", additions: 2, deletions: 2 }] });
  const flat = JSON.stringify(render(threadProps));
  assert.match(flat, /var\(--surface-1\)/);
  assert.match(flat, /var\(--status-ok\)/);
  assert.match(flat, /var\(--status-bad\)/);
  assert.match(flat, /var\(--text-primary\)/);
});

test("Footer：展开态展示文件列表、目录路径与红绿增删", () => {
  const { render } = makeModAndRenderer({ files: 2, additions: 2, deletions: 2, worktree: "/Users/kim/Postdare/harness", fileDetails: [
    { path: "index.css", additions: 1, deletions: 1 },
    { path: "threads/ThreadPanel.tsx", additions: 1, deletions: 1 },
  ] });
  const bar = render(threadProps);
  assert.match(textOf(bar), /index\.css/);
  assert.match(textOf(bar), /ThreadPanel\.tsx/);
  assert.match(textOf(bar), /\+1/);
  assert.match(textOf(bar), /−1/);
  assert.match(textOf(bar), /threads\/ThreadPanel\.tsx/);
  assert.doesNotMatch(textOf(bar), /\/Users\/kim/, "行内显示相对路径");
  assert.match(JSON.stringify(bar), /\/Users\/kim\/Postdare\/harness\/threads\/ThreadPanel\.tsx/, "悬停提示绝对路径");
  assert.equal(buttons(bar).find((b) => textOf(b).includes("查看变更")).props.title, "打开未提交变更 diff");
});

test("Footer：文件过多时折叠其余文件", () => {
  const fileDetails = Array.from({ length: 11 }, (_, i) => ({ path: `src/f${i}.ts`, additions: 1, deletions: 0 }));
  const mod = makeModAndRenderer({ files: 11, additions: 11, deletions: 0, fileDetails });
  const bar = mod.render(threadProps);
  assert.doesNotMatch(textOf(bar), /f8\.ts/);
  const more = buttons(bar).find((b) => textOf(b).includes("显示其余 3 个文件"));
  more.props.onClick();
  assert.match(textOf(mod.node), /f10\.ts/);
});

test("Footer：点击指定文件行携带 path 跳转 diff", () => {
  const calls = [];
  const { render } = makeModAndRenderer({
    files: 2,
    additions: 4,
    deletions: 2,
    fileDetails: [
      { path: "src/a.ts", additions: 2, deletions: 1 },
      { path: "src/b.tsx", additions: 2, deletions: 1 },
    ],
  });
  const bar = render({ ...threadProps, host: { openResource: (k, o) => calls.push([k, o]) } });
  const row = buttons(bar).find((b) => textOf(b).includes("b.tsx"));
  assert.ok(row, "应有文件行按钮");
  row.props.onClick();
  assert.deepEqual(calls, [["changes", { mode: "uncommitted", path: "src/b.tsx" }]]);
});

test("parseNumstat：普通、改名与 --no-index 记录", () => {
  const files = parseNumstat("4\t1\tsrc/a.ts\0" + "2\t2\t\0old.ts\0new.ts\0" + "3\t0\t\0/dev/null\0added.txt\0");
  assert.deepEqual([...files.keys()], ["src/a.ts", "new.ts", "added.txt"]);
  assert.deepEqual(files.get("added.txt"), { path: "added.txt", additions: 3, deletions: 0 });
});

test("parseStatusPaths：跳过改名记录的原路径", () => {
  assert.deepEqual(parseStatusPaths(" M src/a.ts\0R  new.ts\0old.ts\0?? docs/x.md\0"), ["src/a.ts", "new.ts", "docs/x.md"]);
});
