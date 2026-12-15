import { test } from "node:test";
import assert from "node:assert/strict";
import { register as advisor } from "../mods/advisor/mod.mjs";
import { register as verify } from "../mods/verify-before-stop/mod.mjs";
import { register as quality } from "../../harness/plugins/mods/bundled/quality-gate/mod.mjs";

function fixture(...mods) {
  const hooks = {};
  const annotations = [];
  const reviews = [];
  let state = { enabled: true };
  const host = {
    ui: { annotate: (_, item) => annotations.push(item), status() {}, panel() {}, toast() {} },
    storage: { get: () => ({ found: true, value: state }), set: (_, _key, value) => { state = value; } },
    session: { entries: async () => [] },
    model: { complete: async request => { reviews.push(request); return { text: "OK", stopReason: "stop" }; } },
    clock: { now: () => 1000 },
  };
  for (const mod of mods) mod((name, ...args) => (hooks[name] ??= []).push(args.at(-1)), host);
  async function fire(name, fields = {}) {
    const event = { scope: { conversationId: "c" }, turnId: "t", diagnostics: [], ...fields };
    const chain = hooks[name] ?? [];
    const dispatch = (i, e) => i === chain.length
      ? (name === "turn.beforeStop" ? { action: "stop" } : e)
      : chain[i](e, (next = e) => dispatch(i + 1, next));
    return dispatch(0, event);
  }
  return { fire, reviews, annotations };
}

test("重复和连续失败只提醒一次，忽略嵌套及记账调用，按回合重置", async () => {
  const { fire, annotations, reviews } = fixture(advisor);
  const read = (i, fields) => fire("tool.result", {
    tool: "read", callId: String(i), isError: true,
    arguments: i % 2 ? { a: 1, b: 2 } : { b: 2, a: 1 }, ...fields,
  });
  for (let i = 1; i <= 8; i++) {
    assert.equal((await read(i, { nested: true })).diagnostics.length, 0);
    assert.equal((await read(i, { tool: "todo_write" })).diagnostics.length, 0);
    assert.equal((await read(i)).diagnostics.length, [3, 5, 8].includes(i) ? 1 : 0);
  }
  assert.equal(annotations.length, 3);
  assert.equal(reviews.length, 0);
  await fire("turn.settled");
  for (let i = 1; i <= 3; i++) {
    const result = await read(i, { arguments: { path: "x".repeat(220) + i }, isError: false });
    assert.equal(result.diagnostics.length, 0);
  }
});

test("改后必验和内置核验只要求一次续跑，顾问复核通过验证后的答案", async () => {
  const { fire, reviews } = fixture(advisor, verify, quality);
  await fire("turn.start");
  const stop = continuationCount => fire("turn.beforeStop", { answerText: "交付结果".repeat(20), continuationCount });
  const check = isError => fire("tool.result", { tool: "bash", arguments: { command: "npm test" }, isError });
  await fire("tool.result", { tool: "edit", arguments: { path: "demo.ts" } });
  assert.match((await stop(0)).continueWith, /demo.ts/);
  await check(true);
  assert.match((await stop(0)).continueWith, /验证命令失败/);
  assert.equal(reviews.length, 0);
  await check(false);
  assert.equal((await stop(1)).action, "stop");
  assert.equal(reviews.length, 1);
});

test("按宿主 ref 顺序加载时，未验证编辑只触发一次续跑，最终答案仍可复核", async () => {
  const { fire, reviews } = fixture(quality, advisor, verify);
  await fire("turn.start");
  await fire("tool.result", { tool: "edit", arguments: { path: "main.ts" } });
  const answerText = "准备交付".repeat(20);
  const pending = await fire("turn.beforeStop", { answerText, continuationCount: 0 });
  assert.equal(pending.action, "continue");
  assert.match(pending.continueWith, /main.ts/);
  assert.equal(reviews.length, 0);
  await fire("tool.result", { tool: "bash", arguments: { command: "npm test" }, isError: false });
  assert.equal((await fire("turn.beforeStop", { answerText, continuationCount: 1 })).action, "stop");
  assert.equal(reviews.length, 1);
});
