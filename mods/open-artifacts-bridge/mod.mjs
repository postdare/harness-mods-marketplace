// Open Artifacts <-> Harness Bridge Mod (apiVersion 3)
//
// 1. Auto-binds `open-artifacts://artifact/art_*` URLs seen in thread tool results
//    to the owning Harness thread via `PUT /inbound/bindings`.
// 2. Runs a segmented long-poll against the local Open Artifacts CLI
//    (`open-artifacts.mjs wait --timeout 15000`) and forwards incoming page
//    comments / Ask pane requests into `POST /inbound/events`.
// 3. Hooks `inbound.event` for `source: "open-artifacts"` as a fallback router.
// 4. Publishes a clean declarative right-sidebar pane (`site: "pane"`) using
//    Harness UI Catalog components with human-readable artifact & thread names.

const BRIDGE_BASE = "http://127.0.0.1:9722";
// Path to the local Open Artifacts CLI. Bridge Mods may only use the host handle
// `$` (no `process.env`), so this cannot be read from the environment: edit it
// to your own path after installing. `harness mods update` will then require
// re-trusting the Mod, which is expected.
const OPEN_ARTIFACTS_CLI = "<改成你的 open-artifacts.mjs 路径>";
const PANEL_ID = "open-artifacts-pane";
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

