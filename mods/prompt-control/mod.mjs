// 提示词开关台 — Bridge 侧：只负责按配置注入/移除提示词，不带任何 UI。
// UI 在 ui.js（浏览器侧 resource.tab 常驻标签页），两端通过 $.storage 的 config key 对齐。
//
// 全开 = 保留宿主原文；全关 = 本次请求不发送 system 消息（工具随之消失），只剩对话消息。
// 配置结构：{ thread: {...}, orchestrator: {...}, extra: [] }，与 ui.js 共用。
// 改入口会变指纹，需要重新信任。

const STORAGE_KEY = "config";
const CORE_SLOTS = ["core.thread", "core.orchestrator"];
const HOST_SLOTS = [
  "host.harness-thread-workspace",
  "host.harness-repo-instructions",
  "host.harness-tools",
  "host.harness-skills",
  "host.harness-web-tools",
  "host.harness-browser",
  "host.harness-connectors",
  "host.harness-memory-bootstrap",
  "host.harness-memory-tools",
  "host.harness-goal-todo-protection",
  "host.harness-orchestrator-scope",
  "host.harness-history-recovery",
  "host.harness-images",
  "host.codemode",
];
const DYNAMIC_SLOT = /^(?:tools|skills)\.[A-Za-z0-9_:.\/-]{1,192}$/;

const sideConfig = () => ({ allOff: false, slots: {}, append: "" });
const newConfig = () => ({ thread: sideConfig(), orchestrator: sideConfig(), extra: [] });

function normalizeSide(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return sideConfig();
  const slots = {};
  for (const [slot, value] of Object.entries(raw.slots ?? {})) {
    if (value?.mode === "off") slots[slot] = { mode: "off" };
    else if (value?.mode === "replace" && typeof value.text === "string")
      slots[slot] = { mode: "replace", text: value.text };
  }
  return { allOff: raw.allOff === true, slots, append: typeof raw.append === "string" ? raw.append : "" };
}

/** New {thread,orchestrator,extra} or legacy flat config (applied to both sides). */
function normalizeConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return newConfig();
  const extra = [
    ...new Set(
      (Array.isArray(raw.extra) ? raw.extra : []).filter((s) => typeof s === "string" && DYNAMIC_SLOT.test(s)),
    ),
  ];
  if (raw.thread && raw.orchestrator) {
    return { thread: normalizeSide(raw.thread), orchestrator: normalizeSide(raw.orchestrator), extra };
  }
  const legacy = normalizeSide(raw);
  return {
    thread: { ...legacy, slots: { ...legacy.slots } },
    orchestrator: { ...legacy, slots: { ...legacy.slots } },
    extra,
  };
}

function resolveSlot(side, slot) {
  if (side.allOff) return { variantId: "all-off", arm: "all-off", text: "" };
  const value = side.slots[slot];
  if (!value) return undefined;
  if (value.mode === "off") return { variantId: "off", arm: "off", text: "" };
  if (value.mode === "replace") return { variantId: "replace", arm: "replace", text: value.text };
  return undefined;
}

