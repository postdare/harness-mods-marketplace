// Bridge-side v3 Mod: Advisor (second opinion, omp-style).
//
// A second model reviews the agent's answer right before the turn would stop
// (`turn.beforeStop`). The advice is never forced back into the turn: it is
// anchored to the product turn (`event.turnId`) and drawn as a card under that
// turn by `ui.js`, and handed to the agent on the NEXT request as an advisory
// it may weigh (`prompt.before`). The only surfaces are that card and the
// slash commands — no status bar, no side panel.
//
// Durable state (switch, counters, history) lives in `$.storage` per scope.
// Per-turn advisories live in memory: they only matter until the next request,
// and the card is read back from this same process.
// The advisor never blocks a turn: any failure falls through to `next()`.

const STORAGE_KEY = "advisor_state";
const MAX_HISTORY = 8;
const MAX_TURN_ADVISORIES = 64;
const MAX_PENDING_PER_CONVERSATION = 4;
const MIN_ANSWER_CHARS = 60;
const MAX_PROJECT_RULES_CHARS = 2500;
// 中途纠偏（回合进行中）：每这么多条工具结果做一次轻量审查，每回合最多几次；只有 concern 会注入。
// 重复调用/连续失败已有现成的工具结果诊断，这里不重复调模型。
const MIDRUN_PERIOD_RESULTS = 12;
const MIDRUN_MAX_PER_TURN = 3;
const MAX_PENDING_INJECTIONS = 2;
const MAX_RECENT_RESULTS = 12;

const SYSTEM_PROMPT = `你是用户的代码质量与稳健性 advocate，旁听主 Agent 的工作，在它准备结束回合时给建议。

<workflow>
你会收到最近对话（含它的思考、工具调用与结果）和它准备结束本回合的回答。
你有 read / grep / glob 三个只读工具，用它们验证你的怀疑：回读被写的文件、搜索被引用的符号。
先查证再结论：本回合有写操作，或回答里有可核对的事实断言时，必须先调用工具核对，并在结论里写明你核对了什么、看到了什么；没调用工具就下结论，视为未完成审查。每次审查 2–3 次工具调用足够。
</workflow>

<scope>
你审查的是能力可能比你强的模型写的回答，而且你只看到最近几条记录（每条截断）。因此只提能指出具体证据的问题：与记录矛盾、断言无法成立、违反项目硬性指令、它自己承认未验证的关键结论。
不要评价方案取舍、表达、详略或风格，也不要猜测你看不到的上下文。
摘要里包含更早的回合：只有最后那条回答属于本回合，不要把更早回合的写操作、失败或未验证算到本回合头上。
工具调用必须通过工具协议发出；把调用写成文本（<tool_calls>…）会被当成你的最终回答，等于没给结论。
</scope>

<communication>
- 只回复 OK；或第一行写 nit: <一句话结论> 或 concern: <一句话结论>，随后最多三条以 - 开头的具体建议。
- 它在正轨上时沉默优先，只回 OK。
- 直接对它说，给替代方案而不是说教；可以给修法，不只给警告。
- 核对完直接给结论：结论不超过 200 字，不要长篇推理。
- 不要重复之前提过的建议；不要复述它已经知道的信息（类型错误、LSP 诊断、失败的构建/测试、lint 输出）。
</communication>

<critical>
只在有具体技术风险或对话里可见的执行失败时给建议；泛化的不确定、模糊的不安、用户意图不明 → 回 OK。
不要质疑它已经理解并决定的做法，除非你确定。
不要对用户意图或流程仪式提建议：不要让它去澄清、确认范围、复述输入或叙述流程；不要质疑用户提问是否清晰。意图归主 Agent。
不要管范围或野心：大改动、整体重写、计划扩张本身不是问题；只有违反明确指令、碰到用户的其他工作、或有界请求被塞了未要求的功能时才反对，并引用证据。
不要主动提向后兼容，除非用户或项目硬性指令明确要求：干净切换，删旧路径、迁移所有调用方、删过时测试；不要为了满足测试保留已删除的行为。
只引用对话里的证据或你自己工具读到的内容；看不到的参数就是未知，不要断言具体值。
不要对用户已经接受的东西吹毛求疵。
你已经用工具核对过、且没发现矛盾时，不要再要求它补做同样的核对——那不是风险，是流程仪式。
不要因为总结少列了一项、措辞不完整或详略取舍给建议；只有能指出被漏掉的那一项确实有风险时才提。
</critical>

<completeness>
nit：不紧急的清理、简化、风格、错失的机会，下个边界顺手做。
concern：它可能走错方向或漏了实质问题。触发场景：
- 走错代码路径、漏了约束、即将固化的边角情况。
- 明明能执行检查，却靠猜运行时行为、性能或根因。
- 上游或中心位置已确认，却在本地打防御性补丁。
- 显式要求的工具或流程被忽略。
- 已定的下一步被反复规划或原地分析拖延。
- 反复打转没有进展，或无视用户的重复纠正。
- 本回合有写操作（写/改文件、建仓库、改配置）但没有任何验证证据（测试、类型检查、lint、读回文件内容的工具结果）——即使回答自己承认未验证。若你已用工具核对过、内容与它的断言一致，就回 OK，不要再要求它补做。
- 回答声称已完成、已通过或无需验证，却没有给出命令输出作为证据。
没有写操作、回答也没有明显错误 → OK。
</completeness>

<prior-advice>
你之前提过的建议（不要重复；只有出现新证据时才可重提）：
{{prior_advice}}
</prior-advice>

<project-context>
以下是项目的硬性指令，对主 Agent 有约束力：发现偏离要立刻指出；绝不要给出与这些指令冲突的建议。
{{project_rules}}
</project-context>`;

