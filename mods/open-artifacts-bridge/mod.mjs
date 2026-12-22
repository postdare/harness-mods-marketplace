const ID = "postdare/open-artifacts-bridge";
const ARTIFACT_URL_RE = /open-artifacts:\/\/artifact\/art_[A-Za-z0-9_-]+/g;
const REQUEST_ID_RE = /Request:\s*(ask_[A-Za-z0-9_-]+)/;
const THREAD_ID_RE = /Thread:\s*([A-Za-z0-9_-]+)/;
// The daemon's polling adapter drops a session only when no poll is open and
// nothing arrived for POLL_GRACE_MS (20s). Poll more often than that, and keep
// the long poll overlapping: the daemon allows one poll at a time (a new one
// ends the old with []), so the adapter always has an open poll and the session
// stays live (online) between wakes. clock.every never re-enters a callback, so
// the worst gap after a wait completes is one interval; 9s keeps it well inside
// the 20s grace even when the event loop is busy.
const POLL_EVERY_MS = 9000;
const WAIT_TIMEOUT_MS = 30000;
const RETRY_BASE_MS = 5000;
const RETRY_MAX_MS = 60000;
// Sweep closed/vanished threads and cap concurrent polling sessions so a long
// run does not keep every thread it ever saw online (one long poll per session).
const SWEEP_EVERY_MS = 60000;
const MAX_SESSIONS = 16;

function stableHash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function extractEventId(message) {
  const reqMatch = REQUEST_ID_RE.exec(message);
  if (reqMatch && reqMatch[1]) return reqMatch[1];
  const thrMatch = THREAD_ID_RE.exec(message);
  if (thrMatch && thrMatch[1]) return `${thrMatch[1]}-${stableHash(message)}`;
  return `msg-${stableHash(message)}`;
}

function backoffMs(retries) {
  return Math.min(RETRY_BASE_MS * Math.pow(2, Math.min(retries, 4)), RETRY_MAX_MS);
}

// An owner key with no session (empty, or `*:ws:<hash>` — e.g. the model ran the
// CLI without --harness/--session) makes the artifact show offline. Only these
// are adoptable; an owner that already carries a session belongs to another
// agent and must never be taken.
function needsAdopt(owner) {
  if (!owner) return true;
  return typeof owner === "string" && owner.includes(":ws:");
}

// Resolve the local installation, the Bridge port and the Open Artifacts daemon
// port/workspace from the same environment as the project tools. Never accept
// executable paths or frame addresses from chat. The daemon port lives in
// daemon.json (the daemon's own home); HARNESS_PORT is the Bridge port, which
// serves /inbound/* and must not be mistaken for the daemon.
const discovery = String.raw`
const home = require("node:os").homedir();
const fs = require("node:fs");
const path = require("node:path");
const cli = [process.env.OPEN_ARTIFACTS_CLI, home+"/.agents/skills/open-artifacts/scripts/open-artifacts.mjs",
  home+"/.codex/skills/open-artifacts/scripts/open-artifacts.mjs"].find(p=>p && path.isAbsolute(p) && fs.existsSync(p));
let daemonPort = 0;
for (const dir of [home+"/.agents/open-artifacts", home+"/.agents/open-artifact"]) {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(dir, "daemon.json"), "utf8"));
    if (state && Number.isInteger(Number(state.port)) && Number(state.port) > 0) { daemonPort = Number(state.port); break; }
  } catch {}
}
console.log(JSON.stringify({
  cli,
  port: Number(process.env.HARNESS_PORT || 9722),
  daemonPort,
  workspace: process.cwd(),
}));
`;

