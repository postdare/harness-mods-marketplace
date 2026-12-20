import assert from "node:assert/strict";
import test from "node:test";
import createMod, { barViewModel, formatDelta } from "../ui.js";
import { buildReviewPrompt } from "../mod.mjs";

// ---- 轻量 React 模拟：createElement 生成可遍历的树；函数组件按需手动调用。 ----
function createElement(type, props, ...children) {
  return { type, props: props || {}, children: children.flat(Infinity).filter((c) => c != null && c !== false) };
}
function useState(initial) {
  let value = initial;
  const setter = (next) => { value = typeof next === "function" ? next(value) : next; };
  return [value, setter];
}
const React = { createElement, useState };

function findButton(node, className) {
  if (!node || typeof node !== "object") return null;
  if (node.type === "button" && String(node.props?.className || "").includes(className)) return node;
  for (const child of node.children || []) {
    const found = findButton(child, className);
    if (found) return found;
  }
  return null;
}

function textOf(node) {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  return (node.children || []).map(textOf).join("");
}

function makeFixture({ data, error = null, enableInvokeCommand = true } = {}) {
  let used = false;
  const state = {
    use(topic, scope, opts) {
      used = true;
      assert.equal(topic, "workspace.git");
      assert.ok(scope, "state.use 必须收到 scope");
      assert.deepEqual(opts, { trackBusy: true });
      return { data, error, busy: false };
    },
    refresh() {},
  };
  const calls = { openResource: [], invokeCommand: [] };
  const host = {
    openResource(kind, opts) { calls.openResource.push([kind, opts]); },
  };
  const invokeCommand = enableInvokeCommand
    ? (...a) => { calls.invokeCommand.push(a); return Promise.resolve(); }
    : undefined;
  const view = createMod({ React, state, invokeCommand }).statusViews["changes-bar"];
  const render = (props) => {
    const el = view(props);
    if (!el) return null;
    return typeof el.type === "function" ? el.type(el.props) : el;
  };
  return { render, calls, state: { get used() { return used; } } };
}

const props = {
  visible: true,
  projectId: "prj",
  scope: { kind: "thread", id: "t1" },
  host: null,
};

// ---- 纯函数：barViewModel / formatDelta ----
test("barViewModel：有未提交改动时给出显示模型", () => {
  const view = barViewModel({ vcs: "git", dirtyFiles: 3, additions: 12, deletions: 5 });
  assert.equal(view.files, 3);
  assert.equal(view.label, "3 files changed");
  assert.equal(view.additions, 12);
  assert.equal(view.deletions, 5);
});

test("barViewModel：单个文件用单数文案", () => {
  assert.equal(barViewModel({ vcs: "git", dirtyFiles: 1, additions: 2, deletions: 2 }).label, "1 file changed");
});

test("barViewModel：无改动 / 非 git / 无数据 都返回 null（不占位）", () => {
  assert.equal(barViewModel({ vcs: "git", dirtyFiles: 0, additions: 0, deletions: 0 }), null);
  assert.equal(barViewModel({ vcs: null, dirtyFiles: 0 }), null);
  assert.equal(barViewModel(null), null);
  assert.equal(barViewModel(undefined), null);
});

test("formatDelta：加号与数学减号，千分位", () => {
  assert.equal(formatDelta(2), "+2");
  assert.equal(formatDelta(1234), "+1,234");
  assert.equal(formatDelta(-5), "−5");
  assert.equal(formatDelta(0), "+0");
  assert.equal(formatDelta(NaN), "+0");
});