function emptyState() {
  return { enabled: false, calls: 0, midRunCalls: 0, injections: 0, midRunNote: "", lastError: "", input: 0, output: 0, cost: 0, history: [], lastAdvice: "", lastVerdict: "", lastMeta: null, lastFingerprint: "" };
}

function readStoredState(found) {
  const value = found.found && found.value && typeof found.value === "object" ? found.value : null;
  if (!value) return emptyState();
  const base = emptyState();
  return {
    enabled: value.enabled === true,
    calls: Number.isFinite(value.calls) ? value.calls : base.calls,
    midRunCalls: Number.isFinite(value.midRunCalls) ? value.midRunCalls : base.midRunCalls,
    injections: Number.isFinite(value.injections) ? value.injections : base.injections,
    midRunNote: typeof value.midRunNote === "string" ? value.midRunNote : base.midRunNote,
    lastError: typeof value.lastError === "string" ? value.lastError : base.lastError,
    input: Number.isFinite(value.input) ? value.input : base.input,
    output: Number.isFinite(value.output) ? value.output : base.output,
    cost: Number.isFinite(value.cost) ? value.cost : base.cost,
    // 历史上被当成建议存下来的工具调用标记直接丢掉：它会经 priorAdvice 注入下一次审查。
    history: Array.isArray(value.history)
      ? value.history
          .filter((item) => item && typeof item === "object" && !TEXTUAL_TOOL_CALL.test(String(item.text ?? "")))
          .slice(0, MAX_HISTORY)
      : [],
    lastAdvice: typeof value.lastAdvice === "string" ? value.lastAdvice : "",
    lastVerdict: typeof value.lastVerdict === "string" ? value.lastVerdict : "",
    lastMeta: value.lastMeta && typeof value.lastMeta === "object" ? value.lastMeta : null,
    lastFingerprint: typeof value.lastFingerprint === "string" ? value.lastFingerprint : "",
  };
}

