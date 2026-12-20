import assert from "node:assert/strict";
import test from "node:test";
import createMod from "../ui.js";
import { computeTurnDelta, buildReviewPrompt } from "../mod.mjs";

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
    const i = idx;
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
  const { render } = makeModAndRenderer({ files: 2, additions: 12, deletions: 5 });
  const bar = render(threadProps);
  assert.ok(bar, "应有条");
  assert.ok(textOf(bar).includes("2 files changed"));
  assert.ok(textOf(bar).includes("+12"));
  assert.ok(textOf(bar).includes("−5"));
  assert.ok(textOf(bar).includes("Review"));
});

test("Footer：单个文件用单数文案", () => {
  const { render } = makeModAndRenderer({ files: 1, additions: 1, deletions: 0 });
  assert.ok(textOf(render(threadProps)).includes("1 file changed"));
});

test("Footer：running/queued/waiting/cancelled 不渲染", () => {
  const { render } = makeModAndRenderer({ files: 1, additions: 1, deletions: 0 });
  for (const status of ["running", "queued", "waiting", "cancelled"]) {
    assert.equal(render({ ...threadProps, status }), null, `status=${status} 应不渲染`);
  }
});

test("Footer：无增量（storage 无记录）不渲染", () => {
  const { render } = makeModAndRenderer(null);
  assert.equal(render(threadProps), null);
});

test("Footer：点击左侧调用 host.openResource 打开 uncommitted 变更面板", () => {
  const calls = [];
  const { render } = makeModAndRenderer({ files: 1, additions: 2, deletions: 2 });
  const bar = render({ ...threadProps, host: { openResource: (k, o) => calls.push([k, o]) } });
  const left = buttons(bar).find((b) => textOf(b).includes("changed"));
  assert.ok(left, "应有左侧按钮");
  left.props.onClick();
  assert.deepEqual(calls, [["changes", { mode: "uncommitted" }]]);
});

test("Footer：线程作用域点击 Review 调用 invokeCommand('review') 携带 issueId", async () => {
  const calls = [];
  const { render } = makeModAndRenderer({ files: 1, additions: 2, deletions: 2 }, {
    invokeCommand: (...a) => { calls.push(a); return Promise.resolve(); },
  });
  const bar = render(threadProps);
  const review = buttons(bar).find((b) => textOf(b).includes("Review"));
  assert.ok(review, "线程作用域应有 Review");
  await review.props.onClick();
  assert.deepEqual(calls, [["review", "", { issueId: "t1" }]]);
});

test("Footer：orchestrator 作用域不渲染 Review（fork 仅线程作用域可用）", () => {
  const { render } = makeModAndRenderer({ files: 1, additions: 2, deletions: 2 });
  const bar = render({ ...threadProps, conversationId: "orchestrator:prj_x" });
  assert.ok(bar, "变更摘要仍显示");
  assert.ok(!buttons(bar).some((b) => textOf(b).includes("Review")), "orchestrator 作用域不应有 Review");
});

test("Footer：只使用宿主 token，无硬编码颜色", () => {
  const { render } = makeModAndRenderer({ files: 1, additions: 2, deletions: 2 });
  const flat = JSON.stringify(render(threadProps));
  assert.match(flat, /var\(--surface-1\)/);
  assert.match(flat, /var\(--success\)/);
  assert.match(flat, /var\(--bad\)/);
  assert.match(flat, /var\(--text-primary\)/);
});

// ---- Bridge：评审提示词 ----
test("buildReviewPrompt：包含变更统计与分支/工作区", () => {
  const prompt = buildReviewPrompt({
    vcs: "git", dirtyFiles: 3, additions: 42, deletions: 7, branch: "main", worktree: "/repo",
  }, { kind: "thread" });
  assert.match(prompt, /3 个文件/);
  assert.match(prompt, /\+42/);
  assert.match(prompt, /−7/);
  assert.match(prompt, /main/);
  assert.match(prompt, /\/repo/);
  assert.match(prompt, /评审/);
});

test("buildReviewPrompt：无 git 摘要时仍有评审指令", () => {
  const prompt = buildReviewPrompt(null, { kind: "thread" });
  assert.match(prompt, /请评审当前工作区的未提交变更/);
  assert.match(prompt, /结构化评审意见/);
  const prompt2 = buildReviewPrompt({ vcs: null }, { kind: "thread" });
  assert.match(prompt2, /请评审当前工作区的未提交变更/);
});
