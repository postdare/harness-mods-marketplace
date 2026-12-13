import createMod from "../mods/open-artifacts-bridge/ui.js";
import assert from "node:assert/strict";
import test from "node:test";
import { register } from "../mods/open-artifacts-bridge/mod.mjs";

const scope = { projectId: "atlas", issueId: "t1", conversationId: "thread:t1", kind: "thread" };
const key = "open-artifacts://artifact/art_atlas";
const item = { url: key, title: "Atlas", type: "page", view_url: "http://127.0.0.1:8333/a/art_atlas" };
function fixture() {
  const hooks = {},
    data = new Map(),
    bindings = [],
    received = [];
  let user = "请创建作品";
  const host = {
    prompt: { section: (_, fn) => (hooks.section = fn) },
    session: { entries: async () => [{ role: "user", text: user }] },
    storage: { get: (_, k) => ({ value: data.get(k) }), set: (_, k, v) => data.set(k, structuredClone(v)) },
    clock: {
      every: (_, fn) => {
        hooks.poll = fn;
        return () => {};
      },
      now: () => 1,
    },
    host: {
      introspect: async () => ({
        threads: [
          { ...scope, state: "idle" },
          { issueId: "t2", projectId: "other" },
          { issueId: "t3", projectId: "atlas", state: "closed" },
        ],
      }),
    },
    ui: { toast: () => {}, signal: (s, topic, value) => hooks[topic]?.({ issueId: s.issueId, value }) },
    process: {
      exec: async (_, cmd, args) => ({
        exitCode: 0,
        stdout: JSON.stringify(
          args[0] === "-e"
            ? { cli: "/test", port: 8001 }
            : args[1] === "wait"
              ? { messages: [] }
              : { artifacts: [item] },
        ),
      }),
    },
    http: {
      fetch: async (url, options) => {
        assert.equal(new URL(url).port, "8001");
        if (options.method === "PUT") {
          const b = JSON.parse(options.body);
          bindings.push({ ...b, target: { issueId: b.target.threadId, kind: "thread" }, updatedAt: "2026-01-01" });
        }
        if (options.method === "POST") {
          const message = JSON.parse(options.body);
          if (message.bindingKey !== key) return { ok: false, status: 404 };
          received.push(message);
        }
        return { ok: true, text: JSON.stringify({ bindings }) };
      },
    },
  };
  register((name, fn) => (hooks[name] = fn), host);
  const emit = (result, s = scope) =>
    hooks["tool.result"]({ scope: s, callId: "publish-1" }, () => ({ outputText: JSON.stringify(result) }));
  return { hooks, data, bindings, received, emit, ask: (text) => (user = text) };
}

test("作品仅绑定一次，忽略列表输出，不展示已关闭线程和其他项目", async () => {
  const { hooks, bindings, emit } = fixture();
  await hooks["turn.start"]({ scope, turnId: "turn1" }, () => {});
  await emit({ artifacts: [item] });
  assert.equal(bindings.length, 0);
  await Promise.all([emit(item), emit(item, { ...scope, issueId: "t2" })]);
  await emit(item, { ...scope, issueId: "t2" });
  assert.equal(bindings.length, 1);
  assert.equal(bindings[0].target.issueId, "t1");
  assert.equal(bindings[0].metadata.turnId, "turn1");
  for (const issueId of ["t2", "t3"]) bindings.push({ ...bindings[0], target: { kind: "thread", issueId } });
  const { output } = await hooks["command.invoke"]({
    scope,
    modId: "postdare/open-artifacts-bridge",
    commandId: "library",
  });
  assert.deepEqual(
    output.items.map((i) => i.issueId),
    ["t1"],
  );
});

test("未绑定和不明确的批注留存待处理，不阻塞后续请求或转给最近线程", async () => {
  const { hooks, data, received } = fixture();
  data.set("lastScope", scope);
  data.set("lastThreadId", "other");
  const blocked = [
    "无地址",
    "open-artifacts://artifact/art_unknown",
    key + " open-artifacts://artifact/art_other",
  ];
  data.set("pending", [...blocked, key + " Request: ask_42"]);
  await hooks.poll();
  await hooks.poll();
  assert.deepEqual(data.get("pending"), blocked);
  assert.equal(received.length, 1);
  assert.equal(received[0].bindingKey, key);
  assert.equal(received[0].eventId, "ask_42");
  assert.equal(received[0].target, undefined);
});

test("缺少回合 ID 仍可交付，并且仅按项目、线程和工具调用关联卡片", async () => {
  const { hooks, emit, data } = fixture();
  const get = (commandId, args, ctx = scope) =>
    hooks["command.invoke"]({
      scope: ctx,
      modId: "postdare/open-artifacts-bridge",
      commandId,
      argumentText: JSON.stringify(args),
    });
  const opened = [],
    commands = [];
  const mod = createMod({
    React: { createElement: () => null },
    events: {
      subscribe: (topic, fn) => {
        hooks[topic] = fn;
        return () => delete hooks[topic];
      },
    },
    modUi: {
      onSignal: (topic, fn) => {
        hooks[topic] = fn;
        return () => delete hooks[topic];
      },
    },
    openTab: (id, issue) => {
      opened.push([id, issue]);
      return true;
    },
    storage: { set: (key, value) => data.set(key, value) },
    invokeCommand: async (id) => {
      commands.push(id);
      return get(id);
    },
  });
  const finish = (issue, toolCallId, turnId) =>
    hooks["tool.finished"]({ scope: { kind: "thread", id: issue }, toolCallId, turnId, toolName: "bash" });
  for (let i = 0; i < 50; i++) await finish("t1", "tool-" + i, "ordinary");
  assert.deepEqual(commands, []);
  await emit(item);
  assert.deepEqual(opened, [["artifacts", "t1"]]);
  await finish("t2", "publish-1", "wrong");
  await finish("t1", "other", "wrong");
  assert.deepEqual(commands, []);
  assert.equal((await get("cards")).output.items[0].turnId, null);
  await finish("t1", "publish-1", "turn-42");
  assert.deepEqual(commands, ["cards"]);
  assert.equal((await get("cards")).output.items[0].turnId, "turn-42");
  mod.dispose();
  assert.equal(hooks.published, undefined);
});

test("仅重定向本线程真实作品的展示请求，保留明确的浏览器操作", async () => {
  const { hooks, emit, ask } = fixture();
  const call = (url, kind = "open", ctx = scope) =>
    hooks["tool.call"](
      { scope: ctx, tool: "browser", arguments: { command: { kind, url } }, callId: "open-1" },
      () => ({ action: "allow" }),
    );
  assert.match(hooks.section({ scope }), /原生「作品」/);
  assert.equal((await call(item.view_url)).action, "allow");
  await emit(item);
  assert.equal((await call("https://example.com")).action, "allow");
  assert.equal((await call(item.view_url.replace("8333", "8888"))).action, "allow");
  assert.equal((await call(item.view_url, "open", { ...scope, issueId: "t2" })).action, "allow");
  assert.equal((await call(item.view_url)).action, "result");
  assert.equal((await call(null, "wait_for")).action, "result");
  assert.equal((await call(null, "wait_for")).action, "allow");
  ask("请直接展示作品，不要用浏览器");
  assert.equal((await call(item.view_url)).action, "result");
  ask("请用浏览器验收这个文档");
  assert.equal((await call(item.view_url)).action, "allow");
  ask("请生成作品");
  await hooks["turn.settled"]({ scope }, () => {});
  assert.equal((await call(item.view_url)).action, "allow");
  assert.equal((await call("https://example.com")).action, "allow");
  assert.equal((await call(null, "read")).action, "allow");
});
