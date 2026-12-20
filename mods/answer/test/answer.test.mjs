import assert from "node:assert/strict";
import test from "node:test";
import {
  buildAnswerText,
  lastAssistantText,
  parseExtractionResult,
  register,
} from "../mod.mjs";

// ---------------------------------------------------------------------------
// 假 Harness：收集 command.invoke handler，用可编程的假 $ 返回结果
// ---------------------------------------------------------------------------

function makeScope(overrides = {}) {
  return {
    kind: "thread",
    projectId: "prj_1",
    conversationId: "conv_1",
    issueId: "d-thread-1",
    ...overrides,
  };
}

function assistantEntry(text, id = 10) {
  return { id, kind: "message", role: "assistant", text };
}

function makeHarness(overrides = {}) {
  let handler;
  const calls = { entries: [], complete: [], asks: [], sends: [], toasts: [] };
  const on = (event, fn) => {
    assert.equal(event, "command.invoke");
    handler = fn;
  };
  const $ = {
    session: {
      entries: async (scope, opts) => {
        calls.entries.push({ scope, opts });
        return overrides.entries ?? [];
      },
    },
    model: {
      complete: async (req) => {
        calls.complete.push(req);
        if (overrides.completion instanceof Error) throw overrides.completion;
        return overrides.completion ?? { text: '{"questions":[]}', stopReason: "stop" };
      },
    },
    ask: async (req) => {
      calls.asks.push(req);
      return overrides.answers ? overrides.answers.shift() : "PostgreSQL";
    },
    threads: {
      send: async (scope, req) => {
        calls.sends.push({ scope, req });
        return { issueId: req.issueId, turnId: "turn-1", mode: req.mode ?? "queue" };
      },
    },
    ui: {
      toast: (spec) => calls.toasts.push(spec),
    },
  };
  register(on, $);
  return { handler, calls };
}

const invoke = (handler, scope) =>
  handler({ scope, modId: "postdare/answer", commandId: "answer", argumentText: "" }, () => {
    throw new Error("不该走 next");
  });

// ---------------------------------------------------------------------------
// 纯函数
// ---------------------------------------------------------------------------

test("lastAssistantText 取最近一条非空 assistant 文本", () => {
  assert.equal(lastAssistantText([]), null);
  assert.equal(lastAssistantText([{ role: "user", text: "你好" }]), null);
  assert.equal(
    lastAssistantText([{ role: "user", text: "你好" }, { role: "assistant", text: "   " }]),
    null,
  );
  assert.equal(
    lastAssistantText([
      { role: "user", text: "你好" },
      assistantEntry("第一个回复"),
      { role: "toolResult", text: "结果" },
      assistantEntry("最新回复", 20),
    ]),
    "最新回复",
  );
  assert.equal(lastAssistantText(null), null);
});

test("parseExtractionResult 解析 JSON、代码块、宽松修复与非法输入", () => {
  assert.deepEqual(parseExtractionResult('{"questions":[]}'), []);
  assert.deepEqual(
    parseExtractionResult('```json\n{"questions":[{"question":"你偏好哪种数据库？"}]}\n```'),
    [{ question: "你偏好哪种数据库？" }],
  );
  assert.deepEqual(
    parseExtractionResult('模型说：{"questions":[{"question":"A","context":"只能 MySQL 或 PG"}]}，如上。'),
    [{ question: "A", context: "只能 MySQL 或 PG" }],
  );
  // 宽松修复：尾逗号 + 未加引号的键
  assert.deepEqual(
    parseExtractionResult('{"questions":[{question:"A",},]}'),
    [{ question: "A" }],
  );
  // 结构非法 / 无法解析
  assert.equal(parseExtractionResult('{"foo":1}'), null);
  assert.equal(parseExtractionResult("完全不是 JSON"), null);
  assert.equal(parseExtractionResult(undefined), null);
  assert.equal(parseExtractionResult(""), null);
});

test("buildAnswerText 带编号、context 与空答案占位", () => {
  const questions = [{ question: "A?" }, { question: "B?", context: "限 MySQL/PG" }];
  const text = buildAnswerText(questions, ["是", "PG"]);
  assert.match(text, /Q1: A\?/);
  assert.match(text, /A1: 是/);
  assert.match(text, /Q2: B\?/);
  assert.match(text, /> 限 MySQL\/PG/);
  assert.match(text, /A2: PG/);
  assert.match(buildAnswerText(questions, ["", ""]), /\(未作答\)/);
});

// ---------------------------------------------------------------------------
// command.invoke 场景
// ---------------------------------------------------------------------------

test("正常流程：抽取→逐条作答→发回当前会话（queue）", async () => {
  const scope = makeScope();
  const { handler, calls } = makeHarness({
    entries: [
      { role: "user", text: "帮我选一下数据库" },
      assistantEntry("你偏好哪种数据库？我们只能配 MySQL 或 PostgreSQL。", 8),
      { role: "toolResult", text: "..." },
    ],
    completion: {
      text: '{"questions":[{"question":"你偏好哪种数据库？","context":"只能配 MySQL 或 PostgreSQL"}]}',
      stopReason: "stop",
    },
    answers: ["PostgreSQL"],
  });

  const outcome = await invoke(handler, scope);
  assert.deepEqual(outcome, { handled: true });

  assert.equal(calls.entries.length, 1);
  assert.equal(calls.entries[0].scope, scope);
  assert.equal(calls.entries[0].opts.limit, 80);

  assert.equal(calls.complete.length, 1);
  const req = calls.complete[0];
  assert.equal(req.scope, scope);
  assert.match(req.system, /question extractor/);
  assert.deepEqual(req.messages, [{ role: "user", content: "你偏好哪种数据库？我们只能配 MySQL 或 PostgreSQL。" }]);
  assert.equal(req.tier, "fast");

  assert.equal(calls.asks.length, 1);
  assert.match(calls.asks[0].question, /你偏好哪种数据库？/);
  assert.match(calls.asks[0].question, /> 只能配 MySQL 或 PostgreSQL/);

  assert.equal(calls.sends.length, 1);
  assert.equal(calls.sends[0].req.issueId, "d-thread-1");
  assert.equal(calls.sends[0].req.mode, "queue");
  assert.match(calls.sends[0].req.text, /你偏好哪种数据库？/);
  assert.match(calls.sends[0].req.text, /PostgreSQL/);

  assert.equal(calls.toasts.at(-1).level, "info");
  assert.match(calls.toasts.at(-1).text, /答案已发回会话/);
});

