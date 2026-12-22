import createMod from "../mods/open-artifacts-bridge/ui.js";
import assert from "node:assert/strict";
import test from "node:test";
import { register } from "../mods/open-artifacts-bridge/mod.mjs";

const scope = { projectId: "atlas", issueId: "t1", conversationId: "thread:t1", kind: "thread" };
const key = "open-artifacts://artifact/art_atlas";
const item = { url: key, title: "Atlas", type: "page", view_url: "http://127.0.0.1:8333/a/art_atlas" };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function fixture() {
  const hooks = {},
    data = new Map(),
    bindings = [],
    received = [],
    toasts = [];
  const daemon = { attach: [], status: [], wait: [], detach: [] };
  const cliCalls = [];
  // Messages session.wait / session.attach returns, or the override used to fail a poll.
  const control = {
    waitError: false,
    attachError: false,
    waitMessages: null,
    attachInbox: null,
    cliWaitMessages: [],
    threads: null,
    owner: "harness:t1",
    // Each session's session.wait is a gate resolved by the test, so the mod's
    // per-session loop is paced instead of spinning (the real daemon waits up to
    // WAIT_TIMEOUT_MS; the fixture resolves on demand).
    waitPenders: [],
    releaseWait: (session, messages) => {
      const idx = control.waitPenders.findIndex((p) => p.session === session);
      if (idx === -1) return false;
      const [p] = control.waitPenders.splice(idx, 1);
      p.resolve({ ok: true, text: JSON.stringify({ messages: messages || [] }) });
      return true;
    },
    // Fail the in-flight session.wait for a session (daemon error / dropped
    // connection), the way a real poll error ends the session's wait loop.
    failWait: (session) => {
      const idx = control.waitPenders.findIndex((p) => p.session === session);
      if (idx === -1) return false;
      const [p] = control.waitPenders.splice(idx, 1);
      p.resolve({ ok: false, status: 404, text: JSON.stringify({ message: "Attach the session first" }) });
      return true;
    },
  };
  const host = {
    prompt: { section: (_, fn) => (hooks.section = fn) },
    storage: { get: (_, k) => ({ value: data.get(k) }), set: (_, k, v) => data.set(k, structuredClone(v)) },
    clock: {
      every: (_, fn) => {
        if (!hooks.poll) hooks.poll = fn;
        else hooks.status = fn;
        return () => {};
      },
      now: () => 1,
    },
    host: {
      introspect: async () => ({
        threads:
          control.threads || [
            { ...scope, state: "idle" },
            { issueId: "t2", projectId: "other" },
            { issueId: "t3", projectId: "atlas", state: "closed" },
          ],
      }),
    },
    ui: {
      toast: (opts) => toasts.push(opts),
      signal: (s, topic, value) => hooks[topic]?.({ issueId: s.issueId, value }),
    },
    process: {
      exec: async (_, cmd, args) => {
        cliCalls.push(args);
        if (args[0] === "-e")
          return { exitCode: 0, stdout: JSON.stringify({ cli: "/test", port: 8001, daemonPort: 4800, workspace: "/project" }) };
        if (args[1] === "wait") return { exitCode: 0, stdout: JSON.stringify({ messages: control.cliWaitMessages.splice(0) }) };
        return { exitCode: 0, stdout: JSON.stringify({ artifacts: [{ ...item, owner: control.owner }] }) };
      },
    },
    http: {
      fetch: async (url, options) => {
        const u = new URL(url);
        if (u.pathname.startsWith("/api/open-artifacts.session.")) {
          const path = u.pathname.slice("/api/open-artifacts.".length);
          const method = path.split(".")[1];
          const body = JSON.parse(options.body);
          assert.ok(options.headers.Origin, "session requests carry a same-origin Origin");
          assert.equal(options.headers["Content-Type"], "application/json");
          daemon[method]?.push(body);
          if (path === "session.wait" && control.waitError)
            return { ok: false, status: 404, text: JSON.stringify({ message: "Attach the session first" }) };
          if (path === "session.attach" && control.attachError)
            return { ok: false, status: 500, text: JSON.stringify({ message: "daemon down" }) };
          if (path === "session.wait")
            return new Promise((resolve) => control.waitPenders.push({ session: body.session, resolve }));
          if (path === "session.attach")
            return { ok: true, text: JSON.stringify({ key: "harness:" + body.session, inbox: control.attachInbox ? control.attachInbox.splice(0) : [] }) };
          return { ok: true, text: JSON.stringify({ ok: true }) };
        }
        assert.equal(u.port, "8001");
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
  return { hooks, data, bindings, received, toasts, daemon, cliCalls, control, emit };
}

test("作品仅绑定一次，忽略列表输出，不展示已关闭线程和其他项目", async () => {
  const { hooks, bindings, emit } = fixture();
  await hooks["turn.start"]({ scope, turnId: "turn1" }, () => {});
  await flush();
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

test("orchestrator scope（无 issueId）触发 command.invoke 不抛异常、无 unhandled rejection", async () => {
  const { hooks } = fixture();
  const unhandled = [];
  const listener = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", listener);
  try {
    const orchestScope = { projectId: "atlas", kind: "orchestrator", conversationId: "orchestrator" };
    // The resource panel sends commands without issueId; the mod must not throw
    // (a null session from sessionOf) or leak an unhandled rejection.
    const result = await hooks["command.invoke"]({
      scope: orchestScope,
      modId: "postdare/open-artifacts-bridge",
      commandId: "cards",
      callId: "call-1",
    });
    await flush();
    assert.equal(result.handled, true);
    assert.ok(result.output && Array.isArray(result.output.items));
    assert.deepEqual(unhandled, [], "无 unhandled rejection");
    // The with-issueId path is unchanged and still resolves.
    const threadResult = await hooks["command.invoke"]({
      scope,
      modId: "postdare/open-artifacts-bridge",
      commandId: "cards",
      callId: "call-2",
    });
    await flush();
    assert.equal(threadResult.handled, true);
    assert.ok(Array.isArray(threadResult.output.items));
    assert.deepEqual(unhandled, [], "有 issueId 路径同样无 unhandled rejection");
  } finally {
    process.off("unhandledRejection", listener);
  }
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

test("turn.start 注册 polling 会话，attach 携带线程会话与 Harness 身份", async () => {
  const { hooks, daemon } = fixture();
  await hooks["turn.start"]({ scope, turnId: "turn1" }, () => {});
  await flush();
  assert.equal(daemon.attach.length, 1);
  const attach = daemon.attach[0];
  assert.equal(attach.harness, "harness");
  assert.equal(attach.session, "t1");
  assert.equal(attach.agentName, "Harness");
  assert.equal(attach.status, "running");
  // The polling adapter keys the session by harness+session, so a project-pinned
  // workspace is deliberately not sent (it would be wrong across projects).
  assert.equal("workspace" in attach, false);
});

test("session.wait 消息经 inbound 投递并由 eventId 去重，turn.settled 上报 idle", async () => {
  const { hooks, data, received, daemon, control } = fixture();
  data.set("lastScope", scope);
  await hooks["turn.start"]({ scope, turnId: "turn1" }, () => {});
  await flush();
  // The per-session wait loop is pending; release it with two messages.
  control.releaseWait("t1", [{ text: key + " Request: ask_42" }, { text: key + " Request: ask_42" }]);
  await flush();
  assert.equal(received.length, 2);
  assert.equal(received[0].bindingKey, key);
  assert.equal(received[0].eventId, "ask_42");
  assert.equal(received[1].eventId, "ask_42");
  // Both messages drained; nothing left pending.
  assert.deepEqual(data.get("pending") || [], []);
  assert.equal(daemon.status.at(-1)?.status, undefined);
  await hooks["turn.settled"]({ scope }, () => {});
  await flush();
  const idle = daemon.status.filter((s) => s.status === "idle");
  assert.equal(idle.length, 1);
});

test("暂停保留待处理消息，不投递也不清空", async () => {
  const { hooks, data, received, control } = fixture();
  data.set("lastScope", scope);
  await hooks["command.invoke"]({ scope, modId: "postdare/open-artifacts-bridge", commandId: "listen", argumentText: "pause" });
  data.set("pending", [{ text: key + " Request: ask_7", scope }]);
  control.waitMessages = [{ text: key + " Request: ask_8" }];
  await hooks.poll();
  await flush();
  assert.equal(received.length, 0);
  assert.equal(data.get("pending").length, 1);
  await hooks["command.invoke"]({ scope, modId: "postdare/open-artifacts-bridge", commandId: "listen", argumentText: "resume" });
});

test("错误重连有退避，断线静默", async () => {
  const realNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    const { hooks, daemon, toasts, control } = fixture();
    control.attachError = true;
    await hooks["turn.start"]({ scope, turnId: "turn1" }, () => {});
    await flush();
    assert.equal(daemon.attach.length, 1);
    // Backoff is in the future: the next poll must not re-attach.
    await hooks.poll();
    await flush();
    assert.equal(daemon.attach.length, 1);
    // Disconnecting is silent: no warn toast, ever.
    assert.equal(toasts.filter((t) => t.level === "warn").length, 0);
    // Advance past the backoff: the poll re-attaches.
    now = 1000 + 5 * 1000 * 2 + 1;
    await hooks.poll();
    await flush();
    assert.equal(daemon.attach.length, 2);
    // Same error again: still no toast of any kind (never recovered).
    assert.equal(toasts.length, 0);
  } finally {
    Date.now = realNow;
  }
});

test("断线重连静默，恢复后恰好一条成功提示", async () => {
  const realNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    const { hooks, daemon, toasts, control } = fixture();
    await hooks["turn.start"]({ scope, turnId: "turn1" }, () => {});
    await flush();
    assert.equal(daemon.attach.length, 1);
    assert.equal(toasts.length, 0, "首次连接不提示");
    // Connection drops: the in-flight session.wait fails.
    assert.equal(control.failWait("t1"), true);
    await flush();
    assert.equal(toasts.length, 0, "断线不发任何 toast");
    // Backoff: the next poll must not re-attach yet, still silent.
    await hooks.poll();
    await flush();
    assert.equal(daemon.attach.length, 1);
    assert.equal(toasts.length, 0);
    // Past the backoff: re-attach succeeds -> exactly one success toast.
    now = 1000 + 5 * 1000 * 2 + 1;
    await hooks.poll();
    await flush();
    assert.equal(daemon.attach.length, 2);
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0].level, "success");
    assert.equal(toasts[0].scope.issueId, "t1");
    // The poll loop's own success path must not send a second one.
    control.releaseWait("t1", []);
    await flush();
    assert.equal(toasts.length, 1, "恢复提示只有一条");
    assert.equal(toasts.filter((t) => t.level === "warn").length, 0);
  } finally {
    Date.now = realNow;
  }
});

test("同一会话反复断线/恢复不累积多条成功提示", async () => {
  const realNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    const { hooks, daemon, toasts, control } = fixture();
    await hooks["turn.start"]({ scope, turnId: "turn1" }, () => {});
    await flush();
    for (let cycle = 0; cycle < 3; cycle++) {
      assert.equal(control.failWait("t1"), true, "第 " + (cycle + 1) + " 次断线");
      await flush();
      now += 10 * 1000 + 1;
      await hooks.poll();
      await flush();
      control.releaseWait("t1", []);
      await flush();
    }
    assert.equal(daemon.attach.length, 4, "每次断线后都重新 attach");
    assert.equal(toasts.filter((t) => t.level === "warn").length, 0);
    assert.equal(toasts.filter((t) => t.level === "success").length, 1, "同一会话只有一条恢复提示");
  } finally {
    Date.now = realNow;
  }
});

test("不同会话各自断线恢复，各自发一条成功提示", async () => {
  const realNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    const { hooks, daemon, toasts, control } = fixture();
    const scopeB = { ...scope, issueId: "t2", conversationId: "thread:t2" };
    await hooks["turn.start"]({ scope, turnId: "turn1" }, () => {});
    await hooks["turn.start"]({ scope: scopeB, turnId: "turn2" }, () => {});
    await flush();
    assert.equal(daemon.attach.length, 2);
    assert.equal(toasts.length, 0);
    assert.equal(control.failWait("t1"), true);
    assert.equal(control.failWait("t2"), true);
    await flush();
    assert.equal(toasts.length, 0, "两个会话断线都不发 toast");
    now = 1000 + 5 * 1000 * 2 + 1;
    await hooks.poll();
    await flush();
    assert.equal(daemon.attach.length, 4);
    const success = toasts.filter((t) => t.level === "success");
    assert.equal(success.length, 2, "两个会话各自一条");
    assert.deepEqual(success.map((t) => t.scope.issueId).sort(), ["t1", "t2"]);
    assert.equal(toasts.filter((t) => t.level === "warn").length, 0);
  } finally {
    Date.now = realNow;
  }
});

test("attach 返回的 inbox 消息被投递而非丢弃", async () => {
  const { hooks, data, received, control } = fixture();
  data.set("lastScope", scope);
  control.attachInbox = [{ text: key + " Request: ask_9" }];
  await hooks["turn.start"]({ scope, turnId: "turn1" }, () => {});
  await flush();
  assert.equal(received.length, 1);
  assert.equal(received[0].bindingKey, key);
  assert.equal(received[0].eventId, "ask_9");
  assert.deepEqual(data.get("pending") || [], []);
});

test("暂停时照常保活但不投递，消息留存，恢复后投递", async () => {
  const { hooks, data, received, daemon, control } = fixture();
  data.set("lastScope", scope);
  await hooks["command.invoke"]({
    scope,
    modId: "postdare/open-artifacts-bridge",
    commandId: "listen",
    argumentText: "pause",
  });
  await hooks["turn.start"]({ scope, turnId: "turn1" }, () => {});
  await flush();
  // Pause only stops forwarding: the session still attaches, stays alive and
  // keeps its per-session wait loop running (paused just keeps messages pending).
  assert.equal(daemon.attach.length, 1);
  assert.equal(daemon.wait.length >= 1, true);
  control.releaseWait("t1", [{ text: key + " Request: ask_11" }]);
  await flush();
  assert.equal(received.length, 0);
  assert.equal(data.get("pending").length, 1);
  await hooks["command.invoke"]({
    scope,
    modId: "postdare/open-artifacts-bridge",
    commandId: "listen",
    argumentText: "resume",
  });
  // Next wait returns [] and drainPending delivers the retained message.
  control.releaseWait("t1", []);
  await flush();
  assert.equal(received.length, 1);
  assert.equal(received[0].eventId, "ask_11");
  assert.deepEqual(data.get("pending") || [], []);
});

test("清理已关闭线程，释放其会话且不再重连", async () => {
  const { hooks, data, daemon } = fixture();
  data.set("lastScope", scope);
  await hooks["turn.start"]({ scope, turnId: "turn1" }, () => {});
  await flush();
  await hooks["turn.start"]({ scope: { ...scope, issueId: "t3" }, turnId: "turn3" }, () => {});
  await flush();
  assert.equal(daemon.attach.length, 2);
  await hooks.poll();
  await flush();
  assert.equal(daemon.detach.length, 1);
  assert.equal(daemon.detach[0].session, "t3");
  await hooks.poll();
  await flush();
  assert.equal(daemon.attach.length, 2);
  assert.equal(daemon.detach.length, 1);
});

test("超过上限的会话被释放，保留活动线程", async () => {
  const { hooks, data, daemon, control } = fixture();
  const MAX = 16;
  const total = MAX + 2;
  data.set("lastScope", { ...scope, issueId: "cap0" });
  control.threads = Array.from({ length: total }, (_, i) => ({ ...scope, issueId: "cap" + i, state: "idle" }));
  for (let i = 0; i < total; i++) {
    await hooks["turn.start"]({ scope: { ...scope, issueId: "cap" + i }, turnId: "turn" + i }, () => {});
    await flush();
  }
  assert.equal(daemon.attach.length, total);
  await hooks.poll();
  await flush();
  // The active thread is kept; the two least-recently-active others are released.
  assert.equal(daemon.detach.length, total - MAX);
  assert.equal(daemon.attach.length - daemon.detach.length, MAX);
});

test("重载后首轮轮询为有绑定且未关闭的线程 attach", async () => {
  const { hooks, data, bindings, daemon, control } = fixture();
  // Fresh register instance: the in-memory sessions start empty; only lastScope
  // (persisted) remains, exactly like a mod reload/upgrade/Bridge restart.
  data.set("lastScope", scope);
  control.threads = [
    { ...scope, state: "idle" },
    { issueId: "t4", projectId: "atlas", state: "idle" },
    { issueId: "t5", projectId: "atlas", state: "closed" },
  ];
  bindings.push(
    { bindingKey: key, source: "open-artifacts", target: { kind: "thread", issueId: "t1" }, label: "C" },
    { bindingKey: key + "2", source: "open-artifacts", target: { kind: "thread", issueId: "t4" }, label: "A" },
    { bindingKey: key + "3", source: "open-artifacts", target: { kind: "thread", issueId: "t5" }, label: "B" },
  );
  await hooks.poll();
  await flush();
  const attachSessions = daemon.attach.map((b) => b.session);
  assert.ok(attachSessions.includes("t1"), "当前有绑定的线程被重新 attach");
  assert.ok(attachSessions.includes("t4"), "有绑定且未关闭的线程被 attach");
  assert.ok(!attachSessions.includes("t5"), "有绑定但已关闭的线程不被 attach");
});

test("sweep 只 detach 明确 closed 的线程，不 detach introspect 缺失的线程", async () => {
  const { hooks, data, daemon, control } = fixture();
  data.set("lastScope", scope);
  control.threads = [
    { ...scope, state: "idle" },
    { issueId: "t5", projectId: "atlas", state: "closed" },
    { issueId: "t6", projectId: "atlas", state: "idle" },
  ];
  // t4 is attached but absent from introspect; t5 is closed; t6 is open.
  for (const id of ["t4", "t5", "t6"]) {
    await hooks["turn.start"]({ scope: { ...scope, issueId: id }, turnId: "turn" + id }, () => {});
    await flush();
  }
  assert.equal(daemon.attach.length, 3);
  daemon.attach.length = 0;
  daemon.detach.length = 0;
  await hooks.poll();
  await flush();
  const detached = daemon.detach.map((b) => b.session);
  assert.ok(detached.includes("t5"), "明确 closed 的线程被 detach");
  assert.ok(!detached.includes("t4"), "introspect 缺失的线程不被 detach");
  assert.ok(!detached.includes("t6"), "开放的线程不被 detach");
});

test("跨项目恢复：lastScope 是项目 A，绑定线程 t9 属于项目 B 也 attach", async () => {
  const { hooks, data, bindings, daemon, control } = fixture();
  // lastScope is project A's orchestrator scope (no issueId), as in the real case.
  data.set("lastScope", { kind: "orchestrator", projectId: "prjA", issueId: null });
  control.threads = [
    { kind: "thread", projectId: "prjA", issueId: "tA", state: "idle", title: "A" },
    { kind: "thread", projectId: "prjB", issueId: "t9", state: "idle", title: "B" },
  ];
  bindings.push({
    bindingKey: key,
    source: "open-artifacts",
    target: { kind: "thread", issueId: "t9" },
    label: "B",
  });
  await hooks.poll();
  await flush();
  const attachSessions = daemon.attach.map((b) => b.session);
  assert.ok(attachSessions.includes("t9"), "跨项目绑定线程 t9 被 attach");
  assert.ok(!attachSessions.includes("tA"), "项目 A 无绑定的线程不被 attach");
});

test("无 lastScope 时也能恢复（从 introspect 找 scope）", async () => {
  const { hooks, data, bindings, daemon, control } = fixture();
  // No lastScope and no session: fresh install / cleared storage.
  assert.equal(data.get("lastScope"), undefined);
  control.threads = [{ kind: "thread", projectId: "prjB", issueId: "t9", state: "idle", title: "B" }];
  bindings.push({
    bindingKey: key,
    source: "open-artifacts",
    target: { kind: "thread", issueId: "t9" },
    label: "B",
  });
  await hooks.poll();
  await flush();
  const attachSessions = daemon.attach.map((b) => b.session);
  assert.ok(attachSessions.includes("t9"), "无 lastScope 时绑定线程 t9 被 attach");
});

test("会话 A 的 wait 先返回、B 的 wait 挂起时 A 立刻发起下一次 wait", async () => {
  const { hooks, daemon, control } = fixture();
  await hooks["turn.start"]({ scope: { ...scope, issueId: "tA" }, turnId: "turnA" }, () => {});
  await hooks["turn.start"]({ scope: { ...scope, issueId: "tB" }, turnId: "turnB" }, () => {});
  await flush();
  const aBefore = daemon.wait.filter((b) => b.session === "tA").length;
  const bBefore = daemon.wait.filter((b) => b.session === "tB").length;
  assert.equal(aBefore, 1);
  assert.equal(bBefore, 1);
  // A's first wait returns a wake; B's wait stays pending (never released).
  control.releaseWait("tA", [{ text: key + " Request: ask_42" }]);
  await flush();
  const aAfter = daemon.wait.filter((b) => b.session === "tA").length;
  const bAfter = daemon.wait.filter((b) => b.session === "tB").length;
  assert.ok(aAfter >= 2, "A 立刻发起了下一次 wait，不等 B 返回");
  assert.equal(bAfter, 1, "B 的 wait 仍在挂起");
});

test("detach/清理后每会话循环停止", async () => {
  const { hooks, daemon, control, data } = fixture();
  // Poll scope is tA; the session to detach is tB (closed).
  data.set("lastScope", { ...scope, issueId: "tA" });
  await hooks["turn.start"]({ scope: { ...scope, issueId: "tB" }, turnId: "turnB" }, () => {});
  await flush();
  assert.equal(daemon.wait.filter((b) => b.session === "tB").length >= 1, true);
  control.threads = [
    { ...scope, issueId: "tA", state: "idle" },
    { ...scope, issueId: "tB", state: "closed" },
  ];
  await hooks.poll();
  await flush();
  // Release the in-flight wait so the loop sees attached=false and exits.
  control.releaseWait("tB", []);
  await flush();
  const snap1 = daemon.wait.filter((b) => b.session === "tB").length;
  await new Promise((r) => setTimeout(r, 30));
  const snap2 = daemon.wait.filter((b) => b.session === "tB").length;
  assert.equal(snap1, snap2, "被 detach 的会话循环已停止，不再发起新 wait");
});

test("CLI 调用携带 --harness/--session 使 owner key 与 attach key 一致", async () => {
  const { hooks, cliCalls, emit } = fixture();
  await hooks["turn.start"]({ scope, turnId: "turn1" }, () => {});
  await flush();
  await emit(item);
  await flush();
  const calls = cliCalls.filter((args) => args[0] !== "-e");
  assert.ok(calls.length >= 1, "CLI was called for the artifact catalog");
  for (const args of calls) {
    const joined = args.join(" ");
    assert.ok(joined.includes("--harness harness"), "CLI call names the harness: " + joined);
    assert.ok(joined.includes("--session t1"), "CLI call names the thread session: " + joined);
  }
});

test("prompt section 提示模型附加 --harness/--session", () => {
  const { hooks } = fixture();
  const text = hooks.section({ scope });
  assert.match(text, /--harness harness --session t1/);
  assert.match(text, /作品归属本线程/);
  assert.equal(hooks.section({ scope: { projectId: "atlas" } }), undefined);
});

test("绑定 cli:ws 归属的作品会调用一次 adopt", async () => {
  const { hooks, cliCalls, control, emit } = fixture();
  control.owner = "cli:ws:abc123";
  await emit(item);
  await flush();
  const adopts = cliCalls.filter((args) => {
    try {
      return JSON.parse(args[2]).action === "adopt";
    } catch {
      return false;
    }
  });
  assert.equal(adopts.length, 1);
  assert.equal(JSON.parse(adopts[0][2]).url, key);
  assert.ok(adopts[0].join(" ").includes("--session t1"));
});

test("绑定已有会话归属的作品不调用 adopt", async () => {
  const { hooks, cliCalls, control, emit } = fixture();
  control.owner = "harness:other-thread";
  await emit(item);
  await flush();
  const adopts = cliCalls.filter((args) => {
    try {
      return JSON.parse(args[2]).action === "adopt";
    } catch {
      return false;
    }
  });
  assert.equal(adopts.length, 0);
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

test("线程发布作品直接通知作品标签页，回合结束后不沿用旧回合 ID", async () => {
  for (const end of ["turn.settled", "turn.failed"]) {
    const { hooks, emit, bindings } = fixture();
    assert.match(hooks.section({ scope }), /原生「作品」/);
    assert.equal(hooks.section({ scope: { projectId: scope.projectId } }), undefined);
    const signals = [];
    hooks.published = ({ issueId, value }) => signals.push({ issueId, ...JSON.parse(value) });
    await hooks["turn.start"]({ scope, turnId: "old" }, () => {});
    await flush();
    await hooks[end]({ scope }, () => {});
    await flush();
    await emit(item);
    await emit(item);
    assert.equal(bindings[0].metadata.turnId, null);
    assert.deepEqual(signals, [{ issueId: scope.issueId, key, call: "publish-1" }]);
  }
});
