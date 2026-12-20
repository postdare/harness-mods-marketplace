// postdare/answer —— /answer 集中作答
//
// 借鉴 mitsuhiko/agent-stuff 的 extensions/answer.ts：把上一条助手回复里
// 待用户回答的问题抽出来（小模型抽取成 JSON），逐条用 $.ask 收集答案，
// 再汇总成一段文本用 $.threads.send 发回当前会话。
//
// 纯 Bridge 中间件，无 ui.js。零 import、零依赖，单文件。

const ID = "answer";
const MOD_ID = "postdare/" + ID;
const COMMAND_ID = "answer";

// 扫描会话条目上限：只关心最近一段对话里的最后一条 assistant。
const MAX_ENTRIES = 80;
// 抽取输出 token 预算。问题列表通常很小；预算用于防止模型跑飞。
const EXTRACT_MAX_TOKENS = 900;

const SYSTEM_PROMPT = `You are a question extractor. Given text from an assistant's reply in a coding conversation, extract any questions that need answering by the user.

Output a JSON object with this structure:
{
  "questions": [
    { "question": "The question text", "context": "Optional context that helps answer the question" }
  ]
}

Rules:
- Extract all questions that require user input
- Keep questions in the order they appeared
- Be concise with question text
- Include context only when it provides essential information for answering
- If no questions are found, return {"questions": []}

Example output:
{
  "questions": [
    { "question": "What is your preferred database?", "context": "We can only configure MySQL and PostgreSQL because of what is implemented." },
    { "question": "Should we use TypeScript or JavaScript?" }
  ]
}`;

/**
 * 取 entries 里最近一条非空 assistant 文本。entries 按时间顺序（id 升序），
 * 从后往前找即可。返回 null 表示没有可分析的助手回复。
 */
export function lastAssistantText(entries) {
  if (!Array.isArray(entries)) return null;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry && entry.role === "assistant" && typeof entry.text === "string" && entry.text.trim()) {
      return entry.text;
    }
  }
  return null;
}

/** 宽松 JSON.parse：先去尾逗号、再补未加引号的键。失败返回 null。 */
function tryParseJson(text) {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    // 继续尝试修复
  }
  const repaired = trimmed
    .replace(/,\s*([}\]])/g, "$1")
    .replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":');
  try {
    return JSON.parse(repaired);
  } catch {
    return null;
  }
}

/** 把模型输出的 value 规整成问题数组；结构不对返回 null（非法 JSON）。 */
function toQuestions(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.questions)) return null;
  const questions = [];
  for (const item of value.questions) {
    if (!item || typeof item !== "object") continue;
    const raw = item.question;
    if (typeof raw !== "string" || !raw.trim()) continue;
    const question = raw.trim();
    const context = typeof item.context === "string" && item.context.trim() ? item.context.trim() : undefined;
    questions.push(context ? { question, context } : { question });
  }
  return questions;
}

/**
 * 解析模型输出。返回问题数组（空数组表示「没问题」，属合法结果）；
 * 解析失败或结构非法返回 null。依次尝试代码块、整段、首尾大括号切片，
 * 每个候选先 JSON.parse 再宽松修复。
 */
export function parseExtractionResult(text) {
  if (typeof text !== "string") return null;
  const candidates = [];
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) candidates.push(fence[1].trim());
  const trimmed = text.trim();
  candidates.push(trimmed);
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  for (const candidate of candidates) {
    const parsed = tryParseJson(candidate);
    if (!parsed) continue;
    const questions = toQuestions(parsed);
    if (questions) return questions;
  }
  return null;
}

/**
 * 汇总答案文本。Q1/A1 编号让多问题对应关系清晰；context 作为引用行带出。
 * 空答案标为「(未作答)」以免漏行。
 */
export function buildAnswerText(questions, answers) {
  const parts = [];
  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i];
    const a = (answers && typeof answers[i] === "string" ? answers[i] : "").trim() || "(未作答)";
    parts.push(`Q${i + 1}: ${q.question}`);
    if (q.context) parts.push(`> ${q.context}`);
    parts.push(`A${i + 1}: ${a}`);
    parts.push("");
  }
  return parts.join("\n").trim();
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export function register(on, $) {
  // 闭包内直接引用能力句柄 $，避免把 $ 作为参数传递（宿主静态校验禁止）。
  async function handle(scope) {
  try {
    // 编排器/无 issueId 作用域：优雅提示，不抛错。
    if (scope.kind !== "thread" || !scope.issueId) {
      $.ui.toast({ scope, level: "warn", text: "「集中作答」仅支持线程会话；编排器或无 issueId 作用域请到具体线程使用。" });
      return { handled: true };
    }

    const entries = await $.session.entries(scope, { limit: MAX_ENTRIES });
    const last = lastAssistantText(entries);
    if (!last) {
      $.ui.toast({ scope, level: "info", text: "没有找到可分析的上一条助手回复。" });
      return { handled: true };
    }

    let questions;
    try {
      const completion = await $.model.complete({
        scope,
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: last }],
        tier: "fast",
        maxTokens: EXTRACT_MAX_TOKENS,
      });
      if (completion.stopReason === "aborted") {
        $.ui.toast({ scope, level: "warn", text: "问题抽取已中止，未作答。" });
        return { handled: true };
      }
      questions = parseExtractionResult(completion.text);
    } catch (error) {
      $.ui.toast({ scope, level: "error", text: "问题抽取失败：" + errorMessage(error) });
      return { handled: true };
    }

    if (questions === null) {
      $.ui.toast({ scope, level: "warn", text: "模型返回的问题列表格式无效，请重试。" });
      return { handled: true };
    }
    if (questions.length === 0) {
      $.ui.toast({ scope, level: "info", text: "上一条回复里没有问题。" });
      return { handled: true };
    }

    const answers = [];
    for (const q of questions) {
      const prompt = q.context ? `Q: ${q.question}\n> ${q.context}` : `Q: ${q.question}`;
      const answer = await $.ask({ scope, question: prompt });
      if (answer === null) {
        $.ui.toast({ scope, level: "warn", text: "已取消作答，未发送答案。" });
        return { handled: true };
      }
      answers.push(answer);
    }

    const text = "我已经回答了上面的问题：\n\n" + buildAnswerText(questions, answers);
    await $.threads.send(scope, { issueId: scope.issueId, text, mode: "queue" });
    $.ui.toast({ scope, level: "info", text: "答案已发回会话。" });
    return { handled: true };
  } catch (error) {
    $.ui.toast({ scope, level: "error", text: "集中作答失败：" + errorMessage(error) });
    return { handled: true };
  }
}

  on("command.invoke", async ({ scope, modId, commandId }, next) => {
    if (modId !== MOD_ID) return next();
    if (commandId !== COMMAND_ID) return next();
    return handle(scope);
  });
}
