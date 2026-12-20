// 变更条 Bridge 中间件（v1.1）：消息页脚版本。
//
// 职责：
//  1. 按「这一回合改了什么」计算 git 增量：`turn.start` 记基线
//     （$.workspace.gitSummary，含未跟踪），`turn.settled` / `turn.failed` 再取一次
//     算差，把显示模型按 turnId 写入 $.storage（键 `turn:<turnId>`）。增量全 0 或
//     没有基线就不写（footer 不显示）。
//  2. 处理 `review` 命令：从当前线程分叉独立评审线程并发送评审提示词。
//
// 口径与限制（README 有详述）：增量 = 回合起止的**净聚合差**（dirtyFiles /
// additions / deletions 的差）。只在该回合净新增了未提交文件（delta.dirtyFiles > 0）
// 或净增删了行（delta.additions > 0 或 delta.deletions > 0）时显示；「N file
// changed」取 delta.dirtyFiles，当仅行数变化而未新增文件时按至少 1 个文件近似。
// 若回合只修改了本回合之前就已 dirty 的文件且未新增文件，则 delta.dirtyFiles = 0，
// footer 不显示（那些文件的改动归因于首次使其 dirty 的回合）。不执行任意命令，
// 不读取工作区之外的路径。

/** 由回合起止的 git 摘要计算显示模型（纯函数，便于测试）。 */
export function computeTurnDelta(baseline, current) {
  if (!baseline || baseline.vcs !== "git" || !current || current.vcs !== "git") return null;
  const dFiles = (current.dirtyFiles ?? 0) - (baseline.dirtyFiles ?? 0);
  const dAdd = (current.additions ?? 0) - (baseline.additions ?? 0);
  const dDel = (current.deletions ?? 0) - (baseline.deletions ?? 0);
  if (dFiles <= 0 && dAdd <= 0 && dDel <= 0) return null; // 无净变化，不显示
  const files = dFiles > 0 ? dFiles : 1; // 行数变化但未新增文件 → 至少 1 个文件近似
  return { files, additions: Math.max(0, dAdd), deletions: Math.max(0, dDel) };
}

/**
 * 由 git 摘要构造评审提示词（纯函数，便于测试）。
 * summary 为 `$.workspace.gitSummary` 的返回（可能为 `{ vcs: null }` 或 null）。
 */
export function buildReviewPrompt(summary, scope) {
  const lines = [];
  lines.push("请评审当前工作区的未提交变更。");
  if (summary && summary.vcs === "git") {
    const files = typeof summary.dirtyFiles === "number" ? summary.dirtyFiles : 0;
    const additions = typeof summary.additions === "number" ? summary.additions : 0;
    const deletions = typeof summary.deletions === "number" ? summary.deletions : 0;
    lines.push(`变更统计：${files} 个文件，+${additions} −${deletions}（行数不含二进制、超大文件与符号链接；未跟踪文件按 Git 口径计入文件数）。`);
    if (summary.branch) lines.push(`当前分支：${summary.branch}`);
    if (summary.worktree) lines.push(`工作区：${summary.worktree}`);
  }
  lines.push("请检查代码质量、潜在缺陷、边界条件与风格问题，按严重程度（阻断/主要/次要/建议）分级输出结构化评审意见，并引用具体文件与行号。");
  return lines.join("\n");
}

/** 存储里最多保留的回合增量条数；超过后按写入时间淘汰最旧。 */
const TURN_DELTA_MAX = 96;

function errorMessage(err) {
  return err instanceof Error ? err.message : String(err);
}

export function register(on, $) {
  // 回合基线：turnId -> 回合开始时的 git 摘要。只在首次 turn.start 记录（多 run 的
  // 回合不重设基线）；上限封顶，避免长期会话内存无限增长。
  const baselines = new Map();
  const MAX_BASELINES = 256;

  const snapshot = async (scope) => {
    try {
      return await $.workspace.gitSummary(scope, { includeUntracked: true });
    } catch {
      return null; // git 读取失败：视为无基线/无当前数据，不阻断回合。
    }
  };

  const recordBaseline = (turnId, summary) => {
    if (!turnId || baselines.has(turnId)) return;
    baselines.set(turnId, summary ?? null);
    if (baselines.size > MAX_BASELINES) {
      const oldest = baselines.keys().next().value;
      if (oldest !== undefined) baselines.delete(oldest);
    }
  };

  const pruneTurnDeltas = (scope) => {
    try {
      const { keys } = $.storage.keys(scope, { limit: 256 });
      const turnKeys = keys.filter((key) => typeof key === "string" && key.startsWith("turn:"));
      if (turnKeys.length <= TURN_DELTA_MAX) return;
      const withAt = turnKeys.map((key) => {
        let at = 0;
        try {
          const got = $.storage.get(scope, key);
          if (got && got.found && got.value && typeof got.value.at === "number") at = got.value.at;
        } catch { /* 读取失败按 0 处理（最旧） */ }
        return { key, at };
      }).sort((a, b) => a.at - b.at);
      for (const entry of withAt.slice(0, turnKeys.length - TURN_DELTA_MAX)) {
        try { $.storage.delete(scope, entry.key); } catch { /* 忽略 */ }
      }
    } catch { /* 清理失败不影响写入 */ }
  };

  const settleDelta = async (event, next) => {
    const turnId = event && event.turnId;
    if (turnId && baselines.has(turnId)) {
      const baseline = baselines.get(turnId);
      if (baseline && baseline.vcs === "git") {
        const current = await snapshot(event.scope);
        const delta = computeTurnDelta(baseline, current);
        if (delta) {
          const record = { ...delta, at: Date.now() };
          try {
            $.storage.set(event.scope, `turn:${turnId}`, record);
            pruneTurnDeltas(event.scope);
          } catch { /* 存储写失败不阻断回合，footer 届时拿不到该回合增量 */ }
        }
      }
    }
    return next();
  };

  on("turn.start", async (event, next) => {
    const turnId = event && event.turnId;
    if (turnId) {
      const summary = await snapshot(event.scope);
      recordBaseline(turnId, summary);
    }
    return next();
  });

  on("turn.settled", settleDelta);
  on("turn.failed", settleDelta);

  on("command.invoke", async (event, next) => {
    if (event.modId !== "postdare/changes-bar" || event.commandId !== "review") return next();
    try {
      const scope = event.scope;
      const summary = await snapshot(scope);
      const title = "评审未提交变更";
      const forked = await $.session.fork(scope, { title });
      const prompt = buildReviewPrompt(summary, scope);
      await $.threads.send(scope, { issueId: forked.issueId, text: prompt, mode: "queue" });
      $.ui.toast({
        scope,
        level: "info",
        text: `已创建评审线程「${title}」并发送评审提示词。`,
      });
      return { handled: true, output: { issueId: forked.issueId } };
    } catch (err) {
      $.ui.toast({
        scope: event.scope,
        level: "error",
        text: `发起评审失败：${errorMessage(err)}`,
      });
      return { handled: true, output: null };
    }
  });
}
