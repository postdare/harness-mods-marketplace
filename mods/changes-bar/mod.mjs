// 变更条 Bridge 中间件（v1.1）：消息页脚版本。
//
// 职责：
//  1. 按「这一回合改了什么」计算 git 增量：`turn.start` 记基线
//     （$.workspace.gitSummary，含未跟踪），`turn.settled` / `turn.failed` 再取一次
//     算差，把显示模型按 turnId 写入 $.storage（键 `turn:<turnId>`）。增量全 0 或
//     没有基线就不写（footer 不显示）。
////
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

/** 存储里最多保留的回合增量条数；超过后按写入时间淘汰最旧。 */
const TURN_DELTA_MAX = 96;

/** 每次快照最多逐个统计的未跟踪文件数，超出部分只记录路径。 */
const MAX_UNTRACKED_READS = 200;

/** 解析 `git diff --numstat -z`：普通记录 `a\tb\tpath`；改名与 --no-index 记录 `a\tb\t` 后跟旧、新两个路径字段。 */
export function parseNumstat(output) {
  const files = new Map();
  const fields = String(output ?? "").split("\0");
  for (let i = 0; i < fields.length; i += 1) {
    const match = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(fields[i]);
    if (!match) continue;
    let path = match[3];
    if (!path) {
      path = fields[i + 2] ?? "";
      i += 2;
    }
    if (!path) continue;
    files.set(path, { path, additions: Number(match[1]) || 0, deletions: Number(match[2]) || 0 });
  }
  return files;
}

/** 解析 `git status --porcelain=v1 -z`：改名/复制记录后紧跟一个原路径字段，需要跳过。 */
export function parseStatusPaths(output) {
  const entries = String(output ?? "").split("\0");
  const paths = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.length < 4) continue;
    paths.push(entry.slice(3));
    if (entry[0] === "R" || entry[0] === "C") i += 1;
  }
  return paths;
}

function deltaFiles(baseline, current) {
  const paths = new Set([...baseline.keys(), ...current.keys()]);
  const result = [];
  for (const path of paths) {
    const before = baseline.get(path) ?? { additions: 0, deletions: 0 };
    const after = current.get(path) ?? { additions: 0, deletions: 0 };
    const additions = Math.max(0, after.additions - before.additions);
    const deletions = Math.max(0, after.deletions - before.deletions);
    if (additions || deletions || !baseline.has(path)) result.push({ path, additions, deletions });
  }
  return result.sort((a, b) => a.path.localeCompare(b.path));
}



export function register(on, $) {
  // 回合基线：turnId -> 回合开始时的 git 摘要。只在首次 turn.start 记录（多 run 的
  // 回合不重设基线）；上限封顶，避免长期会话内存无限增长。
  const baselines = new Map();
  const fileBaselines = new Map();
  const MAX_BASELINES = 256;

  const snapshot = async (scope) => {
    try {
      return await $.workspace.gitSummary(scope, { includeUntracked: true });
    } catch {
      return null; // git 读取失败：视为无基线/无当前数据，不阻断回合。
    }
  };

  const snapshotFiles = async (scope) => {
    try {
      const status = await $.process.exec(scope, "git", ["status", "--porcelain=v1", "-z", "-uall"]);
      const diff = await $.process.exec(scope, "git", ["diff", "--no-ext-diff", "--no-textconv", "--numstat", "-z", "HEAD", "--"]);
      const files = parseNumstat(diff.stdout);
      let untrackedReads = 0;
      for (const path of parseStatusPaths(status.stdout)) {
        if (files.has(path)) continue;
        if (untrackedReads >= MAX_UNTRACKED_READS) {
          files.set(path, { path, additions: 0, deletions: 0 });
          continue;
        }
        untrackedReads += 1;
        const untracked = await $.process.exec(scope, "git", ["diff", "--no-index", "--numstat", "-z", "/dev/null", path]);
        const parsed = parseNumstat(untracked.stdout);
        const detail = parsed.get(path) ?? [...parsed.values()][0];
        if (detail) files.set(path, detail);
        else files.set(path, { path, additions: 0, deletions: 0 });
      }
      return files;
    } catch {
      return new Map();
    }
  };

  const recordBaseline = (turnId, summary, files) => {
    if (!turnId || baselines.has(turnId)) return;
    baselines.set(turnId, summary ?? null);
    fileBaselines.set(turnId, files ?? new Map());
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
        const currentFiles = await snapshotFiles(event.scope);
        const delta = computeTurnDelta(baseline, current);
        if (delta) {
          const record = {
            ...delta,
            worktree: current?.worktree ?? baseline.worktree ?? null,
            fileDetails: deltaFiles(fileBaselines.get(turnId) ?? new Map(), currentFiles),
            at: Date.now(),
          };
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
      const files = await snapshotFiles(event.scope);
      recordBaseline(turnId, summary, files);
    }
    return next();
  });

  on("turn.settled", settleDelta);
  on("turn.failed", settleDelta);

}