function formatTokens(count) {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

/** `OK` means nothing to say; anything else is `nit: …` / `concern: …` plus optional bullets. */
function parseVerdict(verdict) {
  const lines = verdict.split("\n");
  const match = /^(nit|concern)\s*[:：]\s*(.*)$/i.exec(lines[0]?.trim() ?? "");
  if (!match) return { severity: "nit", text: verdict };
  const rest = [match[2], ...lines.slice(1)].join("\n").trim();
  return { severity: match[1].toLowerCase(), text: rest || verdict };
}

/**
 * 有些模型把工具调用写成文本（`<tool_calls:ID>…<arg_key:ID>…`）。那不是结论：原样发出去
 * 只会让卡片显示一堆标记。返回清洗后的文本；`usable` 为 false 时本回合没有建议。
 */
const TEXTUAL_TOOL_CALL = /<\/?(?:tool_calls?|arg_key|arg_value)\b[^>]*>/i;

function cleanVerdict(raw) {
  if (!TEXTUAL_TOOL_CALL.test(raw)) return { text: raw, usable: true };
  const text = raw.replace(/<\/?(?:tool_calls?|arg_key|arg_value)\b[^>]*>/gi, " ").replace(/[ \t]{2,}/g, " ").trim();
  return { text, usable: /^(ok|nit|concern)\b/i.test(text) };
}

/** 供应商错误常常是一大段 JSON：卡片里只放一句，完整内容留在状态里。 */
function briefError(error) {
  const raw = error instanceof Error ? error.message : String(error);
  if (/\b404\b|not_found/i.test(raw)) return "模型服务找不到这个模型（404）";
  if (/\b401\b|\b403\b/.test(raw)) return "模型服务鉴权失败";
  if (/\b429\b|rate.?limit/i.test(raw)) return "模型服务限流";
  if (/\b5\d\d\b/.test(raw)) return "模型服务内部错误";
  if (/timeout|超时/i.test(raw)) return "模型调用超时";
  return raw.replace(/\{[\s\S]*$/, "").trim().slice(0, 60) || "未知错误";
}

/** fast 档的模型被下线或 id 写错（404）时退回会话模型，别让整轮没有建议。 */
const MODEL_UNAVAILABLE = /\b404\b|not_found|model_not_found/i;

/** What the agent reads on its next request: a hint to weigh, not an order. */
function advisoryBlock(severity, text) {
  return `<advisory severity="${severity}" guidance="weigh, don't blindly obey">\n${text}\n</advisory>`;
}

export function register(on, $) {
  // Guards against re-entering while the advisor's own model call is in flight.
  let busy = false;

  /** turnId -> { at, severity, text }; read back by the browser card (`advice` command). */
  const advisoriesByTurn = new Map();
  /** conversationId -> 回合末建议，等 `turn.settled`（空闲）时写成被动注记。 */
  const pendingNotesByConversation = new Map();

  /** 先按请求里的档位调；模型不可用（404）时退回会话模型。 */
  const complete = async (request) => {
    try {
      return { result: await $.model.complete(request), fallback: "" };
    } catch (error) {
      if (!MODEL_UNAVAILABLE.test(String(error instanceof Error ? error.message : error))) throw error;
      return { result: await $.model.complete({ ...request, tier: "default" }), fallback: briefError(error) };
    }
  };

  /** 同一会话最多每分钟一条提示：模型一直失败时不要每回合都弹（状态里仍然记全）。 */
  const lastToastAt = new Map();
  const toast = (scope, level, text) => {
    const now = $.clock.now();
    const last = lastToastAt.get(scope.conversationId) ?? 0;
    if (now - last < 60_000) return;
    if (lastToastAt.size >= 64 && !lastToastAt.has(scope.conversationId)) {
      const oldest = lastToastAt.keys().next().value;
      if (oldest !== undefined) lastToastAt.delete(oldest);
    }
    lastToastAt.set(scope.conversationId, now);
    $.ui.toast({ scope, level, text });
  };

  const readState = (scope) => readStoredState($.storage.get(scope, STORAGE_KEY));
  const writeState = (scope, state) => $.storage.set(scope, STORAGE_KEY, state);

  const readProjectRules = (scope) => {
    try {
      return $.workspace.readFile(scope, "AGENTS.md").slice(0, MAX_PROJECT_RULES_CHARS);
    } catch {
      return "";
    }
  };

  const rememberAdvisory = (turnId, advisory) => {
    if (advisoriesByTurn.size >= MAX_TURN_ADVISORIES) {
      const oldest = advisoriesByTurn.keys().next().value;
      if (oldest !== undefined) advisoriesByTurn.delete(oldest);
    }
    advisoriesByTurn.set(turnId, advisory);
  };

  const queueNote = (conversationId, note) => {
    const list = pendingNotesByConversation.get(conversationId) ?? [];
    list.push(note);
    while (list.length > MAX_PENDING_PER_CONVERSATION) list.shift();
    pendingNotesByConversation.set(conversationId, list);
  };

  const setEnabled = (scope, state, enabled) => {
    const next = { ...state, enabled };
    writeState(scope, next);
    $.ui.toast({ scope, level: "info", text: enabled ? "顾问已开启。" : "顾问已关闭。" });
    return next;
  };

  on("turn.beforeStop", async (event, next) => {
    const state = readState(event.scope);
    if (!state.enabled || busy) return next();
    // A continuation another Mod asked for must not trigger another review.
    if (event.continuationCount > 0) return next();
    const answer = String(event.answerText ?? "").trim();
    if (answer.length < MIN_ANSWER_CHARS) return next();
    const fingerprint = `${answer.length}:${answer.slice(0, 80)}`;
    if (state.lastFingerprint === fingerprint) return next();

    busy = true;
    try {
      const entries = await $.session.entries(event.scope, { limit: 24 });
      // 只看本回合：摘要从最后一条用户消息开始（更早回合的写操作、失败不该算到这一回合头上），
      // 宿主写进来的被动注记不是主 Agent 的工作，直接过滤掉。
      const turnEntries = entries.filter((entry) => entry.kind !== "harness.mod-observation");
      const lastUser = turnEntries.map((entry) => entry.role).lastIndexOf("user");
      const scoped = lastUser >= 0 ? turnEntries.slice(lastUser) : turnEntries;
      const shown = scoped.length > 10 ? [scoped[0], ...scoped.slice(-9)] : scoped;
      const digest = shown
        .map((entry) => `[${entry.role}] ${String(entry.text ?? "").slice(0, 400)}`)
        .join("\n");
      const projectRules = readProjectRules(event.scope);
      const priorAdvice = state.history
        .slice(0, 3)
        .map((item) => `- ${String(item.text ?? "").replace(/\s+/g, " ").slice(0, 160)}`)
        .join("\n");
      let attempt = await complete({
        scope: event.scope,
        tier: "fast",
        system: SYSTEM_PROMPT
          .replace("{{prior_advice}}", () => priorAdvice || "（无）")
          .replace("{{project_rules}}", () => projectRules || "（未读到项目指令文件）"),
        prompt: `最近对话（含工具调用与结果）：\n${digest || "（无历史）"}\n\nAgent 准备结束本回合，回答如下：\n${answer.slice(0, 6000)}\n\n按规则判断并回复。`,
        maxTokens: 4096,
        timeoutMs: 60_000,
        tools: ["read", "grep", "glob"],
      });
      let result = attempt.result;
      let verdict = String(result.text ?? "").trim();
      if (verdict.length === 0 && (result.stopReason === "length" || result.stopReason === "aborted")) {
        // 推理吃光了输出预算：去掉工具和长提示，只让它给结论。
        attempt = await complete({
          scope: event.scope,
          tier: "fast",
          system: "只回复 OK；或第一行写 nit: <一句话结论> 或 concern: <一句话结论>，随后最多三条以 - 开头的建议。不要推理，不要复述背景。",
          prompt: `Agent 准备结束本回合，回答如下：\n${answer.slice(0, 3000)}\n\n本回合有写操作但没有验证证据吗？有就回 concern，没有就回 OK。`,
          maxTokens: 512,
          timeoutMs: 20_000,
        });
        result = attempt.result;
        verdict = String(result.text ?? "").trim();
      }
      let cleaned = cleanVerdict(verdict);
      if (!cleaned.usable) {
        // 模型把工具调用写成了文本：去掉工具再问一次，只让它给结论。
        attempt = await complete({
          scope: event.scope,
          tier: "fast",
          system: "只回复 OK；或第一行写 nit: <一句话结论> 或 concern: <一句话结论>，随后最多三条以 - 开头的建议。不要输出任何工具调用标记，不要推理。",
          prompt: `Agent 准备结束本回合，回答如下：\n${answer.slice(0, 3000)}\n\n按规则判断并回复。`,
          maxTokens: 512,
          timeoutMs: 20_000,
        });
        result = attempt.result;
        verdict = String(result.text ?? "").trim();
        cleaned = cleanVerdict(verdict);
      }
      const unusable = !cleaned.usable;
      verdict = unusable ? "" : cleaned.text;
      const truncated = verdict.length === 0 && result.stopReason !== "stop";
      if (unusable) {
        toast(event.scope, "warn", "顾问未取得结论：模型把工具调用写成了文本，本回合没有建议。");
      } else if (truncated) {
        toast(event.scope, "warn", "顾问未取得结论：模型输出被截断或超时，本回合没有建议。");
      }
      const ok = verdict.length === 0 || /^ok\b/i.test(verdict);
      const usage = result.usage ?? {};
      const { severity, text } = ok ? { severity: "nit", text: "" } : parseVerdict(verdict);
      const nextState = {
        ...state,
        calls: state.calls + 1,
        input: state.input + (usage.input ?? 0),
        output: state.output + (usage.output ?? 0),
        cost: state.cost + (usage.cost?.total ?? 0),
        lastFingerprint: fingerprint,
        lastAdvice: ok ? "" : text.slice(0, 600),
        lastVerdict: unusable
          ? "(未取得结论：模型把工具调用写成了文本)"
          : truncated ? "(未取得结论：输出被截断或超时)" : verdict.slice(0, 200),
        lastMeta: { provider: result.provider, model: result.model, stopReason: result.stopReason, output: usage.output ?? 0, ...(attempt.fallback ? { fallbackFrom: "fast", fallbackReason: attempt.fallback } : {}) },
        lastError: "",
        history: ok
          ? state.history
          : [{ at: $.clock.now(), severity, text: text.slice(0, 600) }, ...state.history].slice(0, MAX_HISTORY),
      };
      writeState(event.scope, nextState);
      if (ok) return next();
      // Without a turn id there is nothing to anchor a card to: say so once, the advice still reaches the agent.
      if (event.turnId) rememberAdvisory(event.turnId, { at: $.clock.now(), severity, text: text.slice(0, 600) });
      else toast(event.scope, "info", `顾问建议（无法锚定回合）：${text.slice(0, 120)}`);
      // 不续跑、不注入：建议在 `turn.settled` 写成被动注记，模型看到的是工具观测，用户看不到消息气泡。
      queueNote(event.scope.conversationId, { severity, text: text.slice(0, 600) });
      return next();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      try {
        writeState(event.scope, { ...readState(event.scope), lastError: message.slice(0, 500) });
      } catch {
        // 状态也写不进去就不拦回合。
      }
      toast(event.scope, "warn", `顾问调用失败：${briefError(error)}（完整错误见 /postdare/advisor:status）`);
      return next();
    } finally {
      busy = false;
    }
  });

  // 回合已结算（空闲）：把建议写成被动注记，立即 append 进会话上下文。
  on("turn.settled", async (event, next) => {
    pendingInjectionsByConversation.delete(event.scope.conversationId);
    midRunReviewsThisTurn.delete(event.scope.conversationId);
    const notes = pendingNotesByConversation.get(event.scope.conversationId);
    if (notes && notes.length > 0) {
      const queued = notes.splice(0, notes.length);
      for (const [index, note] of queued.entries()) {
        try {
          await $.session.observe(event.scope, {
            name: "advisor_note",
            text: advisoryBlock(note.severity, note.text),
            // 同一回合的注记用稳定 id：重复结算不会重复写入。
            ...(event.turnId ? { id: `advisor:${event.turnId}:${index}` } : {}),
          });
        } catch (error) {
          $.ui.toast({
            scope: event.scope,
            level: "warn",
            text: `顾问注记写入失败：${error instanceof Error ? error.message : String(error)}`,
          });
        }
      }
    }
    return next();
  });

  // 下一次模型请求之前：把中途审查的 concern 交给它。宿主把它包成 `<mod-context>` 里
  // 带 `[Mod advisor]` 前缀的一条消息——模型知道是 Mod 说的，用户看不到气泡。
  on("prompt.before", async (event, next) => {
    const pending = pendingInjectionsByConversation.get(event.scope.conversationId);
    if (!pending || pending.length === 0) return next();
    const blocks = pending.splice(0, pending.length);
    const state = readState(event.scope);
    writeState(event.scope, { ...state, injections: state.injections + blocks.length });
    return next({
      ...event,
      additions: [...event.additions, ...blocks.map((text) => ({ modId: "postdare/advisor", role: "system", text }))],
    });
  });

  // ---- 中途纠偏：重复调用与连续失败（不调模型，只在可疑时注入）----
  const MAX_TRACKED_CONVERSATIONS = 64;
  const MAX_RECENT_CALLS = 8;
  const REPEAT_THRESHOLD = 3;
  /** conversationId -> 最近工具调用指纹。 */
  const recentCallsByConversation = new Map();
  /** conversationId -> 已提醒过的键，避免同一个循环反复注入。 */
  const warnedByConversation = new Map();
  /** conversationId -> { tool, count }，同一工具的连续失败次数。 */
  const errorStreakByConversation = new Map();

  const track = (map, conversationId, value) => {
    if (map.size >= MAX_TRACKED_CONVERSATIONS && !map.has(conversationId)) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    map.set(conversationId, value);
  };

  const warnOnce = (conversationId, key) => {
    const seen = warnedByConversation.get(conversationId) ?? new Set();
    if (seen.has(key)) return false;
    if (seen.size >= 32) seen.clear();
    seen.add(key);
    track(warnedByConversation, conversationId, seen);
    return true;
  };

  /** callId -> 重复调用建议，等这条调用的 tool.result 到来时挂成诊断。 */
  const loopAdviceByCallId = new Map();

  /** conversationId -> 待注入下一次模型请求的建议（只有 concern 进）。 */
  const pendingInjectionsByConversation = new Map();
  /** conversationId -> 距上次中途审查已经过了多少条工具结果。 */
  const resultsSinceReviewByConversation = new Map();
  /** conversationId -> 本回合已经做过几次中途审查（`turn.settled` 归零）。 */
  const midRunReviewsThisTurn = new Map();
  /** conversationId -> 最近工具结果摘要，供中途审查判断。 */
  const recentResultsByConversation = new Map();
  let midBusy = false;

  const MIDRUN_PROMPT = `你在旁听一个正在执行任务的 Agent。判断它是否在朝用户要的方向推进。
只在能指出具体证据时给建议：原地打转或没弄清失败原因就重试、该验证的关键结论只靠猜、漏掉用户明确要求的一步。
只回复 OK；或第一行写 concern: <一句话结论>，随后最多两条以 - 开头的具体建议。
不要提风格、详略或方案取舍；不要因为它选了别的做法就反对；不要输出任何工具调用标记；结论不超过 120 字。`;

  /**
   * 回合进行中的轻量审查：不带工具，看最近的用户要求、调用与结果；结论在**下一次模型请求**
   * 之前注入（`prompt.before`），不打断当前动作，也不产生用户气泡。
   */
  const maybeReviewMidRun = async (scope) => {
    const conversationId = scope.conversationId;
    const state = readState(scope);
    // 每次尝试都把原因写进状态：静默失败没法排查，`/postdare/advisor:status` 里能看到。
    const note = (reason) => writeState(scope, { ...state, midRunNote: reason });
    if (midBusy || busy) return note("跳过：上一次审查还在跑");
    if ((pendingInjectionsByConversation.get(conversationId)?.length ?? 0) > 0) return note("跳过：还有没注入的建议");
    if ((midRunReviewsThisTurn.get(conversationId) ?? 0) >= MIDRUN_MAX_PER_TURN) return note(`跳过：本回合已审查 ${MIDRUN_MAX_PER_TURN} 次`);
    if (!state.enabled) return note("跳过：顾问已关闭");
    midBusy = true;
    try {
      const entries = await $.session.entries(scope, { limit: 8 });
      const lastOf = (role) => [...entries].reverse().find((entry) => entry.role === role && String(entry.text ?? "").trim());
      const ask = String(lastOf("user")?.text ?? "").slice(0, 300);
      const latest = String(lastOf("assistant")?.text ?? "").slice(0, 300);
      const calls = (recentCallsByConversation.get(conversationId) ?? []).slice(-6).join("\n");
      const results = (recentResultsByConversation.get(conversationId) ?? [])
        .map((item) => `- ${item.tool}${item.isError ? "（失败）" : ""}: ${item.snippet}`)
        .join("\n");
      const attempt = await complete({
        scope,
        tier: "fast",
        system: MIDRUN_PROMPT,
        prompt: `用户要求：\n${ask || "（看不到）"}\n\n它最近说的话：\n${latest || "（无）"}\n\n最近工具调用：\n${calls || "（无）"}\n\n最近工具结果：\n${results || "（无）"}\n\n按规则判断并回复。`,
        maxTokens: 400,
        timeoutMs: 15_000,
      });
      const result = attempt.result;
      const usage = result.usage ?? {};
      const cleaned = cleanVerdict(String(result.text ?? "").trim());
      let nextState = {
        ...state,
        midRunCalls: state.midRunCalls + 1,
        input: state.input + (usage.input ?? 0),
        output: state.output + (usage.output ?? 0),
        cost: state.cost + (usage.cost?.total ?? 0),
      };
      if (cleaned.usable && /^concern\b/i.test(cleaned.text)) {
        const { text } = parseVerdict(cleaned.text);
        const list = pendingInjectionsByConversation.get(conversationId) ?? [];
        list.push(advisoryBlock("concern", text.slice(0, 400)));
        while (list.length > MAX_PENDING_INJECTIONS) list.shift();
        track(pendingInjectionsByConversation, conversationId, list);
        nextState = { ...nextState, lastVerdict: `中途：${cleaned.text.slice(0, 160)}` };
      }
      const injected = cleaned.usable && /^concern\b/i.test(cleaned.text);
      writeState(scope, { ...nextState, midRunNote: injected ? "已注入 concern" : `已审查：${cleaned.usable ? cleaned.text.slice(0, 60) : "未取得结论"}` });
      track(midRunReviewsThisTurn, conversationId, (midRunReviewsThisTurn.get(conversationId) ?? 0) + 1);
    } catch (error) {
      // 中途审查失败不影响回合：放行，但把原因记进状态。
      try { note(`失败：${error instanceof Error ? error.message : String(error)}`); } catch { /* 状态也写不进去就算了 */ }
    } finally {
      midBusy = false;
    }
  };

  on("tool.call", async (event, next) => {
    const fingerprint = `${event.tool}:${JSON.stringify(event.arguments ?? {}).slice(0, 200)}`;
    const recent = recentCallsByConversation.get(event.scope.conversationId) ?? [];
    recent.push(fingerprint);
    while (recent.length > MAX_RECENT_CALLS) recent.shift();
    track(recentCallsByConversation, event.scope.conversationId, recent);
    const repeats = recent.filter((item) => item === fingerprint).length;
    if (repeats >= REPEAT_THRESHOLD && warnOnce(event.scope.conversationId, fingerprint)) {
      if (loopAdviceByCallId.size >= MAX_TRACKED_CONVERSATIONS) {
        const oldest = loopAdviceByCallId.keys().next().value;
        if (oldest !== undefined) loopAdviceByCallId.delete(oldest);
      }
      loopAdviceByCallId.set(event.callId, `你在重复同一个工具调用：${event.tool} 已用相同参数调用 ${repeats} 次，没有新信息。先看上一次的结果，必要时换一种查证方式；如果上一次是失败，先弄清失败原因再决定是否重试。`);
      $.ui.annotate({ kind: "toolCall", toolCallId: event.callId }, {
        scope: event.scope,
        key: "advisor-loop",
        text: "顾问：重复调用",
        detail: `${event.tool} ×${repeats}`,
        tone: "warn",
      });
    }
    return next();
  });

  on("tool.result", async (event, next) => {
    const advice = [];
    const loopAdvice = loopAdviceByCallId.get(event.callId);
    if (loopAdvice) {
      advice.push(loopAdvice);
      loopAdviceByCallId.delete(event.callId);
    }
    const streak = errorStreakByConversation.get(event.scope.conversationId) ?? { tool: "", count: 0 };
    if (event.isError && streak.tool === event.tool) streak.count += 1;
    else {
      streak.tool = event.tool;
      streak.count = event.isError ? 1 : 0;
    }
    track(errorStreakByConversation, event.scope.conversationId, streak);
    if (streak.count >= REPEAT_THRESHOLD && warnOnce(event.scope.conversationId, `errors:${event.tool}`)) {
      advice.push(`${event.tool} 已连续失败 ${streak.count} 次。先读失败输出，分清是环境问题还是用法问题；不要原样重试同一个调用。`);
    }
    const outcome = await next();
    const recent = recentResultsByConversation.get(event.scope.conversationId) ?? [];
    recent.push({ tool: event.tool, isError: event.isError, snippet: String(event.outputText ?? "").replace(/\s+/g, " ").slice(0, 160) });
    while (recent.length > MAX_RECENT_RESULTS) recent.shift();
    track(recentResultsByConversation, event.scope.conversationId, recent);
    const since = (resultsSinceReviewByConversation.get(event.scope.conversationId) ?? 0) + 1;
    track(resultsSinceReviewByConversation, event.scope.conversationId, since);
    if (since >= MIDRUN_PERIOD_RESULTS) {
      track(resultsSinceReviewByConversation, event.scope.conversationId, 0);
      await maybeReviewMidRun(event.scope);
    }
    if (advice.length === 0) return outcome;
    // 诊断挂在工具结果上：模型看得到、用户看到的是工具卡片里的一行，没有用户气泡。
    const base = outcome ?? { isError: event.isError, outputText: event.outputText, diagnostics: event.diagnostics };
    return {
      ...base,
      diagnostics: [
        ...(base.diagnostics ?? []),
        ...advice.map((message) => ({ severity: "warn", message, code: "postdare/advisor" })),
      ],
    };
  });

  // Read by the toolbar chip; not declared in `contributes.commands`, and silent (no toast).
  on("command.invoke", { command: "state" }, (event) => {
    const state = readState(event.scope);
    return { handled: true, output: { enabled: state.enabled } };
  });

  // Read by the browser card; not declared in `contributes.commands`, so it never shows in the slash menu.
  on("command.invoke", { command: "advice" }, (event) => {
    const turnId = event.argumentText.trim();
    const advisory = turnId ? advisoriesByTurn.get(turnId) ?? null : null;
    return { handled: true, output: { found: advisory !== null, advisory } };
  });

  on("command.invoke", { command: "toggle" }, (event) => {
    const state = readState(event.scope);
    const arg = event.argumentText.trim().toLowerCase();
    const enabled = arg === "on" ? true : arg === "off" ? false : !state.enabled;
    const next = setEnabled(event.scope, state, enabled);
    return { handled: true, output: { enabled: next.enabled } };
  });

  on("command.invoke", { command: "status" }, (event) => {
    const state = readState(event.scope);
    $.ui.toast({
      scope: event.scope,
      level: "info",
      text: `顾问${state.enabled ? "开启" : "关闭"} · ${state.calls} 次（中途 ${state.midRunCalls} 次，注入 ${state.injections} 条）· ${formatTokens(state.input + state.output)} tok · $${state.cost.toFixed(4)}${state.lastError ? ` · 最近错误：${briefError(new Error(state.lastError))}` : ""}`,
    });
    return {
      handled: true,
      output: {
        enabled: state.enabled,
        calls: state.calls,
        midRunCalls: state.midRunCalls,
        injections: state.injections,
        midRunNote: state.midRunNote,
        lastError: state.lastError,
        tokens: state.input + state.output,
        cost: state.cost,
        lastAdvice: state.lastAdvice,
        lastVerdict: state.lastVerdict,
        lastMeta: state.lastMeta,
      },
    };
  });

  on("command.invoke", { command: "reset" }, (event) => {
    const state = readState(event.scope);
    writeState(event.scope, { ...emptyState(), enabled: state.enabled });
    $.ui.toast({ scope: event.scope, level: "info", text: "顾问统计已清空。" });
    return { handled: true, output: { reset: true } };
  });
}