function shortArtifactId(url) {
  return String(url).replace(/^open-artifacts:\/\/artifact\//, "").slice(0, 14);
}

function formatThreadState(state) {
  if (state === "active") return "工作中";
  if (state === "closed") return "已关闭";
  return "空闲 · 批注自动唤醒";
}

export function register(on, $) {
  let cachedScope = null;
  let pollingEnabled = true;
  let forwardedCount = 0;
  let lastEventSummary = "";
  let cachedBindings = [];
  const threadMeta = new Map();
  const artifactMeta = new Map();
  const boundCache = new Map();

  async function saveScope(scope) {
    if (!scope || !scope.projectId) return;
    cachedScope = scope;
    try {
      await $.storage.set(null, "lastScope", scope);
    } catch {
      // ignore storage write race
    }
  }

  async function resolvePollScope() {
    if (cachedScope && cachedScope.projectId) return cachedScope;
    try {
      const stored = await $.storage.get(null, "lastScope");
      if (stored && stored.value && stored.value.projectId) {
        cachedScope = stored.value;
        return cachedScope;
      }
    } catch {
      // ignore
    }
    try {
      const info = await $.host.introspect(null);
      const threadWithProject = Array.isArray(info?.threads)
        ? info.threads.find((t) => t && t.projectId && t.state !== "closed")
        : null;
      if (threadWithProject && threadWithProject.projectId) {
        cachedScope = {
          kind: "thread",
          projectId: threadWithProject.projectId,
          conversationId: "",
          issueId: threadWithProject.issueId ?? null,
        };
        return cachedScope;
      }
    } catch {
      // ignore
    }
    return null;
  }

  async function refreshMetadata() {
    try {
      const info = await $.host.introspect(null);
      threadMeta.clear();
      for (const t of Array.isArray(info?.threads) ? info.threads : []) {
        if (t && t.issueId) {
          threadMeta.set(t.issueId, {
            title: t.title || t.issueId,
            state: t.state || "idle",
          });
        }
      }
    } catch {
      // keep existing metadata
    }

    const scope = await resolvePollScope();
    if (!scope) return;
    try {
      const execRes = await $.process.exec(
        scope,
        "node",
        [OPEN_ARTIFACTS_CLI, "artifact", JSON.stringify({ action: "list", scope: "all" })],
        { timeoutMs: 8000 },
      );
      if (execRes.exitCode === 0 && execRes.stdout) {
        const parsed = JSON.parse(execRes.stdout);
        const list = Array.isArray(parsed?.artifacts)
          ? parsed.artifacts
          : Array.isArray(parsed?.items)
            ? parsed.items
            : Array.isArray(parsed)
              ? parsed
              : [];
        for (const item of list) {
          if (item && typeof item.url === "string") {
            artifactMeta.set(item.url, {
              title: typeof item.title === "string" && item.title.trim() ? item.title.trim() : shortArtifactId(item.url),
              type: typeof item.type === "string" ? item.type : (typeof item.type_id === "string" ? item.type_id : "artifact"),
              viewUrl: typeof item.view_url === "string" ? item.view_url : "",
            });
          }
        }
      }
    } catch {
      // optional enrichment
    }
  }

  async function fetchBindings() {
    try {
      const res = await $.http.fetch(`${BRIDGE_BASE}/inbound/bindings?source=open-artifacts`, {
        method: "GET",
        timeoutMs: 5000,
      });
      if (!res.ok) return cachedBindings;
      const parsed = JSON.parse(res.text || "{}");
      cachedBindings = Array.isArray(parsed?.bindings) ? parsed.bindings : [];
      boundCache.clear();
      for (const b of cachedBindings) {
        if (b?.bindingKey && b?.target?.kind === "thread" && b?.target?.issueId) {
          boundCache.set(b.bindingKey, b.target.issueId);
        }
      }
    } catch {
      // keep previous cache
    }
    return cachedBindings;
  }

  function buildPaneSpec() {
    const elements = {};
    const rootChildren = ["statusCard", "listCard"];

    elements.statusCard = {
      type: "card",
      props: { title: "页面批注联动", tone: pollingEnabled ? "neutral" : "warn" },
      children: ["statusHeader", "metricsGrid", ...(lastEventSummary ? ["lastEventNote"] : [])],
    };
    elements.statusHeader = {
      type: "row",
      props: { gap: 8, align: "center", wrap: true },
      children: ["statusBadge", "statusDesc"],
    };
    elements.statusBadge = {
      type: "badge",
      props: {
        value: pollingEnabled ? "监听中" : "已暂停",
        tone: pollingEnabled ? "accent" : "warn",
      },
    };
    elements.statusDesc = {
      type: "text",
      props: {
        value: pollingEnabled
          ? "在 Open Artifacts 页面写批注并点「发送给助手」，会自动唤醒对应线程。"
          : "当前已暂停接收页面批注，点击上方「恢复监听」重新开启。",
        size: "small",
        tone: "dim",
      },
    };
    elements.metricsGrid = {
      type: "grid",
      props: { columns: 2, gap: 12, minItemWidth: 110 },
      children: ["statBindings", "statForwarded"],
    };
    elements.statBindings = {
      type: "stat",
      props: { label: "已联动页面", value: cachedBindings.length, unit: "个", appearance: "plain" },
    };
    elements.statForwarded = {
      type: "stat",
      props: { label: "已转发批注", value: forwardedCount, unit: "条", appearance: "plain" },
    };
    if (lastEventSummary) {
      elements.lastEventNote = {
        type: "text",
        props: { value: `最近一次：${lastEventSummary}`, size: "small", tone: "dim" },
      };
    }

    const listChildren = [];
    if (cachedBindings.length === 0) {
      elements.emptyHint = {
        type: "text",
        props: {
          value: "还没有联动中的页面。在任意线程里让助手用 Open Artifacts 生成页面后，会自动出现在这里。",
          size: "small",
          tone: "dim",
        },
      };
      listChildren.push("emptyHint");
    } else {
      cachedBindings.slice(0, 8).forEach((item, idx) => {
        const meta = artifactMeta.get(item.bindingKey);
        const title = meta?.title || item.label || shortArtifactId(item.bindingKey);
        const typeLabel = meta?.type || "页面";
        const viewUrl = meta?.viewUrl || (typeof item.metadata?.viewUrl === "string" ? item.metadata.viewUrl : "");
        const issueId = item.target?.kind === "thread" ? item.target.issueId : "";
        const threadInfo = issueId ? threadMeta.get(issueId) : null;
        const targetText = issueId
          ? `${threadInfo?.title || issueId}（${formatThreadState(threadInfo?.state)}）`
          : `编排器（${item.target?.projectId ?? "全局"}）`;

        const rowId = `item_${idx}`;
        const rowChildren = [];
        if (viewUrl) {
          const copyBtnId = `copy_${idx}`;
          elements[copyBtnId] = {
            type: "button",
            props: {
              label: "复制链接",
              action: { type: "copy", payload: { text: viewUrl } },
            },
          };
          rowChildren.push(copyBtnId);
        }
        elements[rowId] = {
          type: "dataRow",
          props: {
            leading: typeLabel,
            label: title,
            detail: `关联线程：${targetText}`,
          },
          ...(rowChildren.length > 0 ? { children: rowChildren } : {}),
        };
        listChildren.push(rowId);
      });
    }

    elements.listCard = {
      type: "card",
      props: { title: "已联动页面" },
      children: listChildren,
    };

    elements.root = {
      type: "column",
      props: { gap: 12 },
      children: rootChildren,
    };

    return { root: "root", elements };
  }

  function renderPane() {
    const actions = [
      { id: "refresh", label: "刷新", kind: "button", tone: "secondary" },
      { id: "toggle-poll", label: pollingEnabled ? "暂停监听" : "恢复监听", kind: "button", tone: "ghost" },
    ];
    for (const item of cachedBindings.slice(0, 3)) {
      const meta = artifactMeta.get(item.bindingKey);
      const label = meta?.title || item.label || shortArtifactId(item.bindingKey);
      actions.push({
        id: `open:${item.bindingKey}`,
        label: `打开「${label}」`,
        kind: "button",
        tone: "primary",
      });
    }
    if (cachedBindings.length > 0) {
      actions.push({ id: "clear-bindings", label: "清空绑定", kind: "button", tone: "ghost" });
    }

    $.ui.panel(PANEL_ID, {
      scope: null,
      site: "pane",
      title: "Open Artifacts",
      icon: "layers",
      spec: buildPaneSpec(),
      actions,
    });
  }

  async function refreshPane() {
    await Promise.all([fetchBindings(), refreshMetadata()]);
    renderPane();
  }

  function parseArtifactMetaFromText(text) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed.url === "string" && parsed.url.startsWith("open-artifacts://artifact/")) {
        return {
          url: parsed.url,
          title: typeof parsed.title === "string" ? parsed.title.trim() : "",
          type: typeof parsed.type === "string" ? parsed.type : (typeof parsed.type_id === "string" ? parsed.type_id : ""),
          viewUrl: typeof parsed.view_url === "string" ? parsed.view_url : "",
        };
      }
    } catch {
      // non-JSON output
    }
    return null;
  }

  async function bindArtifact(artifactUrl, issueId, meta) {
    if (meta && (meta.title || meta.viewUrl)) {
      artifactMeta.set(artifactUrl, {
        title: meta.title || artifactMeta.get(artifactUrl)?.title || shortArtifactId(artifactUrl),
        type: meta.type || artifactMeta.get(artifactUrl)?.type || "页面",
        viewUrl: meta.viewUrl || artifactMeta.get(artifactUrl)?.viewUrl || "",
      });
    }
    if (boundCache.get(artifactUrl) === issueId) {
      renderPane();
      return;
    }
    boundCache.set(artifactUrl, issueId);
    try {
      await $.http.fetch(`${BRIDGE_BASE}/inbound/bindings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bindingKey: artifactUrl,
          target: { threadId: issueId },
          source: "open-artifacts",
          ...(meta?.title ? { label: meta.title } : {}),
          ...(meta?.viewUrl ? { metadata: { viewUrl: meta.viewUrl } } : {}),
        }),
        timeoutMs: 5000,
      });
      await $.storage.set(null, "lastThreadId", issueId);
      await refreshPane();
    } catch {
      boundCache.delete(artifactUrl);
    }
  }

  // 1) Auto-bind Open Artifacts URLs seen in thread tool results.
  on("tool.result", async (e, next) => {
    const res = await next(e);
    if (e.scope && e.scope.kind === "thread" && e.scope.issueId) {
      await saveScope(e.scope);
      const text = typeof res?.outputText === "string" ? res.outputText : e.outputText;
      if (typeof text === "string" && text.includes("open-artifacts://artifact/")) {
        const parsedMeta = parseArtifactMetaFromText(text);
        const matches = text.match(ARTIFACT_URL_RE);
        if (matches) {
          for (const url of new Set(matches)) {
            await bindArtifact(url, e.scope.issueId, parsedMeta && parsedMeta.url === url ? parsedMeta : undefined);
          }
        }
      }
    }
    return res;
  });

  // 2) Flexible inbound.event hook: fallback to last active Open Artifacts thread if unbound.
  on("inbound.event", { source: "open-artifacts" }, async (e, next) => {
    if (e.target) return next(e);
    try {
      const stored = await $.storage.get(null, "lastThreadId");
      const fallbackThreadId = typeof stored?.value === "string" ? stored.value : "";
      if (fallbackThreadId) {
        return next({
          ...e,
          target: { kind: "thread", issueId: fallbackThreadId },
        });
      }
    } catch {
      // ignore
    }
    return next(e);
  });

  // 3) Interactive right-sidebar pane actions.
  on("ui.action", { panel: PANEL_ID }, async (e) => {
    if (e.actionId === "refresh") {
      await refreshPane();
      return { handled: true, message: `已刷新（${cachedBindings.length} 个联动页面）。` };
    }
    if (e.actionId === "toggle-poll") {
      pollingEnabled = !pollingEnabled;
      renderPane();
      return { handled: true, message: pollingEnabled ? "已恢复监听 Open Artifacts。" : "已暂停监听 Open Artifacts。" };
    }
    if (e.actionId.startsWith("open:")) {
      const key = e.actionId.slice("open:".length);
      const scope = await resolvePollScope();
      if (!scope) return { handled: true, error: "当前没有可用的项目作用域。" };
      const execRes = await $.process.exec(
        scope,
        "node",
        [OPEN_ARTIFACTS_CLI, "open", key, "--browser"],
        { timeoutMs: 10000 },
      );
      if (execRes.exitCode !== 0) {
        return { handled: true, error: `打开失败：${(execRes.stderr || execRes.stdout || "未知错误").slice(0, 120)}` };
      }
      return { handled: true, message: "已在浏览器中打开页面。" };
    }
    if (e.actionId === "clear-bindings") {
      for (const item of [...cachedBindings]) {
        await $.http.fetch(`${BRIDGE_BASE}/inbound/bindings?bindingKey=${encodeURIComponent(item.bindingKey)}`, {
          method: "DELETE",
          timeoutMs: 5000,
        });
      }
      await refreshPane();
      return { handled: true, message: "已清空所有 Open Artifacts 绑定。" };
    }
    return { handled: false, error: `未知动作：${e.actionId}` };
  });

  // 4) Background segmented long-poll against Open Artifacts daemon CLI.
  const stopPolling = $.clock.every(2000, async () => {
    if (!pollingEnabled) return;
    const scope = await resolvePollScope();
    if (!scope) return;
    const execRes = await $.process.exec(
      scope,
      "node",
      [OPEN_ARTIFACTS_CLI, "wait", "--timeout", "15000"],
      { timeoutMs: 25000 },
    );
    if (execRes.exitCode !== 0 || !execRes.stdout) return;
    let parsed;
    try {
      parsed = JSON.parse(execRes.stdout);
    } catch {
      return;
    }
    const messages = Array.isArray(parsed?.messages) ? parsed.messages : [];
    for (const raw of messages) {
      const text = typeof raw === "string" ? raw.trim() : "";
      if (!text) continue;
      const urlMatch = text.match(ARTIFACT_URL_RE);
      const artifactUrl = urlMatch ? urlMatch[0] : undefined;
      const isEditRequest = text.includes("[Artifact edit request sent to agent]");
      const eventId = extractEventId(text);
      const postRes = await $.http.fetch(`${BRIDGE_BASE}/inbound/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId,
          source: "open-artifacts",
          kind: isEditRequest ? "edit_request" : "comment",
          ...(artifactUrl ? { bindingKey: artifactUrl } : {}),
          text,
          metadata: {
            ...(artifactUrl ? { artifactUrl } : {}),
            receivedAt: $.clock.now(),
          },
        }),
        timeoutMs: 10000,
      });
      if (postRes.ok) {
        forwardedCount += 1;
        const meta = artifactUrl ? artifactMeta.get(artifactUrl) : null;
        const name = meta?.title || (artifactUrl ? shortArtifactId(artifactUrl) : eventId);
        lastEventSummary = `${isEditRequest ? "页面修改请求" : "页面批注"} · ${name}`;
        renderPane();
        $.ui.toast({
          level: "info",
          text: isEditRequest
            ? `收到「${name}」的修改请求，已唤醒对应线程。`
            : `收到「${name}」的页面批注，已唤醒对应线程。`,
        });
      }
    }
  });

  // Initial pane render + load existing bindings and readable titles.
  renderPane();
  $.clock.after(100, () => refreshPane());

  return () => {
    stopPolling();
    $.ui.panel(PANEL_ID, { scope: null, site: "pane", text: null });
  };
}
