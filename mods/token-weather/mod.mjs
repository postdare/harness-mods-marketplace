// Single-file apiVersion 3 Mod (ZERO browser JS required):
// - Observes every LLM step via `model.response`
// - Publishes a live weather badge to `toolbar.status`
// - Publishes an interactive right-sidebar `pane` tab using Harness's native
//   `ui-spec` (stat cards + step table) and declarative `actions` buttons
// - Handles reset via BOTH sidebar button (`ui.action`) and slash command (`command.invoke`)

const MAX_STEPS = 40;
const STORAGE_KEY = "steps";

function formatCompactTokens(count) {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

function summarize(steps) {
  let input = 0;
  let output = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let totalTokens = 0;
  let costTotal = 0;
  for (const step of steps) {
    input += step.input || 0;
    output += step.output || 0;
    cacheRead += step.cacheRead || 0;
    cacheWrite += step.cacheWrite || 0;
    totalTokens += step.totalTokens || 0;
    costTotal += step.costTotal || 0;
  }
  const promptTotal = input + cacheRead;
  const cacheRate = promptTotal > 0 ? Math.round((cacheRead / promptTotal) * 100) : 0;
  return { count: steps.length, input, output, cacheRead, cacheWrite, totalTokens, costTotal, cacheRate };
}

function weatherBadge(summary) {
  const icon = summary.cacheRate >= 70 ? "☀️" : summary.cacheRate >= 30 ? "⛅" : "🌧️";
  const tone = summary.cacheRate >= 70 ? "info" : summary.cacheRate >= 30 ? "neutral" : "warn";
  const cost = summary.costTotal > 0 ? ` · $${summary.costTotal.toFixed(4)}` : "";
  return {
    text: `${icon} 缓存 ${summary.cacheRate}% · ${formatCompactTokens(summary.totalTokens)} tok (${summary.count}步)${cost}`,
    tone,
  };
}

function buildPaneSpec(steps, summary) {
  const rows = [...steps].reverse().slice(0, 20).map((s) => ({
    cells: [
      { value: `${s.provider}/${s.model}` },
      { value: String(s.input || 0) },
      { value: String(s.cacheRead || 0) },
      { value: String(s.output || 0) },
      { value: `$${(s.costTotal || 0).toFixed(4)}` },
    ],
  }));
  return {
    root: "root",
    elements: {
      root: { type: "column", props: { gap: 12 }, children: ["stats", "table"] },
      stats: { type: "grid", props: { minItemWidth: 110, gap: 8 }, children: ["s_cache", "s_tokens", "s_cost"] },
      s_cache: { type: "stat", props: { label: "缓存命中率", value: `${summary.cacheRate}%`, appearance: "plain" } },
      s_tokens: { type: "stat", props: { label: "累计 Token", value: formatCompactTokens(summary.totalTokens), appearance: "plain" } },
      s_cost: { type: "stat", props: { label: "估算费用", value: `$${summary.costTotal.toFixed(4)}`, appearance: "plain" } },
      table: {
        type: "table",
        props: {
          columns: ["模型", "输入", "缓存读取", "输出", "费用"],
          rows,
        },
      },
    },
  };
}

export function register(on, $) {
  const publishPane = (scope, steps, summary) => {
    $.ui.panel("weather", {
      scope,
      site: "pane",
      title: "Token 气象台",
      icon: "sun",
      spec: buildPaneSpec(steps, summary),
      actions: [
        { id: "reset", label: "清空统计", kind: "button", tone: "secondary" },
      ],
    });
  };

  const clearStats = (scope) => {
    $.storage.delete(scope, STORAGE_KEY);
    $.ui.status("toolbar.status", { scope, key: "weather", text: null });
    $.ui.panel("weather", { scope, site: "pane", text: null });
    $.ui.toast({ scope, level: "info", text: "Token 气象台统计已清空。" });
  };

  on("model.response", async (event, next) => {
    const res = await next(event);
    const existing = $.storage.get(event.scope, STORAGE_KEY);
    const prevSteps = Array.isArray(existing.value) ? existing.value : [];
    const nextSteps = [
      ...prevSteps,
      {
        provider: event.provider,
        model: event.model,
        stopReason: event.stopReason,
        input: event.usage.input,
        output: event.usage.output,
        cacheRead: event.usage.cacheRead,
        cacheWrite: event.usage.cacheWrite,
        totalTokens: event.usage.totalTokens,
        costTotal: event.usage.cost.total,
        toolCallCount: event.toolCallCount,
        timestamp: event.timestamp,
      },
    ].slice(-MAX_STEPS);

    $.storage.set(event.scope, STORAGE_KEY, nextSteps);
    const summary = summarize(nextSteps);
    const badge = weatherBadge(summary);
    $.ui.status("toolbar.status", {
      scope: event.scope,
      key: "weather",
      text: badge.text,
      tone: badge.tone,
    });
    publishPane(event.scope, nextSteps, summary);
    return res;
  });

  on("ui.action", { panel: "weather", action: "reset" }, (event) => {
    clearStats(event.scope);
    return { handled: true };
  });

  on("command.invoke", { command: "reset" }, (event) => {
    clearStats(event.scope);
    return { handled: true, output: { reset: true } };
  });
}
