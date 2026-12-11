// Bridge-side v3 middleware Mod:
// Reminds (never blocks) the model when the exact same tool + arguments are
// called repeatedly within one turn (thresholds 3, 5, 8). Transparent to
// nested Code Mode calls and bookkeeping/UI tools.

const THRESHOLDS = [3, 5, 8];
const PREVIEW_CHARS = 500;
const EXCLUDED_TOOLS = new Set([
  "update_goal",
  "update_todos",
  "add_todo",
  "complete_todo",
  "update_todo",
  "ask_user",
  "render_ui",
]);

function canonicalJson(value) {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

export function register(on) {
  // Per-conversation repeat chain: { key: string | null, count: number, fired: Set<number> }
  const chains = new Map();

  on("tool.result", async (e, next) => {
    if (e.nested || EXCLUDED_TOOLS.has(e.tool)) return next();

    const convId = e.scope.conversationId;
    const key = `${e.tool}(${canonicalJson(e.arguments ?? {})})`;
    let chain = chains.get(convId);
    if (!chain || chain.key !== key) {
      chain = { key, count: 1, fired: new Set() };
      chains.set(convId, chain);
      return next();
    }

    chain.count += 1;
    const hit = THRESHOLDS.find((threshold) => chain.count === threshold && !chain.fired.has(threshold));
    if (hit === undefined) return next();

    chain.fired.add(hit);
    const preview = canonicalJson(e.arguments ?? {}).slice(0, PREVIEW_CHARS);
    const message = hit > THRESHOLDS[0]
      ? `重复工具提醒：${e.tool} 已连续第 ${chain.count} 次以相同参数调用（阈值 ${hit}）。若在轮询请说明等待条件；若无效请换方法。参数预览：${preview}`
      : `重复工具提醒：${e.tool} 已连续第 ${chain.count} 次以相同参数调用。确认这是有意为之（如轮询），否则请调整方式。`;

    return next({
      ...e,
      diagnostics: [
        ...e.diagnostics,
        { severity: "warn", code: "repeat_guard", message },
      ],
    });
  });

  on("turn.settled", async (e, next) => {
    chains.delete(e.scope.conversationId);
    return next();
  });

  return () => {
    chains.clear();
  };
}