// ---- UI 渲染 ----
test("渲染：有改动时显示文件数与增删行数", () => {
  const { render, state } = makeFixture({ data: { vcs: "git", dirtyFiles: 1, additions: 2, deletions: 2 } });
  const tree = render({ ...props, host: { openResource() {} } });
  assert.ok(tree, "有改动时应渲染");
  assert.equal(state.used, true);
  const bar = tree.children.find((c) => c.props?.className === "cb-bar");
  assert.ok(bar);
  assert.ok(textOf(tree).includes("1 file changed"));
  assert.ok(textOf(tree).includes("+2"));
  assert.ok(textOf(tree).includes("−2"));
  assert.ok(textOf(tree).includes("Review"));
});

test("渲染：无改动 / 非 git / 无数据 / 出错 都返回 null", () => {
  for (const data of [
    { vcs: "git", dirtyFiles: 0, additions: 0, deletions: 0 },
    { vcs: null },
    null,
  ]) {
    const { render } = makeFixture({ data });
    assert.equal(render({ ...props, host: { openResource() {} } }), null);
  }
  const { render } = makeFixture({ data: null, error: "读取失败" });
  assert.equal(render({ ...props, host: { openResource() {} } }), null);
});

test("渲染：非 project/thread 作用域或不可见时返回 null", () => {
  const { render } = makeFixture({ data: { vcs: "git", dirtyFiles: 1 } });
  assert.equal(render({ ...props, visible: false, host: { openResource() {} } }), null);
  assert.equal(render({ ...props, scope: { kind: "orchestrator", id: "global" }, host: { openResource() {} } }), null);
  assert.equal(render({ ...props, scope: null, host: { openResource() {} } }), null);
});

test("点击左侧：调用 host.openResource 打开 uncommitted 变更面板", () => {
  const { render, calls } = makeFixture({ data: { vcs: "git", dirtyFiles: 1, additions: 2, deletions: 2 } });
  const tree = render({ ...props, host: { openResource(kind, opts) { calls.openResource.push([kind, opts]); } } });
  const left = findButton(tree, "cb-left");
  assert.ok(left, "应有左侧按钮");
  left.props.onClick();
  assert.deepEqual(calls.openResource, [["changes", { mode: "uncommitted" }]]);
});

test("点击 Review：调用 invokeCommand('review') 并携带当前线程 scope", async () => {
  const { render, calls } = makeFixture({ data: { vcs: "git", dirtyFiles: 1, additions: 2, deletions: 2 } });
  const tree = render({ ...props, host: { openResource() {} } });
  const review = findButton(tree, "cb-review");
  assert.ok(review, "应有 Review 按钮");
  assert.equal(review.props.disabled, false);
  await review.props.onClick();
  assert.deepEqual(calls.invokeCommand, [["review", "", { issueId: "t1" }]]);
});

test("项目作用域下 Review 禁用（fork 仅在线程作用域可用）", () => {
  const { render } = makeFixture({ data: { vcs: "git", dirtyFiles: 1 } });
  const tree = render({ ...props, scope: { kind: "project", id: "p1" }, host: { openResource() {} } });
  const review = findButton(tree, "cb-review");
  assert.ok(review);
  assert.equal(review.props.disabled, true);
});

test("没有 invokeCommand 时 Review 按钮禁用", () => {
  const { render } = makeFixture({ data: { vcs: "git", dirtyFiles: 1 }, enableInvokeCommand: false });
  const tree = render({ ...props, host: { openResource() {} } });
  const review = findButton(tree, "cb-review");
  assert.ok(review);
  assert.equal(review.props.disabled, true);
});

test("主题与空数据边界：只使用宿主 token，无硬编码颜色", () => {
  const { render } = makeFixture({ data: { vcs: "git", dirtyFiles: 1, additions: 0, deletions: 0 } });
  const tree = render({ ...props, host: { openResource() {} } });
  const style = tree.children.find((c) => c.type === "style");
  assert.ok(style, "应注入样式");
  const css = style.children[0];
  assert.match(css, /var\(--surface-1\)/);
  assert.match(css, /var\(--status-ok\)/);
  assert.match(css, /var\(--status-bad\)/);
  assert.match(css, /var\(--text-primary\)/);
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