test("无问题：提示「没有问题」，不发送", async () => {
  const { handler, calls } = makeHarness({
    entries: [assistantEntry("已完成，无待答问题。")],
    completion: { text: '{"questions":[]}', stopReason: "stop" },
  });
  const outcome = await invoke(handler, makeScope());
  assert.deepEqual(outcome, { handled: true });
  assert.equal(calls.asks.length, 0);
  assert.equal(calls.sends.length, 0);
  assert.match(calls.toasts.at(-1).text, /没有问题/);
});

test("用户取消：中止并提示，不发送", async () => {
  const { handler, calls } = makeHarness({
    entries: [assistantEntry("你偏好哪种数据库？")],
    completion: { text: '{"questions":[{"question":"你偏好哪种数据库？"}]}', stopReason: "stop" },
    answers: [null],
  });
  const outcome = await invoke(handler, makeScope());
  assert.deepEqual(outcome, { handled: true });
  assert.equal(calls.sends.length, 0);
  assert.match(calls.toasts.at(-1).text, /取消作答/);
});

test("编排器 scope：优雅提示，不抛错、不读会话", async () => {
  const scope = makeScope({ kind: "orchestrator", issueId: null });
  const { handler, calls } = makeHarness();
  const outcome = await invoke(handler, scope);
  assert.deepEqual(outcome, { handled: true });
  assert.equal(calls.entries.length, 0);
  assert.equal(calls.sends.length, 0);
  assert.equal(calls.toasts.at(-1).level, "warn");
  assert.match(calls.toasts.at(-1).text, /仅支持线程会话/);
});

test("无 issueId 的线程 scope：同样优雅提示", async () => {
  const scope = makeScope({ issueId: null });
  const { handler, calls } = makeHarness();
  const outcome = await invoke(handler, scope);
  assert.deepEqual(outcome, { handled: true });
  assert.equal(calls.entries.length, 0);
  assert.match(calls.toasts.at(-1).text, /仅支持线程会话/);
});

test("模型返回非法 JSON：提示格式无效，不发送", async () => {
  const { handler, calls } = makeHarness({
    entries: [assistantEntry("你偏好哪种数据库？")],
    completion: { text: "这不是 JSON，也没有问题可抽", stopReason: "stop" },
  });
  const outcome = await invoke(handler, makeScope());
  assert.deepEqual(outcome, { handled: true });
  assert.equal(calls.sends.length, 0);
  assert.match(calls.toasts.at(-1).text, /格式无效/);
});

test("没有可分析的 assistant 回复：提示并返回", async () => {
  const { handler, calls } = makeHarness({ entries: [{ role: "user", text: "只有用户消息" }] });
  const outcome = await invoke(handler, makeScope());
  assert.deepEqual(outcome, { handled: true });
  assert.equal(calls.complete.length, 0);
  assert.equal(calls.sends.length, 0);
  assert.match(calls.toasts.at(-1).text, /没有找到/);
});

test("model.complete 抛错：提示失败，不发送", async () => {
  const { handler, calls } = makeHarness({
    entries: [assistantEntry("你偏好哪种数据库？")],
    completion: new Error("provider 不可用"),
  });
  const outcome = await invoke(handler, makeScope());
  assert.deepEqual(outcome, { handled: true });
  assert.equal(calls.sends.length, 0);
  assert.equal(calls.toasts.at(-1).level, "error");
  assert.match(calls.toasts.at(-1).text, /抽取失败/);
});

test("非本 Mod / 非本命令交给 next", async () => {
  let handler;
  let nexted = false;
  const on = (event, fn) => {
    handler = fn;
  };
  register(on, {
    session: { entries: async () => [] },
    model: { complete: async () => ({ text: "{}", stopReason: "stop" }) },
    ask: async () => "x",
    threads: { send: async () => ({}) },
    ui: { toast: () => {} },
  });
  await handler({ scope: makeScope(), modId: "postdare/other", commandId: "answer", argumentText: "" }, () => {
    nexted = true;
  });
  assert.equal(nexted, true);
  await handler({ scope: makeScope(), modId: "postdare/answer", commandId: "open", argumentText: "" }, () => {
    nexted = true;
  });
  assert.equal(nexted, true);
});

test("抽取被中止（aborted）：提示并返回", async () => {
  const { handler, calls } = makeHarness({
    entries: [assistantEntry("你偏好哪种数据库？")],
    completion: { text: "", stopReason: "aborted" },
  });
  const outcome = await invoke(handler, makeScope());
  assert.deepEqual(outcome, { handled: true });
  assert.equal(calls.sends.length, 0);
  assert.match(calls.toasts.at(-1).text, /中止/);
});