export function register(on, $) {
  const readConfig = (scope) => {
    const result = $.storage.get(scope, STORAGE_KEY);
    return result.found ? normalizeConfig(result.value) : newConfig();
  };
  const kindSide = (scope) => (scope?.kind === "orchestrator" ? "orchestrator" : "thread");

  // Dynamic description slots are registered once at load from the global allowlist.
  let registeredExtra = [];
  try {
    registeredExtra = readConfig(null).extra.slice(0, 4);
  } catch {
    /* none */
  }

  const renderFor =
    (slot) =>
    ({ scope }) =>
      resolveSlot(readConfig(scope)[kindSide(scope)], slot);
  for (const slot of CORE_SLOTS) $.prompt.core(slot, renderFor(slot));
  for (const slot of HOST_SLOTS) $.prompt.variant(slot, renderFor(slot));
  for (const slot of registeredExtra) $.prompt.variant(slot, renderFor(slot));

  // 全关时连 system 一起移除：对应的 kind 决定用哪个子配置。
  $.prompt.empty(({ scope }) => readConfig(scope)[kindSide(scope)].allOff);
  $.prompt.section("prompt-control-append", ({ scope }) => {
    const side = readConfig(scope)[kindSide(scope)];
    return !side.allOff && side.append.trim() ? side.append : undefined;
  });

  // Only explicitly armed conversations retain a system prompt, and only in memory.
  const samples = new Map();
  const running = new Set();
  const scopeKey = (scope) => JSON.stringify([scope.projectId, scope.kind, scope.issueId]);
  const textOf = (content) =>
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .map((part) => (typeof part?.text === "string" ? part.text : ""))
            .filter(Boolean)
            .join("\n")
        : "";
  function sampleFor(scope) {
    const key = scopeKey(scope);
    const recording = samples.get(key);
    if (recording && recording.until <= $.clock.now()) {
      samples.delete(key);
      return null;
    }
    return recording;
  }
  function remove(key) {
    samples.get(key)?.cancel();
    samples.delete(key);
  }
  on("turn.start", (event, next) => {
    const sample = sampleFor(event.scope);
    if (sample?.state === "armed") {
      sample.state = "recording";
      sample.start = $.clock.now();
      sample.turn = event.turnId;
    }
    return next();
  });
  on("model.request", async (event, next) => {
    const sample = sampleFor(event.scope);
    if (sample?.state !== "recording") return next();
    const result = await next();
    const payload = result.payload || {};
    const messages = Array.isArray(payload.messages)
      ? payload.messages
      : Array.isArray(payload.input)
        ? payload.input
        : [];
    const system = [
      textOf(payload.system),
      textOf(payload.instructions),
      ...messages.filter((m) => m?.role === "system" || m?.role === "developer").map((m) => textOf(m.content)),
    ]
      .filter(Boolean)
      .join("\n");
    const tools = Array.isArray(payload.tools) ? payload.tools : [];
    const bytes = utf8Bytes(system);
    if (!sample.requests) {
      sample.system = bytes <= 65536 ? system : null;
      sample.bytes = bytes;
      sample.model = event.model;
      sample.provider = event.provider;
      sample.tools = tools.length;
      sample.toolBytes = utf8Bytes(JSON.stringify(tools));
      sample.protocol = event.api;
    } else if (system !== sample.system || event.model !== sample.model || tools.length !== sample.tools)
      sample.changed = true;
    sample.requests++;
    return result;
  });
  on("model.response", (e, next) => {
    const sample = sampleFor(e.scope);
    if (sample?.state === "recording") {
      sample.responses++;
      sample.calls += e.toolCallCount;
      for (const key of ["input", "output", "cacheRead", "cacheWrite", "totalTokens"])
        sample[key] += e.usage[key] || 0;
      sample.cost += e.usage.cost?.total || 0;
    }
    return next();
  });
  function finish(e, state) {
    const sample = sampleFor(e.scope);
    if (sample?.state === "recording") {
      sample.elapsed = $.clock.now() - sample.start;
      sample.state = state;
    }
  }
  on("turn.settled", (e, next) => {
    finish(e, "done");
    return next();
  });
  on("turn.failed", (e, next) => {
    finish(e, "failed");
    return next();
  });

  on("command.invoke", async (e, next) => {
    if (e.modId !== "postdare/prompt-control") return next();
    const { scope, commandId: id } = e;
    const key = scopeKey(scope);
    if (!scope.projectId) return { handled: true, error: "请先选择项目" };
    try {
      if (id === "arm") {
        remove(key);
        const cancel = $.clock.after(600000, () => samples.delete(key));
        samples.set(key, {
          cancel,
          state: "armed",
          until: $.clock.now() + 600000,
          requests: 0,
          responses: 0,
          calls: 0,
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: 0,
        });
      }
      if (id === "clear") remove(key);
      if (["arm", "clear", "sample"].includes(id)) {
        const { cancel, ...output } = sampleFor(scope) || { state: "idle" };
        return { handled: true, output };
      }
      if (id === "models") {
        const { models } = await $.host.introspect(scope);
        return {
          handled: true,
          output: {
            current: models[scope.kind],
            choices: models.available.map(({ providerId, modelId }) => ({ providerId, modelId })),
          },
        };
      }
      if (id !== "trial") return next();
      const { system, task, model } = JSON.parse(e.argumentText);
      if (
        typeof system !== "string" ||
        utf8Bytes(system) > 65536 ||
        typeof task !== "string" ||
        !task.trim() ||
        utf8Bytes(task) > 8192
      )
        throw new Error("提示词上限 64 KiB，题目上限 8 KiB");
      if (typeof model?.providerId !== "string" || typeof model.modelId !== "string" || !model.modelId.trim())
        throw new Error("请指定模型");
      if (running.has(scope.projectId)) throw new Error("当前项目已有评测请求");
      running.add(scope.projectId);
      try {
        const start = $.clock.now();
        const result = await $.model.complete({
          scope,
          system,
          prompt: task,
          model,
          maxTokens: 1536,
          timeoutMs: 60000,
        });
        return { handled: true, output: { ...result, elapsed: $.clock.now() - start } };
      } finally {
        running.delete(scope.projectId);
      }
    } catch (error) {
      return { handled: true, error: error.message || "评测失败" };
    }
  });
  return () => {
    for (const key of samples.keys()) remove(key);
  };
}

function utf8Bytes(text) {
  let bytes = 0;
  for (const ch of text) {
    const point = ch.codePointAt(0);
    bytes += point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4;
  }
  return bytes;
}
