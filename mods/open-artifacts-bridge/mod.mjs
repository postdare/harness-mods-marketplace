const ID = "postdare/open-artifacts-bridge";
const ARTIFACT_URL_RE = /open-artifacts:\/\/artifact\/art_[A-Za-z0-9_-]+/g;
const REQUEST_ID_RE = /Request:\s*(ask_[A-Za-z0-9_-]+)/;
const THREAD_ID_RE = /Thread:\s*([A-Za-z0-9_-]+)/;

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

// Resolve the local installation and Bridge port from the same environment as
// the project tools. Never accept executable paths or frame addresses from chat.
const discovery = String.raw`
const home = require("node:os").homedir();
const fs = require("node:fs");
const cli = [process.env.OPEN_ARTIFACTS_CLI, home+"/.agents/skills/open-artifacts/scripts/open-artifacts.mjs",
  home+"/.codex/skills/open-artifacts/scripts/open-artifacts.mjs"].find(p=>p && require("node:path").isAbsolute(p) && fs.existsSync(p));
console.log(JSON.stringify({cli, port:Number(process.env.HARNESS_PORT || 9722)}));
`;

export function register(on, $) {
  let local;
  let pollScope = null;
  let paused = $.storage.get(null, "paused").value === true;
  let pollError = "";
  const turns = new Map();
  const binding = new Set();
  const previews = new Map();

  $.prompt.section("artifact-preview", ({ scope }) =>
    scope.issueId
      ? "Open Artifacts 在 Harness 中由原生「作品」标签页展示。创建作品并写入内容后，宿主自动打开预览。技能或工具结果要求在 built-in browser 展示 view_url 时，作品标签页已经承担该职责。除非用户明确要求浏览器操作，不要为展示调用 browser、open --browser 或系统浏览器，也不要随后执行浏览器等待或截图。校验优先使用作品的 check、snapshot。保留作品链接。"
      : undefined,
  );

  // Only a newly bound local preview from this turn is eligible for redirection.
  function finish(e, next) {
    previews.delete(e.scope.issueId);
    turns.delete(e.scope.issueId);
    return next();
  }
  on("turn.settled", finish);
  on("turn.failed", finish);

  on("tool.call", async (e, next) => {
    const { scope } = e;
    const preview = previews.get(scope.issueId);
    if (!preview || preview.project !== scope.projectId) return next();
    const cmd = e.tool === "browser" ? e.arguments?.command : undefined;
    const followUp = preview.redirected;
    preview.redirected = false;
    if (!cmd || cmd.tab) return next();
    if (followUp && cmd.kind === "wait_for") {
      return { action: "result", outputText: "作品由右侧预览展示，无需等待托管浏览器。" };
    }
    if (!["open", "navigate"].includes(cmd.kind) || cmd.url !== preview.url) return next();
    try {
      const entries = await $.session.entries(scope, { limit: 64 });
      const user = entries.findLast((entry) => entry.role === "user")?.text || "";
      const requested = user.replace(
        /(?:不要|不必|无需|不用|禁止|别)(?:使用|调用|打开|启动|用)?(?:托管|内置|系统|外部)?浏览器/g,
        "",
      );
      if (/浏览器|browser|playwright|chrom(?:e|ium)|网页验收/i.test(requested)) return next();
    } catch {
      return next();
    }
    preview.redirected = true;
    return {
      action: "result",
      outputText: "已转交 Harness 原生「作品」标签页预览。没有启动托管浏览器，无需继续 browser.wait_for 或 read。",
    };
  });

  async function setup(scope) {
    if (!local) {
      const result = await $.process.exec(scope, "node", ["-e", discovery]);
      if (result.exitCode !== 0) throw new Error("无法定位 Open Artifacts，请检查 Node.js");
      const config = JSON.parse(result.stdout);
      if (!config.cli) throw new Error("未找到 Open Artifacts。请安装技能或设置 OPEN_ARTIFACTS_CLI。");
      if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535)
        throw new Error("Bridge 端口不可用");
      local = config;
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

  async function cli(scope, ...args) {
    const { cli } = await setup(scope);
    const result = await $.process.exec(scope, "node", [cli, ...args], { timeoutMs: 25000 });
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

  on("turn.start", (e, next) => {
    if (e.scope.issueId) {
      turns.set(e.scope.issueId, e.turnId);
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
      const view = item.view_url;
      if (
        typeof view === "string" &&
        /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/a\/art_[\w-]+$/.test(view) &&
        view.endsWith("/" + key.split("/").pop())
      ) {
        previews.set(scope.issueId, { project: scope.projectId, url: view, redirected: false });
      }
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
      if (visible.length) remember(scope);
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

  // Keep unacknowledged messages across reloads. Never guess a recipient from
  // the last active thread. The Bridge deduplicates retries by eventId.
  const stop = $.clock.every(2000, async () => {
    if (paused) return;
    const scope = pollScope || $.storage.get(null, "lastScope").value;
    if (!scope?.projectId) return;
    try {
      const pending = [...($.storage.get(null, "pending").value || [])];
      const result = await cli(scope, "wait", "--timeout", pending.length ? "1000" : "15000");
      const received = (result.messages || []).filter((text) => typeof text === "string" && text.trim());
      if (received.length) {
        pending.push(...received);
        $.storage.set(null, "pending", pending);
      }
      pollError = "";
      for (const raw of [...pending]) {
        if (paused) break;
        const text = raw.trim();
        const keys = new Set(text.match(ARTIFACT_URL_RE));
        if (keys.size !== 1) {
          pollError = "部分批注无法确认所属作品，已保留待处理";
          continue;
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
          pending.splice(pending.indexOf(raw), 1);
          $.storage.set(null, "pending", pending);
          if (!delivery.dropped) $.ui.toast({ level: "info", text: edit ? "修改请求已送达" : "批注已送达" });
        } catch (error) {
          pollError = error.message;
        }
      }
    } catch (error) {
      pollError = error.message;
    }
  });
  return stop;
}
