// Single-file apiVersion 3 Mod: Prompt Cache Control
// - Tracks per-step cacheRead / cacheWrite / input via `model.response`
// - Runs a 5s `$.clock.every` countdown for the prompt cache TTL window (5m / 1h)
// - Publishes live status strip in `composer.above` + interactive `pane` sidebar

const STORAGE_KEY = "cache_state";
const MAX_HISTORY = 20;
const TTL_OPTIONS = {
  "300s (5分钟)": 300_000,
  "3600s (1小时)": 3_600_000,
};
const DEFAULT_TTL_LABEL = "300s (5分钟)";

function formatTokens(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatRemaining(ms) {
  if (ms <= 0) return "已冷却";
  const sec = Math.ceil(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

function computeSummary(state, now) {
  const steps = Array.isArray(state.steps) ? state.steps : [];
  let totalInput = 0;
  let totalCacheRead = 0;
  let totalCacheWrite = 0;
  let totalCost = 0;
  for (const s of steps) {
    totalInput += s.input || 0;
    totalCacheRead += s.cacheRead || 0;
    totalCacheWrite += s.cacheWrite || 0;
    totalCost += s.costTotal || 0;
  }
  const promptTotal = totalInput + totalCacheRead;
  const hitRate = promptTotal > 0 ? Math.round((totalCacheRead / promptTotal) * 100) : 0;
  const ttlLabel = TTL_OPTIONS[state.ttlLabel] ? state.ttlLabel : DEFAULT_TTL_LABEL;
  const ttlMs = TTL_OPTIONS[ttlLabel];
  const lastAt = typeof state.lastResponseAt === "number" ? state.lastResponseAt : 0;
  const remainingMs = lastAt > 0 ? Math.max(0, lastAt + ttlMs - now) : 0;
  const warm = remainingMs > 0;
  const expiring = warm && remainingMs <= 60_000;
  return {
    steps,
    totalInput,
    totalCacheRead,
    totalCacheWrite,
    totalCost,
    hitRate,
    ttlLabel,
    ttlMs,
    remainingMs,
    warm,
    expiring,
  };
}

function buildStatus(summary) {
  if (summary.steps.length === 0) return null;
  const remain = formatRemaining(summary.remainingMs);
  if (!summary.warm) {
    return {
      text: `⚪ 缓存已冷却 · 累计命中 ${summary.hitRate}%（读 ${formatTokens(summary.totalCacheRead)}）`,
      tone: "neutral",
    };
  }
  if (summary.expiring) {
    return {
      text: `🟠 缓存即将过期（${remain}）· 命中 ${summary.hitRate}% · 已复用 ${formatTokens(summary.totalCacheRead)} tok`,
      tone: "warn",
    };
  }
  return {
    text: `🟢 缓存热 · 剩 ${remain} · 命中 ${summary.hitRate}% · 已复用 ${formatTokens(summary.totalCacheRead)} tok`,
    tone: "info",
  };
}

function toTableRow(values) {
  return { cells: values.map((value) => ({ value: String(value ?? "") })) };
}

function buildPaneSpec(summary) {
  const rows = [...summary.steps].reverse().slice(0, 15).map((s) => {
    const denom = (s.input || 0) + (s.cacheRead || 0);
    const rate = denom > 0 ? `${Math.round(((s.cacheRead || 0) / denom) * 100)}%` : "0%";
    return toTableRow([
      s.model || "-",
      formatTokens(s.input || 0),
      formatTokens(s.cacheRead || 0),
      formatTokens(s.cacheWrite || 0),
      rate,
    ]);
  });
  return {
    root: "root",
    elements: {
      root: { type: "column", props: { gap: 12 }, children: ["stats", "table"] },
      stats: { type: "grid", props: { minItemWidth: 105, gap: 8 }, children: ["s_ttl", "s_rate", "s_read", "s_write"] },
      s_ttl: {
        type: "stat",
        props: {
          label: "缓存窗口",
          value: summary.warm ? formatRemaining(summary.remainingMs) : "已冷却",
          appearance: "plain",
        },
      },
      s_rate: { type: "stat", props: { label: "累计命中率", value: `${summary.hitRate}%`, appearance: "plain" } },
      s_read: { type: "stat", props: { label: "缓存读取", value: formatTokens(summary.totalCacheRead), appearance: "plain" } },
      s_write: { type: "stat", props: { label: "缓存写入", value: formatTokens(summary.totalCacheWrite), appearance: "plain" } },
      table: {
        type: "table",
        props: {
          columns: ["模型", "新输入", "缓存读", "缓存写", "命中率"],
          rows: rows.length > 0 ? rows : [toTableRow(["-", "0", "0", "0", "0%"])],
        },
      },
    },
  };
}

export function register(on, $) {
  const activeScopes = new Map();

  const scopeKey = (scope) => `${scope.projectId ?? "global"}:${scope.conversationId || ""}`;

  const renderScope = (scope, state) => {
    const summary = computeSummary(state, $.clock.now());
    const status = buildStatus(summary);
    $.ui.status("composer.above", {
      scope,
      key: "prompt-cache",
      text: status ? status.text : null,
      tone: status ? status.tone : "neutral",
    });
    if (summary.steps.length === 0) {
      $.ui.panel("cache", { scope, site: "pane", text: null });
      return summary;
    }
    $.ui.panel("cache", {
      scope,
      site: "pane",
      title: "缓存控制",
      icon: "zap",
      spec: buildPaneSpec(summary),
      actions: [
        {
          id: "ttl",
          label: "TTL 窗口",
          kind: "select",
          options: Object.keys(TTL_OPTIONS),
          value: summary.ttlLabel,
        },
        { id: "reset", label: "重置统计", kind: "button", tone: "secondary" },
      ],
    });
    return summary;
  };

  const resetScope = (scope) => {
    activeScopes.delete(scopeKey(scope));
    $.storage.delete(scope, STORAGE_KEY);
    $.ui.status("composer.above", { scope, key: "prompt-cache", text: null });
    $.ui.panel("cache", { scope, site: "pane", text: null });
    $.ui.toast({ scope, level: "info", text: "缓存控制统计已重置。" });
  };

  $.clock.every(5_000, () => {
    for (const [key, entry] of activeScopes.entries()) {
      const summary = renderScope(entry.scope, entry.state);
      if (!summary.warm) {
        activeScopes.delete(key);
      }
    }
  });

  on("model.response", async (event, next) => {
    const res = await next(event);
    const existing = $.storage.get(event.scope, STORAGE_KEY);
    const prev = existing.found && existing.value && typeof existing.value === "object"
      ? existing.value
      : { ttlLabel: DEFAULT_TTL_LABEL, steps: [], lastResponseAt: 0 };
    const nextSteps = [
      ...(Array.isArray(prev.steps) ? prev.steps : []),
      {
        provider: event.provider,
        model: event.model,
        input: event.usage.input,
        output: event.usage.output,
        cacheRead: event.usage.cacheRead,
        cacheWrite: event.usage.cacheWrite,
        costTotal: event.usage.cost.total,
        timestamp: event.timestamp,
      },
    ].slice(-MAX_HISTORY);
    const nextState = {
      ttlLabel: prev.ttlLabel || DEFAULT_TTL_LABEL,
      lastResponseAt: $.clock.now(),
      steps: nextSteps,
    };
    $.storage.set(event.scope, STORAGE_KEY, nextState);
    activeScopes.set(scopeKey(event.scope), { scope: event.scope, state: nextState });
    renderScope(event.scope, nextState);
    return res;
  });

  on("ui.action", { panel: "cache" }, (event) => {
    if (event.actionId === "reset") {
      resetScope(event.scope);
      return { handled: true };
    }
    if (event.actionId === "ttl" && typeof event.value === "string" && TTL_OPTIONS[event.value]) {
      const existing = $.storage.get(event.scope, STORAGE_KEY);
      const prev = existing.found && existing.value && typeof existing.value === "object"
        ? existing.value
        : { steps: [], lastResponseAt: 0 };
      const nextState = { ...prev, ttlLabel: event.value };
      $.storage.set(event.scope, STORAGE_KEY, nextState);
      activeScopes.set(scopeKey(event.scope), { scope: event.scope, state: nextState });
      renderScope(event.scope, nextState);
      $.ui.toast({ scope: event.scope, level: "info", text: `缓存窗口已切换为 ${event.value}` });
      return { handled: true };
    }
    return { handled: false, error: `未知操作：${event.actionId}` };
  });

  on("command.invoke", { command: "reset" }, (event) => {
    resetScope(event.scope);
    return { handled: true, output: { reset: true } };
  });

  on("command.invoke", { command: "status" }, (event) => {
    const existing = $.storage.get(event.scope, STORAGE_KEY);
    const state = existing.found && existing.value && typeof existing.value === "object"
      ? existing.value
      : { ttlLabel: DEFAULT_TTL_LABEL, steps: [], lastResponseAt: 0 };
    const summary = renderScope(event.scope, state);
    $.ui.toast({
      scope: event.scope,
      level: "info",
      text: `缓存命中 ${summary.hitRate}% · 剩余 ${formatRemaining(summary.remainingMs)}（窗口 ${summary.ttlLabel}）`,
    });
    return {
      handled: true,
      output: {
        hitRate: summary.hitRate,
        remainingMs: summary.remainingMs,
        ttlLabel: summary.ttlLabel,
        totalCacheRead: summary.totalCacheRead,
        totalCacheWrite: summary.totalCacheWrite,
      },
    };
  });
}