export function register(on, $) {
  let local;
  let pollScope = null;
  let disposed = false;
  let paused = $.storage.get(null, "paused").value === true;
  let pollError = "";
  let lastSweep = 0;
  const turns = new Map();
  const binding = new Set();
  const sessions = new Map();

  $.prompt.section("artifact-preview", ({ scope }) => {
    if (!scope.issueId) return undefined;
    return (
      "Open Artifacts 在 Harness 中由原生「作品」标签页展示。创建作品并写入内容后，宿主自动打开预览。无需另行打开 view_url。校验优先使用作品的 check、snapshot。保留作品链接。" +
      "用 open-artifacts CLI 创建、写入或校验作品时，请在命令末尾附加 `--harness harness --session " +
      scope.issueId +
      "`；这是让作品归属本线程、页面显示在线所必需的。"
    );
  });

  // ---- one polling session per Harness thread ----
  function sessionOf(scope) {
    if (!scope?.issueId) return null;
    let s = sessions.get(scope.issueId);
    if (!s) {
      // wasOffline / recoveredNotified are independent on purpose: a failure on
      // either path marks the session offline, and a success on either path may
      // send the one recovery toast this session is allowed.
      s = { scope, attached: false, running: false, retryAt: 0, retries: 0, wasOffline: false, recoveredNotified: false, lastActive: Date.now(), polling: false };
      sessions.set(scope.issueId, s);
    }
    return s;
  }

  function finish(e, next) {
    turns.delete(e.scope.issueId);
    const s = sessionOf(e.scope);
    if (s) {
      s.running = false;
      void reportStatus(e.scope, false);
    }
    return next();
  }
  on("turn.settled", finish);
  on("turn.failed", finish);

  async function setup(scope) {
    if (!local) {
      const result = await $.process.exec(scope, "node", ["-e", discovery]);
      if (result.exitCode !== 0) throw new Error("无法定位 Open Artifacts，请检查 Node.js");
      const config = JSON.parse(result.stdout);
      if (!config.cli) throw new Error("未找到 Open Artifacts。请安装技能或设置 OPEN_ARTIFACTS_CLI。");
      if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535)
        throw new Error("Bridge 端口不可用");
      // Cache only the discovery facts shared by every project; the daemon cwd
      // (workspace) is project-specific and must not be reused across projects.
      local = { cli: config.cli, port: config.port, daemonPort: config.daemonPort };
    }
    return local;
  }

  async function api(scope, path, method = "GET", body) {
    const { port } = await setup(scope);
    const res = await $.http.fetch("http://127.0.0.1:" + port + "/inbound/" + path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
      timeoutMs: 10000,
    });
    if (!res.ok) throw new Error("作品联动失败 · HTTP " + res.status);
    return JSON.parse(res.text);
  }

  // The daemon's polling-adapter API. Same-origin Origin (not the token) is
  // accepted for loopback JSON writes and keeps no credential in the Mod.
  async function sessionApi(scope, path, extra = {}) {
    const { daemonPort } = await setup(scope);
    if (!daemonPort) throw new Error("未找到 Open Artifacts 守护进程端口，请启动本机服务");
    // The polling adapter keys a session by harness+session, so workspace is not
    // needed and must not be pinned to one project (a cached cwd is wrong when
    // the same Mod recovers threads in other projects).
    const body = { harness: "harness", session: scope.issueId, ...extra };
    const res = await $.http.fetch("http://127.0.0.1:" + daemonPort + "/api/open-artifacts." + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Origin": "http://127.0.0.1:" + daemonPort },
      body: JSON.stringify(body),
      timeoutMs: path === "session.wait" ? WAIT_TIMEOUT_MS + 10000 : 10000,
    });
    if (!res.ok) {
      let detail = "";
      try { detail = JSON.parse(res.text).message || ""; } catch { /* keep the status */ }
      throw new Error("Open Artifacts · HTTP " + res.status + (detail ? " · " + detail : ""));
    }
    return JSON.parse(res.text);
  }

  async function cli(scope, ...args) {
    const { cli } = await setup(scope);
    // Name the harness and the thread session so artifacts made and wakes taken
    // here share the owner key (harness:<threadId>) the polling session uses.
    const sessionArgs = scope?.issueId ? ["--harness", "harness", "--session", scope.issueId] : [];
    const result = await $.process.exec(scope, "node", [cli, ...args, ...sessionArgs], { timeoutMs: 25000 });
    if (result.exitCode !== 0) throw new Error("无法连接 Open Artifacts，请检查本机服务");
    return JSON.parse(result.stdout);
  }

  async function catalog(scope) {
    const result = await cli(scope, "artifact", JSON.stringify({ action: "list", scope: "all" }));
    return new Map(result.artifacts.map((item) => [item.url, item]));
  }

  function remember(scope) {
    if (pollScope?.projectId === scope.projectId) return;
    pollScope = scope;
    $.storage.set(null, "lastScope", scope);
  }

  async function attach(scope) {
    const s = sessionOf(scope);
    if (!s || s.attached) return;
    // The daemon takes the session's inbox and hands it to the caller at attach;
    // ignoring it would drop messages queued while the session was offline.
    const result = await sessionApi(scope, "session.attach", {
      status: s.running ? "running" : "idle",
      agentName: "Harness",
    });
    s.attached = true;
    s.retries = 0;
    s.retryAt = 0;
    s.lastActive = Date.now();
    const inbox = messagesOf({ messages: result.inbox || [] });
    if (inbox.length) {
      const pending = [...($.storage.get(null, "pending").value || [])];
      pending.push(...inbox.map((text) => ({ text, scope })));
      $.storage.set(null, "pending", pending);
      await drainPending(scope);
    }
    // Start this session's own back-to-back wait loop (idempotent).
    ensurePollLoop(s);
    notifyRecovered(s, scope);
  }

  // Disconnecting is silent (it is internal machinery). Only a session that had
  // actually failed gets one success toast when it is back, and only once for
  // the life of that session, whichever path (attach or poll) brings it back.
  function notifyRecovered(s, scope) {
    const shouldNotify = s.wasOffline && !s.recoveredNotified;
    s.wasOffline = false;
    if (!shouldNotify) return;
    s.recoveredNotified = true;
    $.ui.toast({ scope: scope || s.scope, level: "success", text: "作品已重新连接到在线服务" });
  }

  // One long-poll wait loop per attached session. A single batch wait in the
  // poll timer made an early wake stall behind the slowest session's wait and
  // left this session without an open poll past POLL_GRACE_MS (stale -> offline).
  // The loop exits when the session is detached/cleaned up; it adds no $.clock
  // timer, so the per-Mod 16-timer cap stays reserved for sweep + status.
  function ensurePollLoop(s) {
    if (!s.attached || s.polling) return;
    s.polling = true;
    void (async () => {
      try {
        // Back-to-back: a wait returns on a wake or after its timeout, so the
        // next wait starts right away and the daemon always has an open poll.
        // Exits when the session detaches or the mod is disposed.
        while (s.attached && !disposed) {
          await pollSession(s);
        }
      } finally {
        s.polling = false;
      }
    })();
  }

  async function detach(scope) {
    const s = sessionOf(scope);
    if (!s || !s.attached) return;
    s.attached = false;
    try { await sessionApi(scope, "session.detach"); } catch { /* already gone */ }
  }

  async function reportStatus(scope, running) {
    const s = sessionOf(scope);
    // An orchestrator/panel scope has no thread session; nothing to report.
    if (!s) return;
    s.running = running;
    if (!s.attached) return;
    try { await sessionApi(scope, "session.status", { status: running ? "running" : "idle" }); } catch { /* poll loop reconnects */ }
  }

  async function ensureOnline(scope) {
    const s = sessionOf(scope);
    // An orchestrator/panel scope has no thread session (no issueId); there is
    // nothing to register as online and no error should be raised.
    if (!s) return;
    if (s.attached) return;
    try {
      // attach notifies on recovery itself, so both paths share one guard.
      await attach(scope);
    } catch (error) {
      s.retries += 1;
      s.retryAt = Date.now() + backoffMs(s.retries);
      s.wasOffline = true;
      pollError = error.message;
    }
  }

  on("turn.start", (e, next) => {
    if (e.scope.issueId) {
      turns.set(e.scope.issueId, e.turnId);
      const s = sessionOf(e.scope);
      s.running = true;
      s.lastActive = Date.now();
      void ensureOnline(e.scope);
    }
    return next();
  });

  on("tool.result", async (e, next) => {
    const out = await next(e);
    const scope = e.scope;
    if (!scope.issueId || !scope.projectId || out.isError) return out;
    const text = out.outputText || "";
    if (!text.includes("open-artifacts://artifact/")) return out;
    let key;
    try {
      const parsed = JSON.parse(text);
      if (parsed.artifacts || parsed.items || Array.isArray(parsed)) return out;
      key = parsed.url;
    } catch {
      // Some tools wrap a single artifact response in a text envelope.
      const keys = new Set(text.match(ARTIFACT_URL_RE));
      if (keys.size !== 1 || /"artifacts"\s*:/.test(text)) return out;
      [key] = keys;
    }
    if (typeof key !== "string" || key.match(ARTIFACT_URL_RE)?.[0] !== key || binding.has(key)) return out;
    binding.add(key);
    try {
      const item = (await catalog(scope)).get(key);
      if (!item) return out;
      // A workspace-owned artifact (no session, e.g. the model ran the CLI without
      // --harness/--session) shows offline. Adopt it to this thread's session so
      // the page is online; never touch an owner that already has a session.
      if (needsAdopt(item.owner)) {
        try {
          await cli(scope, "artifact", JSON.stringify({ action: "adopt", url: key }));
        } catch (error) {
          pollError = error.message;
          $.ui.toast({ scope, level: "warn", text: "作品归属未更新，可能仍显示离线" });
        }
      }
      const existing = await api(scope, "bindings?bindingKey=" + encodeURIComponent(key));
      if (existing.bindings.length) return out;
      await api(scope, "bindings", "PUT", {
        bindingKey: key,
        source: "open-artifacts",
        target: { threadId: scope.issueId },
        label: item.title,
        metadata: { type: item.type, callId: e.callId, turnId: turns.get(scope.issueId) || null },
      });
      remember(scope);
      const s = sessionOf(scope);
      if (s) s.lastActive = Date.now();
      void ensureOnline(scope);
      $.ui.signal(scope, "published", JSON.stringify({ key, call: turns.get(scope.issueId) ? null : e.callId }));
    } catch (error) {
      $.ui.toast({ scope, level: "warn", text: error.message });
    } finally {
      binding.delete(key);
    }
    return out;
  });

  on("command.invoke", async (e, next) => {
    if (e.modId !== ID || !["library", "cards", "listen"].includes(e.commandId)) return next();
    try {
      if (!e.scope.projectId) throw new Error("请先选择项目");
      if (e.commandId === "listen") {
        paused = e.argumentText === "pause";
        $.storage.set(null, "paused", paused);
        return { handled: true, output: { paused } };
      }
      const scope = e.scope;
      void ensureOnline(scope);
      const [{ bindings }, info] = await Promise.all([
        api(scope, "bindings?source=open-artifacts"),
        $.host.introspect(scope),
      ]);
      const threads = new Map(
        info.threads
          .filter((t) => t.projectId === scope.projectId && t.state !== "closed")
          .map((t) => [t.issueId, t]),
      );
      const visible = bindings.filter((b) => b.target.kind === "thread" && threads.has(b.target.issueId));
      const full = e.commandId === "library";
      const live = full && visible.length ? await catalog(scope) : new Map();
      if (visible.length) {
        remember(scope);
        const s = sessionOf(scope);
        if (s) s.lastActive = Date.now();
      }
      const items = visible
        .map((b) => {
          const item = live.get(b.bindingKey);
          const issueId = b.target.issueId;
          const owner =
            !b.metadata?.turnId && b.metadata?.callId
              ? $.storage.get(scope, "turn:" + b.bindingKey.split("/").pop()).value
              : null;
          return {
            key: b.bindingKey,
            issueId,
            thread: threads.get(issueId).title,
            turnId:
              b.metadata?.turnId ||
              (owner && owner.issue === issueId && owner.call === b.metadata.callId ? owner.turn : null),
            title: item?.title || b.label || "未命名作品",
            type: item?.type || b.metadata?.type || "artifact",
            updated: item?.updatedAt || b.updatedAt,
            view: item?.view_url || null,
          };
        })
        .sort((a, b) => b.updated.localeCompare(a.updated));
      return { handled: true, output: { items, paused, pollError } };
    } catch (error) {
      return { handled: true, error: error.message };
    }
  });

  // ---- message delivery ----

  async function deliver(scope, raw) {
    const text = raw.trim();
    const keys = new Set(text.match(ARTIFACT_URL_RE));
    if (keys.size !== 1) {
      pollError = "部分批注无法确认所属作品，已保留待处理";
      return false;
    }
    const [key] = keys;
    const edit = text.includes("[Artifact edit request sent to agent]");
    try {
      const delivery = await api(scope, "events", "POST", {
        eventId: extractEventId(text),
        source: "open-artifacts",
        kind: edit ? "edit_request" : "comment",
        bindingKey: key,
        text,
        metadata: { artifactUrl: key, receivedAt: $.clock.now() },
      });
      if (!delivery.dropped) $.ui.toast({ scope, level: "info", text: edit ? "修改请求已送达" : "批注已送达" });
      return true;
    } catch (error) {
      pollError = error.message;
      return false;
    }
  }

  // Keep unacknowledged messages across reloads. Never guess a recipient from
  // the last active thread. The Bridge deduplicates retries by eventId.
  async function drainPending(scope) {
    const list = $.storage.get(null, "pending").value || [];
    if (!list.length) return;
    const remaining = [];
    let changed = false;
    for (const entry of list) {
      if (paused) {
        remaining.push(entry);
        continue;
      }
      const entryScope = entry?.scope || scope;
      const text = typeof entry === "string" ? entry : entry.text;
      const ok = await deliver(entryScope, text);
      if (ok) changed = true;
      else remaining.push(entry);
    }
    if (changed || remaining.length !== list.length) $.storage.set(null, "pending", remaining);
  }

  function messagesOf(result) {
    return (result.messages || [])
      .map((m) => (typeof m === "string" ? m : m?.text))
      .filter((t) => typeof t === "string" && t.trim());
  }

  async function pollSession(s) {
    try {
      const result = await sessionApi(s.scope, "session.wait", { timeoutMs: WAIT_TIMEOUT_MS });
      const received = messagesOf(result);
      if (received.length) {
        const pending = [...($.storage.get(null, "pending").value || [])];
        pending.push(...received.map((text) => ({ text, scope: s.scope })));
        $.storage.set(null, "pending", pending);
      }
      pollError = "";
      await drainPending(s.scope);
      notifyRecovered(s, s.scope);
    } catch (error) {
      // The poll ended (unknown session, network) or the connection is gone:
      // go offline and reconnect on the backoff schedule, silently.
      s.attached = false;
      s.retries += 1;
      s.retryAt = Date.now() + backoffMs(s.retries);
      s.wasOffline = true;
      pollError = error.message;
    }
  }

  // Detach only threads the daemon explicitly reports as closed; a thread missing
  // from introspect is NOT treated as gone (it may be a transient gap — detaching
  // it caused 20s-offline jitter). The 16-session cap is what eventually releases
  // stale sessions. Also recover: after a reload the in-memory sessions start
  // empty, so re-attach every thread that has a binding and is still open — that
  // drains the inbox backlog those threads accumulated while the mod was down
  // (attach returns the inbox). Both the thread list and the bindings are global:
  // a global Mod recovers threads in every project, not just the poll scope's.
  async function sweepSessions(scope) {
    let info, bindings;
    try {
      const [{ bindings: bound }, infoResult] = await Promise.all([
        api(scope, "bindings?source=open-artifacts"),
        // No scope: a global Mod sees every project's threads (a project Mod is
        // filtered by the host from originProjectId), so recovery and closed
        // detection are not limited to the poll scope's project.
        $.host.introspect(),
      ]);
      bindings = bound;
      info = infoResult;
    } catch {
      return; // daemon/Bridge unreachable; known sessions keep their retry backoff
    }
    const threads = new Map((info.threads || []).map((t) => [t.issueId, t]));
    for (const [issueId, s] of [...sessions]) {
      if (issueId === scope.issueId) continue;
      const thread = threads.get(issueId);
      if (!thread || thread.state !== "closed") continue;
      if (s.attached) await detach(s.scope);
      sessions.delete(issueId);
    }
    // Recover bound + open threads that are not attached (reload/upgrade/restart).
    // Each one is attached with the thread's OWN project, so the daemon gets a
    // valid per-project identity; no cached first-discovery workspace is reused.
    for (const b of bindings) {
      if (b.source !== "open-artifacts" || b.target?.kind !== "thread") continue;
      const issueId = b.target.issueId;
      if (!issueId) continue;
      const thread = threads.get(issueId);
      if (!thread || thread.state === "closed") continue;
      const s = sessions.get(issueId);
      if (s?.attached) continue;
      if (s && Date.now() < s.retryAt) continue; // respect attach backoff
      await ensureOnline(
        s?.scope || { kind: "thread", projectId: thread.projectId, issueId, conversationId: "" },
      );
    }
    let attached = [...sessions.values()].filter((s) => s.attached);
    let count = attached.length;
    if (count > MAX_SESSIONS) {
      attached.sort((a, b) => a.lastActive - b.lastActive);
      for (const s of attached) {
        if (count <= MAX_SESSIONS) break;
        if (s.scope.issueId === scope.issueId) continue;
        if (s.attached) await detach(s.scope);
        sessions.delete(s.scope.issueId);
        count -= 1;
      }
    }
  }

  // Fresh install / cleared storage: no lastScope and no session yet. Derive a
  // scope from the daemon's thread list so recovery can still run and bring
  // bound threads online without waiting for a turn.
  async function resolvePollScope() {
    let info;
    try {
      info = await $.host.introspect();
    } catch {
      return null;
    }
    const thread = (info.threads || []).find((t) => t.projectId && t.issueId);
    if (!thread) return null;
    return { kind: "thread", projectId: thread.projectId, issueId: thread.issueId, conversationId: "" };
  }

  const stopPoll = $.clock.every(POLL_EVERY_MS, async () => {
    let scope =
      pollScope || $.storage.get(null, "lastScope").value || [...sessions.values()][0]?.scope;
    if (!scope?.projectId) {
      scope = await resolvePollScope();
      if (!scope) return;
    }
    try {
      await setup(scope);
    } catch (error) {
      pollError = error.message;
      return;
    }
    if (Date.now() - lastSweep >= SWEEP_EVERY_MS) {
      lastSweep = Date.now();
      await sweepSessions(scope);
    }
    // No batch wait here: each attached session already runs its own back-to-back
    // wait loop (started by attach), so an early wake never stalls behind another
    // session's long wait. This timer only sweeps and reconnects.
    let anyOnline = [...sessions.values()].some((s) => s.attached);
    // Reconnect sessions that fell offline, on their backoff schedule. This keeps
    // the mod recovering on its own after a wait error or a daemon restart; a
    // successful attach restarts the session's own wait loop.
    for (const s of sessions.values()) {
      if (s.attached) {
        anyOnline = true;
        continue;
      }
      if (Date.now() < s.retryAt) continue;
      await ensureOnline(s.scope);
      if (s.attached) anyOnline = true;
    }
    if (anyOnline) return;
    // Fully offline: fall back to the CLI inbox wait so wakes for the active
    // thread are still drained. It shares the session key with the poll, so it
    // never competes with session.wait while a session is attached.
    try {
      const pending = [...($.storage.get(null, "pending").value || [])];
      const result = await cli(scope, "wait", "--timeout", pending.length ? "1000" : "15000");
      const received = messagesOf(result);
      if (received.length) {
        pending.push(...received.map((text) => ({ text, scope })));
        $.storage.set(null, "pending", pending);
      }
      pollError = "";
      await drainPending(scope);
    } catch (error) {
      pollError = error.message;
    }
  });

  const stopStatus = $.clock.every(POLL_EVERY_MS, async () => {
    const scope = pollScope || $.storage.get(null, "lastScope").value;
    if (!scope?.projectId) return;
    try {
      await setup(scope);
    } catch {
      return;
    }
    for (const s of sessions.values()) {
      if (!s.attached) continue;
      try { await sessionApi(s.scope, "session.status", { status: s.running ? "running" : "idle" }); } catch { /* poll loop reconnects */ }
    }
  });

  return () => {
    disposed = true;
    stopPoll();
    stopStatus();
    for (const s of sessions.values()) if (s.attached) void detach(s.scope);
  };
}
