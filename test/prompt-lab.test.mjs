import test from "node:test";
import assert from "node:assert/strict";
import { register } from "../mods/prompt-control/mod.mjs";

const scope = { kind: "thread", projectId: "project", issueId: "t1", conversationId: "thread:t1" };
const model = { providerId: "stub", modelId: "model" };
function fixture() {
  const handlers = {},
    timers = new Set(),
    calls = [];
  let time = 0;
  const dispose = register((event, handler) => (handlers[event] = handler), {
    prompt: { core() {}, section() {}, variant() {}, empty() {} },
    storage: { get: () => ({ found: false }) },
    model: {
      complete: async (request) => {
        calls.push(request);
        return { text: "test", stopReason: "stop" };
      },
    },
    clock: {
      now: () => time,
      after: (_, fn) => {
        timers.add(fn);
        return () => timers.delete(fn);
      },
    },
  });
  const command = (commandId, input = {}, context = scope) =>
    handlers["command.invoke"](
      { scope: context, modId: "postdare/prompt-control", commandId, argumentText: JSON.stringify(input) },
      () => assert.fail(),
    );
  const emit = (name, event = {}) => handlers[name]({ scope, ...event }, () => ({ payload: event.payload }));
  return { calls, emit, command, advance: (ms) => (time += ms), dispose, timers };
}

test("采集按项目和会话隔离，仅保存选中回合的首个系统提示与统计", async () => {
  const { emit, command, advance, dispose, timers } = fixture();
  const payload = {
    messages: [
      { role: "system", content: "原文" },
      { role: "user", content: "USER_PRIVATE" },
    ],
    tools: [{ name: "read", description: "TOOL_PRIVATE" }],
  };
  await emit("turn.start");
  await emit("model.request", { payload });
  assert.equal((await command("sample")).output.state, "idle");
  await command("arm");
  await emit("turn.start", { turnId: "t" });
  assert.equal((await emit("model.request", { payload, model: "m" })).payload, payload);
  await emit("model.response", { usage: { output: 3, input: 7, totalTokens: 10 }, toolCallCount: 2 });
  await emit("model.request", { payload: { instructions: "第二次", input: [] }, model: "m" });
  await emit("model.response", { usage: { totalTokens: 5 }, toolCallCount: 0 });
  advance(45);
  await emit("turn.settled");
  await emit("turn.start");
  await emit("model.request", { payload: { system: "下一轮" } });
  const { output } = await command("sample");
  assert.deepEqual(
    [
      output.system,
      output.bytes,
      output.requests,
      output.calls,
      output.totalTokens,
      output.elapsed,
      output.changed,
    ],
    ["原文", 6, 2, 2, 15, 45, true],
  );
  assert.doesNotMatch(JSON.stringify(output), /PRIVATE|下一轮/);
  for (const ctx of [
    { ...scope, issueId: "t2" },
    { ...scope, projectId: "other" },
  ])
    assert.equal((await command("sample", {}, ctx)).output.state, "idle");
  advance(600000);
  assert.equal((await command("sample")).output.state, "idle");
  await command("arm");
  await command("clear");
  dispose();
});
test("独立请求只带显式正文和题目，拒绝超限、空题及重叠请求", async () => {
  const { calls, command } = fixture();
  const input = { task: "test", system: "A", model };
  assert.ok((await command("trial", { ...input, system: "界".repeat(22000) })).error);
  assert.ok((await command("trial", { ...input, task: " " })).error);
  const first = command("trial", input);
  assert.ok((await command("trial", input)).error);
  assert.equal((await first).output.text, "test");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { scope, model, prompt: "test", system: "A", maxTokens: 1536, timeoutMs: 60000 });
});
