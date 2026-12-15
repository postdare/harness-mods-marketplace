/**
 * Workflow 运行看板（浏览器侧）— resource.tab 依赖图。
 *
 * 数据来自 Bridge 侧写进 `$.storage`（key `mirror`，ref × 项目 命名空间）的观测镜像：
 * 这里 `host.storage.subscribe("mirror", …, { emitInitial: true })` 拿初值，之后每次
 * revision 推送自动重读重绘——不需要手动刷新，也不靠轮询。
 *
 * 纯函数（可单测）：normalizeMirrorView / classifyUnit / classifyWorkflow /
 * classifyMirror / layoutGraph / subscribeMirror / formatDuration。
 * 渲染只用宿主传入的 React 与设计 token，不注册全局键、不改宿主 DOM。
 */

export const MIRROR_KEY = "mirror";
export const MIRROR_VERSION = 1;
export const GATE_ID = "__gate";
export const STALE_WINDOW_MS = 90_000;
export const AWAITING_DECISION_WARN_MS = 120_000;
export const INACTIVE_WARN_MS = 600_000;
export const TOOL_ERROR_TTL_MS = 600_000;
/** 已结项（completed / cancelled）workflow 在顶栏保留的时间，到期自动收起。 */
export const TERMINAL_RETENTION_MS = 30 * 60_000;

const GRAPH_DEFAULTS = {
  nodeWidth: 128, nodeHeight: 64, hGap: 28, vGap: 14, pad: 10, passes: 2,
  /** 纵向分层时一行至少要放下的节点宽度；再窄就不缩了，改由面板滚动。 */
  minNodeWidth: 104,
  /** 纵向分层时层与层之间留给连通弧线的空隙。 */
  layerGap: 26,
};

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function isObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function formatDuration(ms) {
  const value = Number.isFinite(ms) ? Math.max(0, ms) : 0;
  const totalSeconds = Math.floor(value / 1000);
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes < 60) {
    const seconds = totalSeconds % 60;
    return minutes < 10 && seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const restMinutes = minutes % 60;
    return hours < 10 && restMinutes > 0 ? `${hours} 小时 ${restMinutes} 分` : `${hours} 小时`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours > 0 ? `${days} 天 ${restHours} 小时` : `${days} 天`;
}

export function truncateText(value, limit) {
  const text = typeof value === "string" ? value : String(value ?? "");
  return text.length > limit ? `${text.slice(0, Math.max(1, limit - 1))}…` : text;
}

function shortId(id) {
  const text = String(id ?? "");
  return text.length > 12 ? text.slice(0, 12) : text;
}

function shortCall(callId) {
  const text = String(callId ?? "");
  return text.length > 8 ? text.slice(-8) : text;
}

export function toneColor(tone) {
  switch (tone) {
    case "ok": return "var(--status-ok)";
    case "warn": return "var(--status-warn)";
    case "bad": return "var(--status-bad)";
    case "accent": return "var(--accent)";
    case "muted": return "var(--text-muted)";
    default: return "var(--text-secondary)";
  }
}

// ---------------------------------------------------------------------------
// 镜像读取（容错）与状态归类
// ---------------------------------------------------------------------------

export function emptyMirrorView() {
  return { version: MIRROR_VERSION, observedAt: 0, observedBy: null, workflows: {}, lastToolError: null };
}

export function normalizeMirrorView(value) {
  if (!isObject(value) || value.version !== MIRROR_VERSION || !isObject(value.workflows)) return emptyMirrorView();
  return {
    version: MIRROR_VERSION,
    observedAt: finite(value.observedAt) ?? 0,
    observedBy: isObject(value.observedBy) ? value.observedBy : null,
    workflows: value.workflows,
    lastToolError: isObject(value.lastToolError) ? value.lastToolError : null,
  };
}

/** 存储条目 → 视图状态。`found=false` 是「还没有观测」，不是错误。 */
export function mirrorEntryView(entry) {
  if (!isObject(entry)) return { status: "empty", mirror: emptyMirrorView(), revision: 0, error: null };
  if (typeof entry.error === "string" && entry.error) {
    return { status: "error", mirror: emptyMirrorView(), revision: 0, error: entry.error };
  }
  const revision = finite(entry.revision) ?? 0;
  if (entry.found !== true || entry.value === undefined || entry.value === null) {
    return { status: "empty", mirror: emptyMirrorView(), revision, error: null };
  }
  return { status: "ready", mirror: normalizeMirrorView(entry.value), revision, error: null };
}

/**
 * 顶栏触发按钮可见性判定（纯函数）：
 * - 存在任意未结项（非 completed / cancelled）workflow → 常驻显示（expiresAt = null）；
 * - 全部已结项 → 保留最近一次结项后 `TERMINAL_RETENTION_MS`（30 分钟），到期自动收起；
 * - 无有效记录或非 ready 状态 → 隐藏。
 */
export function mirrorTriggerVisibility(entry, now = Date.now()) {
  if (!isObject(entry) || entry.status !== "ready") return { visible: false, expiresAt: null };
  const workflows = entry.mirror && isObject(entry.mirror.workflows) ? entry.mirror.workflows : null;
  if (!workflows) return { visible: false, expiresAt: null };
  const records = Object.values(workflows).filter((record) => isObject(record) && typeof record.id === "string");
  if (!records.length) return { visible: false, expiresAt: null };
  let latestTerminalAt = 0;
  for (const record of records) {
    if (record.status !== "completed" && record.status !== "cancelled") {
      return { visible: true, expiresAt: null };
    }
    const endedAt = finite(record.updatedAt) ?? finite(record.lastChangeAt) ?? finite(record.lastObservedAt) ?? finite(entry.mirror.observedAt) ?? 0;
    if (endedAt > latestTerminalAt) latestTerminalAt = endedAt;
  }
  const expiresAt = latestTerminalAt + TERMINAL_RETENTION_MS;
  return latestTerminalAt > 0 && now < expiresAt
    ? { visible: true, expiresAt }
    : { visible: false, expiresAt: null };
}

/**
 * 订阅镜像 key：`emitInitial` 拿初值，之后只接受更高 revision 的条目
 * （重连重放或重复推送不能把界面拉回旧状态）。返回幂等的取消函数。
 */
export function subscribeMirror(storage, key, onChange) {
  if (!storage || typeof storage.subscribe !== "function") {
    onChange({ status: "error", mirror: emptyMirrorView(), revision: 0, error: "宿主未提供存储订阅。" });
    return () => {};
  }
  let lastRevision = -1;
  let closed = false;
  let off = () => {};
  try {
    off = storage.subscribe(key, (entry) => {
      if (closed) return;
      const view = mirrorEntryView(entry);
      // emitInitial 与推送可能带来同一 revision；错误条目不带 revision，一律放行。
      if (view.status !== "error" && view.revision <= lastRevision) return;
      lastRevision = view.revision;
      onChange(view);
    }, { emitInitial: true });
  } catch (error) {
    onChange({ status: "error", mirror: emptyMirrorView(), revision: 0, error: error instanceof Error ? error.message : String(error) });
    return () => {};
  }
  return () => {
    if (closed) return;
    closed = true;
    try { off(); } catch { /* 宿主已经释放 */ }
  };
}

const UNIT_GROUPS = {
  queued: { tone: "muted", dashed: true, pulsing: false },
  ready: { tone: "neutral", dashed: false, pulsing: false },
  running: { tone: "accent", dashed: false, pulsing: true },
  done: { tone: "ok", dashed: false, pulsing: false },
  failed: { tone: "bad", dashed: false, pulsing: false },
  cancelled: { tone: "muted", dashed: true, pulsing: false },
};

/** 一个成员的展示归类：状态组、依赖等待、运行时长、重派与失败原因。 */
export function classifyUnit(unit, context) {
  const now = context.now;
  const byId = context.byId ?? {};
  const status = String(unit.status ?? "unknown");
  const effectiveStatus = typeof unit.effectiveStatus === "string" ? unit.effectiveStatus : null;
  const dependsOn = Array.isArray(unit.dependsOn) ? unit.dependsOn : [];
  const meta = isObject(context.unitMeta) && isObject(context.unitMeta[unit.id]) ? context.unitMeta[unit.id] : {};
  const threadState = isObject(context.threads) && unit.threadId ? context.threads[unit.threadId] ?? null : null;
  const statusSince = finite(meta.statusSince) ?? finite(context.observedAt) ?? now;
  const startedAt = finite(unit.startedAt);
  const running = status === "running" || status === "dispatching";
  const runningSince = running ? startedAt ?? statusSince : null;
  const runningMs = runningSince === null ? null : Math.max(0, now - runningSince);
  const waitingFor = dependsOn.filter((dependency) => {
    const other = byId[dependency];
    return !!other && other.status !== "done";
  });

  let group;
  let label;
  if (effectiveStatus === "cancelling") { group = "cancelled"; label = "取消中"; }
  else if (effectiveStatus === "cancelled") { group = "cancelled"; label = "已取消"; }
  else if (status === "done") { group = "done"; label = "已完成"; }
  else if (status === "failed") { group = "failed"; label = "失败"; }
  else if (status === "running") { group = "running"; label = "运行中"; }
  else if (status === "dispatching") { group = "running"; label = "派发中"; }
  else if (status === "pending") {
    if (waitingFor.length) { group = "queued"; label = "等依赖"; }
    else { group = "ready"; label = "待派发"; }
  } else { group = "queued"; label = status; }

  const style = UNIT_GROUPS[group] ?? UNIT_GROUPS.queued;
  const inactive = group === "running" && runningMs !== null && runningMs > INACTIVE_WARN_MS;
  const threadMismatch = group === "running" && (threadState === "idle" || threadState === "closed");
  const attempt = Number.isInteger(unit.attempt) && unit.attempt >= 0 ? unit.attempt : 0;
  const retryReason = typeof context.retryReason === "function" ? context.retryReason(unit.id) : null;

  let detail;
  if (group === "running") detail = inactive ? `久无活动 ${formatDuration(runningMs)}` : `${label} ${formatDuration(runningMs)}`;
  else if (group === "queued" && waitingFor.length) detail = `等 ${waitingFor.join("、")}`;
  else if (group === "failed") detail = "失败";
  else detail = label;

  return {
    id: unit.id,
    role: typeof context.members?.[unit.id]?.role === "string" ? context.members[unit.id].role : null,
    roleKnown: isObject(context.members?.[unit.id]),
    task: typeof context.members?.[unit.id]?.task === "string" ? context.members[unit.id].task : "",
    dependsOn,
    waitingFor,
    attempt,
    retried: attempt > 0,
    retryReason,
    status,
    effectiveStatus,
    group,
    label,
    detail,
    tone: style.tone,
    color: toneColor(style.tone),
    dashed: style.dashed,
    pulsing: style.pulsing && !inactive,
    error: typeof unit.error === "string" ? unit.error : null,
    replyHead: typeof unit.replyHead === "string" ? unit.replyHead : null,
    artifactCount: Number.isInteger(unit.artifactCount) ? unit.artifactCount : null,
    threadId: typeof unit.threadId === "string" ? unit.threadId : null,
    threadState,
    threadMismatch,
    runningMs,
    inactive,
  };
}

const WORKFLOW_STATUS = {
  running: { label: "运行中", tone: "accent" },
  "awaiting-decision": { label: "等待验收", tone: "warn" },
  blocked: { label: "阻塞", tone: "bad" },
  completed: { label: "已完成", tone: "ok" },
  cancelled: { label: "已取消", tone: "muted" },
};

export function workflowStatusOf(record) {
  const entry = WORKFLOW_STATUS[record.status];
  if (entry) return entry;
  return { label: String(record.status ?? "unknown"), tone: "neutral" };
}

/** 验收关卡（decide_workflow）：只有全部交付或流程停下时才出现在图上。 */
export function gateOf(record, now) {
  const status = record.status;
  const since = finite(record.statusSince) ?? finite(record.lastObservedAt) ?? now;
  const elapsed = Math.max(0, now - since);
  if (status === "awaiting-decision") {
    const elapsedMs = elapsed;
    return {
      id: GATE_ID,
      tone: "warn",
      label: "等待验收",
      elapsedMs,
      stalled: elapsedMs > AWAITING_DECISION_WARN_MS,
      pulsing: true,
      detail: elapsedMs > AWAITING_DECISION_WARN_MS ? `已停滞 ${formatDuration(elapsedMs)}` : `已等待 ${formatDuration(elapsedMs)}`,
    };
  }
  if (status === "blocked") {
    return { id: GATE_ID, tone: "bad", label: "阻塞", elapsedMs: elapsed, stalled: false, pulsing: false, detail: "需 decide_workflow" };
  }
  if (status === "completed") {
    return { id: GATE_ID, tone: "ok", label: "已完成", elapsedMs: null, stalled: false, pulsing: false, detail: "已验收" };
  }
  if (status === "cancelled") {
    return { id: GATE_ID, tone: "muted", label: "已取消", elapsedMs: null, stalled: false, pulsing: false, detail: "流程已取消" };
  }
  return null;
}

/** 一个 workflow 的完整展示模型：成员、关卡、依赖图数据与要点列表。 */
export function classifyWorkflow(record, now) {
  const byId = {};
  for (const unit of Array.isArray(record.units) ? record.units : []) {
    if (isObject(unit) && typeof unit.id === "string") byId[unit.id] = unit;
  }
  const retries = Array.isArray(record.retryLog) ? record.retryLog : [];
  const retryReason = (id) => {
    const entries = retries.filter((entry) => isObject(entry) && entry.unit === id);
    return entries.length ? String(entries[entries.length - 1].reason ?? "") : null;
  };
  const context = {
    now,
    byId,
    members: isObject(record.members) ? record.members : {},
    unitMeta: isObject(record.unitMeta) ? record.unitMeta : {},
    threads: isObject(record.threads) ? record.threads : {},
    observedAt: finite(record.lastObservedAt) ?? now,
    retryReason,
  };
  const units = [];
  for (const unit of Array.isArray(record.units) ? record.units : []) {
    if (!isObject(unit) || typeof unit.id !== "string") continue;
    // 依赖关系存在镜像的 members 里（完整记录才有），不在 unit 上。
    const member = context.members[unit.id];
    const dependsOn = isObject(member) && Array.isArray(member.dependsOn) ? member.dependsOn : [];
    units.push(classifyUnit({ ...unit, dependsOn }, context));
  }

  const status = workflowStatusOf(record);
  const gate = gateOf(record, now);
  const alerts = [];

  // 只留真正要人动手的：失败、久无活动、等待验收停滞、阻塞、线程与镜像不一致、重派。
  // text 是扫一眼读的一行短句，title 是完整原文（长 error 只在这里给全）。
  for (const unit of units) {
    if (unit.group !== "failed") continue;
    const reason = unit.error ? oneLineText(unit.error, 42) : "无 error 文本";
    alerts.push({
      tone: "bad",
      text: `${unit.id} 失败：${reason}`,
      title: `${unit.id} 失败：${unit.error ?? "返回里没有 error 文本"}（可 decide_workflow retryUnit 重派失败成员一次）`,
    });
  }
  for (const unit of units) {
    if (!unit.inactive) continue;
    alerts.push({
      tone: "warn",
      text: `${unit.id} 久无活动 ${formatDuration(unit.runningMs)}`,
      title: `${unit.id} 已运行 ${formatDuration(unit.runningMs)}，镜像未见进展（不等于回合已停止；需要编排器再调用 get_workflow）`,
    });
  }
  if (gate && gate.tone === "warn" && gate.stalled) {
    alerts.push({
      tone: "warn",
      text: `等待验收停滞 ${formatDuration(gate.elapsedMs)}`,
      title: `等待验收已停滞 ${formatDuration(gate.elapsedMs)}：需要 decide_workflow 才能推进`,
    });
  }
  if (gate && gate.tone === "bad") {
    const decision = isObject(record.decision) ? record.decision : null;
    const failed = units.filter((unit) => unit.group === "failed").map((unit) => unit.id);
    alerts.push({
      tone: "bad",
      text: decision ? `阻塞 · decision=${decision.verdict}` : `阻塞 · 成员失败 ${failed.join("、") || "原因未知"}`,
      title: decision
        ? `decision=${decision.verdict}${decision.evidence ? `：${decision.evidence}` : ""}`
        : `blocked 且无 decision：${failed.length ? `成员失败 ${failed.join("、")}` : "疑似成员超时守卫或输入不合规"}；可用 decide_workflow(retryUnit) 重派失败成员一次`,
    });
  }
  for (const unit of units) {
    if (!unit.threadMismatch) continue;
    alerts.push({
      tone: "warn",
      text: `${unit.id} 线程 ${unit.threadState}，镜像仍记 running`,
      title: `${unit.id} 的线程状态是 ${unit.threadState}，镜像仍记 running：镜像可能陈旧，需要编排器再调用 get_workflow`,
    });
  }
  for (const entry of retries.slice(-2)) {
    if (!isObject(entry)) continue;
    alerts.push({
      tone: "warn",
      text: `${entry.unit} 重派 ${entry.from}→${entry.to}：${oneLineText(String(entry.reason ?? ""), 30)}`,
      title: `重派：${entry.unit} attempt ${entry.from} → ${entry.to}（${String(entry.reason ?? "原因未记录")}）`,
    });
  }
  if (!record.hasPlan && units.length > 0) {
    alerts.push({
      tone: "muted",
      text: "未观测到成员计划",
      title: "未观测到成员计划：角色与依赖缺失，等一次完整记录（spawn_workflow / decide_workflow / get_workflow(includeDeliveries)）",
    });
  }

  const counts = { queued: 0, ready: 0, running: 0, done: 0, failed: 0, cancelled: 0, total: units.length };
  for (const unit of units) counts[unit.group] = (counts[unit.group] ?? 0) + 1;

  // 依赖图：成员为节点，dependsOn 为边；有验收关卡时，从所有叶子成员连到关卡。
  const graphNodes = units.map((unit) => unit.id);
  const graphEdges = [];
  for (const unit of units) {
    for (const dependency of unit.dependsOn) {
      if (byId[dependency]) graphEdges.push({ from: dependency, to: unit.id });
    }
  }
  if (gate) {
    // 叶子 = 没有任何成员依赖它的成员（没有出边的节点），验收关卡接在它们后面。
    const sources = new Set(graphEdges.map((edge) => edge.from));
    const leaves = units.filter((unit) => !sources.has(unit.id)).map((unit) => unit.id);
    graphNodes.push(gate.id);
    for (const leaf of leaves) graphEdges.push({ from: leaf, to: gate.id });
  }

  return {
    id: record.id,
    shortId: shortId(record.id),
    kind: typeof record.kind === "string" ? record.kind : "workflow",
    objective: typeof record.objective === "string" ? record.objective : "",
    status: String(record.status ?? "unknown"),
    statusLabel: status.label,
    statusTone: status.tone,
    statusColor: toneColor(status.tone),
    decision: isObject(record.decision) ? record.decision : null,
    hasPlan: record.hasPlan === true,
    units,
    gate,
    alerts: alerts.slice(0, 5),
    counts,
    graph: { nodes: graphNodes, edges: graphEdges },
  };
}

const ACTIVE_STATUSES = new Set(["running", "awaiting-decision", "blocked"]);

/** 整个镜像的展示模型：活跃在前、最近观测在前。 */
export function classifyMirror(mirrorValue, now) {
  const mirror = normalizeMirrorView(mirrorValue);
  const observedAt = mirror.observedAt > 0 ? mirror.observedAt : null;
  const ageMs = observedAt === null ? null : Math.max(0, now - observedAt);
  const stale = ageMs === null || ageMs > STALE_WINDOW_MS;
  const records = Object.values(mirror.workflows)
    .filter((record) => isObject(record) && typeof record.id === "string")
    .sort((a, b) => {
      const rank = (ACTIVE_STATUSES.has(a.status) ? 0 : 1) - (ACTIVE_STATUSES.has(b.status) ? 0 : 1);
      if (rank !== 0) return rank;
      const time = (finite(b.lastObservedAt) ?? 0) - (finite(a.lastObservedAt) ?? 0);
      if (time !== 0) return time;
      return String(a.id).localeCompare(String(b.id));
    });
  const workflows = records.map((record) => classifyWorkflow(record, now));
  const toolError = isObject(mirror.lastToolError) && now - (finite(mirror.lastToolError.at) ?? 0) <= TOOL_ERROR_TTL_MS
    ? mirror.lastToolError
    : null;
  return {
    ageMs,
    observedAt,
    stale,
    source: mirror.observedBy,
    toolError,
    workflows,
    alerts: mirrorAlerts(stale, ageMs, mirror.observedBy, toolError),
  };
}

function mirrorAlerts(stale, ageMs, source, toolError) {
  const alerts = [];
  const from = isObject(source) && source.tool ? `（最后来源 ${source.tool} · ${shortCall(source.callId)}）` : "";
  if (toolError) {
    alerts.push({
      tone: "bad",
      text: `${toolError.tool ?? "workflow 工具"}：${oneLineText(toolError.message ?? "", 36)}`,
      title: `${toolError.tool ?? "workflow 工具"} 报错：${toolError.message ?? ""}`,
    });
  }
  if (stale) {
    alerts.push({
      tone: "warn",
      text: ageMs === null ? "还没有 workflow 观测" : `镜像 ${formatDuration(ageMs)} 未更新`,
      title: ageMs === null
        ? "还没有收到任何 workflow 工具返回，下面没有可显示的状态"
        : `镜像已 ${formatDuration(ageMs)} 未更新${from}：之后的成员变化不会出现在这里，需要编排器再次调用 get_workflow`,
    });
  }
  return alerts;
}

/** 一行短句用的压缩：折叠空白、按字符数截断（全文留给 tooltip）。 */
function oneLineText(text, limit) {
  return truncateText(String(text ?? "").replace(/\s+/g, " ").trim(), limit);
}

/** 图例只列当前流程里真正出现过的状态；少于两种就不画图例。 */
export function legendItems(workflow) {
  const seen = new Map();
  const add = (label, color) => {
    if (!seen.has(label)) seen.set(label, color);
  };
  const groupLabels = {
    queued: ["等依赖", toneColor("muted")],
    ready: ["待派发", toneColor("neutral")],
    running: ["运行中", toneColor("accent")],
    done: ["已完成", toneColor("ok")],
    failed: ["失败", toneColor("bad")],
    cancelled: ["已取消", toneColor("muted")],
  };
  for (const unit of workflow.units ?? []) {
    const entry = groupLabels[unit.group];
    if (entry) add(entry[0], entry[1]);
  }
  if (workflow.gate) add(workflow.gate.label, toneColor(workflow.gate.tone));
  return [...seen].map(([label, color]) => ({ label, color }));
}

// ---------------------------------------------------------------------------
// 依赖图布局（分层 + 重心排序）
// ---------------------------------------------------------------------------

/**
 * 分层布局：depth = 最长依赖路径；层内按父节点重心排序减少交叉。
 *
 * 自适应方向：
 * - 横向分层（左→右）需要 `容器宽 ≥ 自然宽`；放得下就用它（宽面板）。
 * - 放不下就用纵向分层（上→下）：同一层的节点横排，按容器宽度决定每行几列、必要时换行，
 *   整张图始终落在容器宽度内，不需要横向滚动。
 * 两种情况都有验收关卡时关卡落在最后一层。
 *
 * `options.containerWidth` 是可用宽度（不含卡片内边距）；省略时按横向的自然宽度布局。
 */
export function layoutGraph(input) {
  const options = { ...GRAPH_DEFAULTS, ...(isObject(input?.options) ? input.options : {}) };
  const ids = [];
  const seen = new Set();
  for (const node of Array.isArray(input?.nodes) ? input.nodes : []) {
    const id = isObject(node) ? node.id : node;
    if (typeof id !== "string" || !id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  if (!ids.length) return { nodes: [], edges: [], width: 0, height: 0, layers: 0, orientation: "horizontal" };

  const parents = new Map(ids.map((id) => [id, []]));
  const edgesIn = [];
  for (const edge of Array.isArray(input?.edges) ? input.edges : []) {
    if (!isObject(edge)) continue;
    const from = edge.from;
    const to = edge.to;
    if (!seen.has(from) || !seen.has(to) || from === to) continue;
    parents.get(to).push(from);
    edgesIn.push({ from, to });
  }

  // 最长路径分层；有环时以 ids.length 为界收敛（不追求环的语义）。
  const depth = new Map(ids.map((id) => [id, 0]));
  for (let pass = 0; pass < ids.length; pass += 1) {
    let changed = false;
    for (const id of ids) {
      let next = 0;
      for (const parent of parents.get(id)) next = Math.max(next, depth.get(parent) + 1);
      if (next > ids.length - 1) next = ids.length - 1;
      if (next !== depth.get(id)) {
        depth.set(id, next);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const layerCount = Math.max(...ids.map((id) => depth.get(id))) + 1;
  const layers = Array.from({ length: layerCount }, () => []);
  for (const id of ids) layers[depth.get(id)].push(id);
  // 环形输入可能留下空层：压实，不让它占一列宽度。
  const used = layers.filter((layer) => layer.length > 0);
  layers.length = 0;
  layers.push(...used);

  const order = new Map();
  const setOrder = (layer) => layer.forEach((id, position) => order.set(id, position));
  layers.forEach(setOrder);
  for (let pass = 0; pass < options.passes; pass += 1) {
    for (let index = 1; index < layers.length; index += 1) {
      const layer = layers[index];
      const scores = new Map();
      for (const id of layer) {
        const parentsOfNode = parents.get(id);
        scores.set(id, parentsOfNode.length
          ? parentsOfNode.reduce((sum, parent) => sum + (order.get(parent) ?? 0), 0) / parentsOfNode.length
          : Number.MAX_SAFE_INTEGER);
      }
      layer.sort((a, b) => (scores.get(a) - scores.get(b)) || (order.get(a) - order.get(b)) || (ids.indexOf(a) - ids.indexOf(b)));
      setOrder(layer);
    }
  }

  const horizontalWidth = options.pad * 2 + layers.length * options.nodeWidth
    + Math.max(0, layers.length - 1) * options.hGap;
  const containerWidth = finite(options.containerWidth);
  const vertical = containerWidth !== undefined && containerWidth > 0 && containerWidth < horizontalWidth;
  const geometry = vertical
    ? verticalGeometry(layers, options, containerWidth)
    : horizontalGeometry(layers, options, horizontalWidth);

  const byId = new Map(geometry.nodes.map((node) => [node.id, node]));
  const edges = [];
  for (const edge of edgesIn) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    // 同一层（只可能来自环的收敛）不画：方向已经无可表达。
    if (!from || !to || to.layer <= from.layer) continue;
    edges.push(edgeOf(from, to, vertical));
  }

  return {
    nodes: geometry.nodes,
    edges,
    width: geometry.width,
    height: geometry.height,
    layers: layers.length,
    orientation: vertical ? "vertical" : "horizontal",
  };
}

function horizontalGeometry(layers, options, width) {
  const tallest = Math.max(...layers.map((layer) => layer.length));
  const contentHeight = tallest * options.nodeHeight + Math.max(0, tallest - 1) * options.vGap;
  const nodes = [];
  layers.forEach((layer, index) => {
    const layerHeight = layer.length * options.nodeHeight + Math.max(0, layer.length - 1) * options.vGap;
    const offset = (contentHeight - layerHeight) / 2;
    layer.forEach((id, position) => {
      nodes.push({
        id,
        layer: index,
        row: position,
        x: Math.round(options.pad + index * (options.nodeWidth + options.hGap)),
        y: Math.round(options.pad + offset + position * (options.nodeHeight + options.vGap)),
        w: options.nodeWidth,
        h: options.nodeHeight,
      });
    });
  });
  return { nodes, width, height: options.pad * 2 + Math.max(contentHeight, options.nodeHeight) };
}

function verticalGeometry(layers, options, containerWidth) {
  const usable = Math.max(options.minNodeWidth, Math.min(containerWidth, 100000) - options.pad * 2);
  const tallest = Math.max(...layers.map((layer) => layer.length));
  const columnsThatFit = Math.max(1, Math.floor((usable + options.hGap) / (options.minNodeWidth + options.hGap)));
  const columns = Math.max(1, Math.min(tallest, columnsThatFit));
  const slot = Math.floor((usable - (columns - 1) * options.hGap) / columns);
  const w = Math.max(72, Math.min(options.nodeWidth, slot));
  const h = options.nodeHeight;
  const nodes = [];
  let cursor = options.pad;
  layers.forEach((layer, layerIndex) => {
    const rows = [];
    for (let start = 0; start < layer.length; start += columns) rows.push(layer.slice(start, start + columns));
    rows.forEach((row, rowIndex) => {
      const rowWidth = row.length * w + Math.max(0, row.length - 1) * options.hGap;
      const startX = options.pad + Math.max(0, Math.round((usable - rowWidth) / 2));
      row.forEach((id, position) => {
        nodes.push({
          id,
          layer: layerIndex,
          row: rowIndex * columns + position,
          x: Math.round(startX + position * (w + options.hGap)),
          y: Math.round(cursor + rowIndex * (h + options.vGap)),
          w,
          h,
        });
      });
    });
    cursor += rows.length * (h + options.vGap) - options.vGap + options.layerGap;
  });
  return {
    nodes,
    width: Math.max(containerWidth, options.pad * 2 + w),
    height: cursor - options.layerGap + options.pad,
  };
}

/** 边从父节点流向子节点：横向接右/左侧中点，纵向接底/顶部中点。 */
function edgeOf(from, to, vertical) {
  if (vertical) {
    const x1 = Math.round(from.x + from.w / 2);
    const y1 = from.y + from.h;
    const x2 = Math.round(to.x + to.w / 2);
    const y2 = to.y;
    const bend = Math.max(14, Math.round((y2 - y1) / 2));
    return { from: from.id, to: to.id, x1, y1, x2, y2, path: `M ${x1} ${y1} C ${x1} ${y1 + bend}, ${x2} ${y2 - bend}, ${x2} ${y2}` };
  }
  const x1 = from.x + from.w;
  const y1 = Math.round(from.y + from.h / 2);
  const x2 = to.x;
  const y2 = Math.round(to.y + to.h / 2);
  const bend = Math.max(14, Math.round((x2 - x1) / 2));
  return { from: from.id, to: to.id, x1, y1, x2, y2, path: `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}` };
}

// ---------------------------------------------------------------------------
// 顶栏 popover 的定位（纯函数，可单测）
// ---------------------------------------------------------------------------

export const OVERLAY_MARGIN = 8;
export const OVERLAY_MAX_WIDTH = 460;

/**
 * 由触发按钮的矩形算出浮层面板的位置：宽度自适应（窄屏铺满、宽屏最多 460），
 * 左右/上下都 clamp 进视口；下面放不下就上移，仍由 maxHeight + 内部滚动兜底。
 */
export function placeOverlay(anchor, viewportWidth, viewportHeight, measuredHeight, options) {
  const margin = finite(options?.margin) ?? OVERLAY_MARGIN;
  const cap = finite(options?.maxWidth) ?? OVERLAY_MAX_WIDTH;
  const width = Math.max(240, Math.min(cap, viewportWidth - margin * 2));
  const maxHeight = Math.max(200, viewportHeight - margin * 2);
  const left = Math.max(margin, Math.min(anchor.right - width, viewportWidth - width - margin));
  const height = Math.min(Number.isFinite(measuredHeight) ? measuredHeight : 0, maxHeight);
  const top = Math.max(margin, Math.min(anchor.bottom + 6, viewportHeight - height - margin));
  return { width, maxHeight, left, top };
}

let overlayInstances = 0;

// ---------------------------------------------------------------------------
// 浏览器入口
// ---------------------------------------------------------------------------

export default function createMod(hostApi) {
  const React = hostApi.React;
  const storage = hostApi.storage;
  const h = React.createElement;

  /** 卡片左右内边距 6*2 加上左右边框 1*2：量到的宽度减掉它才是可画宽度。 */
  const CARD_CHROME = 14;
  /** 顶栏触发按钮尺寸（与宿主顶栏 32px 按钮对齐）。 */
  const TRIGGER_SIZE = 32;

  const FONT = {
    root: {
      display: "flex",
      flexDirection: "column",
      gap: 10,
      padding: "2px 2px 4px",
      boxSizing: "border-box",
      width: "100%",
      color: "var(--text-primary)",
      fontFamily: "var(--font-sans)",
      fontSize: "calc(12px*var(--fs-scale))",
      lineHeight: 1.5,
    },
    dim: { fontSize: "calc(11px*var(--fs-scale))", color: "var(--text-muted)" },
    body: { fontSize: "calc(11.5px*var(--fs-scale))", color: "var(--text-secondary)", lineHeight: 1.6 },
    title: { fontSize: "calc(12.5px*var(--fs-scale))", fontWeight: 600, color: "var(--text-primary)" },
    card: { border: "1px solid var(--border)", borderRadius: 10, background: "var(--surface-1)" },
  };

  function pill(color) {
    return {
      display: "inline-flex",
      alignItems: "center",
      gap: 5,
      padding: "1px 8px",
      borderRadius: 999,
      border: `1px solid color-mix(in srgb, ${color} 42%, transparent)`,
      background: `color-mix(in srgb, ${color} 13%, transparent)`,
      color,
      fontSize: "calc(11px*var(--fs-scale))",
      fontWeight: 500,
      whiteSpace: "nowrap",
    };
  }

  function dot(color, size) {
    const px = size ?? 7;
    return h("span", {
      "aria-hidden": "true",
      style: { width: px, height: px, borderRadius: 999, background: color, flex: "0 0 auto", marginTop: 5 },
    });
  }

  /** 订阅镜像：初值 + 每次 revision 推送自动重绘；项目切换时重订阅。 */
  function useMirror(projectId) {
    const [entry, setEntry] = React.useState({ status: "loading", mirror: null, revision: -1, error: null });
    React.useEffect(() => {
      if (!projectId) {
        setEntry({ status: "unbound", mirror: null, revision: -1, error: null });
        return undefined;
      }
      let alive = true;
      setEntry({ status: "loading", mirror: null, revision: -1, error: null });
      const off = subscribeMirror(storage, MIRROR_KEY, (next) => {
        if (alive) setEntry(next);
      });
      return () => {
        alive = false;
        off();
      };
    }, [projectId]);
    return entry;
  }

  function useNow(intervalMs) {
    const [now, setNow] = React.useState(() => Date.now());
    React.useEffect(() => {
      const timer = setInterval(() => setNow(Date.now()), intervalMs);
      return () => clearInterval(timer);
    }, [intervalMs]);
    return now;
  }

  function useReducedMotion() {
    return React.useMemo(() => {
      try {
        return typeof window !== "undefined" && typeof window.matchMedia === "function"
          && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      } catch {
        return false;
      }
    }, []);
  }

  function renderGraph(workflow, reduceMotion, layout) {
    if (!layout.nodes.length) return null;
    const unitById = new Map(workflow.units.map((unit) => [unit.id, unit]));
    const gate = workflow.gate;
    const children = [];

    for (const edge of layout.edges) {
      const toGate = edge.to === GATE_ID;
      const target = unitById.get(edge.to);
      let color = "var(--border-strong)";
      let flowing = false;
      let dashed = false;
      if (toGate && gate) {
        color = toneColor(gate.tone);
        dashed = gate.tone !== "ok";
        flowing = gate.tone === "warn" || gate.tone === "bad";
      } else if (target) {
        if (target.group === "running") { color = toneColor("accent"); flowing = true; dashed = true; }
        else if (target.group === "failed") { color = toneColor("bad"); }
        else if (target.group === "queued") { color = "var(--border-strong)"; dashed = true; }
        else if (target.group === "done") { color = "var(--border-strong)"; }
        else { color = "var(--border-strong)"; }
      }
      children.push(h("path", {
        key: `e:${edge.from}>${edge.to}`,
        d: edge.path,
        fill: "none",
        strokeWidth: flowing ? 1.7 : 1.2,
        strokeLinecap: "round",
        style: {
          stroke: color,
          opacity: flowing ? 0.95 : 0.75,
          ...(dashed ? { strokeDasharray: flowing ? "5 4" : "3 3" } : {}),
        },
      }, flowing && !reduceMotion
        ? h("animate", { attributeName: "stroke-dashoffset", from: "9", to: "0", dur: "0.9s", repeatCount: "indefinite" })
        : null));
    }

    for (const node of layout.nodes) {
      const isGate = node.id === GATE_ID;
      const unit = isGate ? null : unitById.get(node.id);
      if (!isGate && !unit) continue;
      const color = isGate ? toneColor(gate.tone) : unit.color;
      const pulsing = isGate ? !!gate.pulsing : unit.pulsing;
      const dashed = isGate ? gate.tone !== "ok" : unit.dashed;
      // 文字按节点宽度截断：纵向分层时节点可能比 128 窄一点。
      const fit = Math.max(8, Math.floor((node.w - 14) / 6));
      const line1 = isGate ? truncateText("验收关卡", fit) : truncateText(unit.id, fit);
      const line2 = isGate
        ? truncateText("decide_workflow", fit)
        : truncateText(`${unit.roleKnown ? unit.role : "角色未观测"} · ${unit.retried ? `重派 ${unit.attempt}` : `尝试 ${unit.attempt}`}`, fit);
      const line3 = isGate ? truncateText(gate.detail, fit) : truncateText(unit.detail, fit);

      children.push(h("g", { key: `n:${node.id}`, transform: `translate(${node.x}, ${node.y})` },
        pulsing
          ? h("rect", {
              x: -3, y: -3, width: node.w + 6, height: node.h + 6, rx: 12,
              style: { fill: "none", stroke: color, strokeWidth: 1.4 },
            }, reduceMotion ? null : h("animate", { attributeName: "opacity", values: "0.15;0.6;0.15", dur: "1.8s", repeatCount: "indefinite" }))
          : null,
        h("rect", {
          x: 0, y: 0, width: node.w, height: node.h, rx: 9,
          style: {
            fill: "var(--surface-2)",
            stroke: color,
            strokeWidth: pulsing ? 1.5 : 1.1,
            ...(dashed ? { strokeDasharray: "4 3" } : {}),
            opacity: unit && (unit.group === "cancelled" || unit.group === "queued") ? 0.85 : 1,
          },
        }),
        h("text", { x: 10, y: 21, style: { fill: "var(--text-primary)", fontSize: 11.5, fontWeight: 600 } }, line1),
        h("text", { x: 10, y: 37, style: { fill: "var(--text-secondary)", fontSize: 10 } }, line2),
        h("text", { x: 10, y: 52, style: { fill: color, fontSize: 10, fontWeight: 500 } }, line3)));
    }

    const summary = `${workflow.shortId}：${workflow.units.length} 个成员（运行中 ${workflow.counts.running}、已完成 ${workflow.counts.done}、失败 ${workflow.counts.failed}、待派发 ${workflow.counts.ready + workflow.counts.queued}）${gate ? `，验收关卡${gate.label}` : ""}`;
    return h("div", {
      // 自适应布局后图始终放得下；overflow 只作一帧之内的兜底。
      style: { ...FONT.card, padding: 6, overflowX: "auto", overflowY: "hidden" },
      "data-mod-swarm-board-graph": workflow.shortId,
      "data-mod-swarm-board-orientation": layout.orientation,
    }, h("svg", {
      role: "img",
      "aria-label": summary,
      width: layout.width,
      height: layout.height,
      viewBox: `0 0 ${layout.width} ${layout.height}`,
      style: { display: "block", fontFamily: "var(--font-sans)" },
    }, h("title", null, summary), children));
  }

  /**
   * 量容器宽度并跟着尺寸变化重排：窄面板走纵向分层（整张图放得下），
   * 宽面板放得下横向分层就用横向。宽度来自 ResizeObserver，窗口/分隔条拖动时实时生效。
   */
  function GraphCard({ workflow, reduceMotion }) {
    const wrapRef = React.useRef(null);
    const [width, setWidth] = React.useState(0);
    React.useEffect(() => {
      const node = wrapRef.current;
      if (!node) return undefined;
      const measure = () => {
        const next = Math.max(0, Math.round(node.clientWidth));
        setWidth((previous) => (previous === next ? previous : next));
      };
      measure();
      if (typeof ResizeObserver === "function") {
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
      }
      if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("resize", measure);
        return () => window.removeEventListener("resize", measure);
      }
      return undefined;
    }, [workflow.id]);
    // 卡片左右内边距 6+6 与 1px 边框各一，剩下的才是 SVG 可用的宽度。
    const inner = width > 0 ? Math.max(0, width - CARD_CHROME) : undefined;
    const layout = layoutGraph({ nodes: workflow.graph.nodes, edges: workflow.graph.edges, options: inner ? { containerWidth: inner } : {} });
    if (!layout.nodes.length) return null;
    return h("div", {
      ref: wrapRef,
      style: { display: "flex", flexDirection: "column", gap: 4, minWidth: 0 },
      "data-mod-swarm-board-measure": String(width),
    }, renderGraph(workflow, reduceMotion, layout));
  }

  /** 图例：只画当前流程出现过的状态（>=2 种才画），一行小字。 */
  function renderLegend(workflow) {
    const items = legendItems(workflow);
    if (items.length < 2) return null;
    return h("div", { "data-mod-swarm-board-legend": String(items.length), style: { display: "flex", flexWrap: "wrap", gap: "2px 10px" } },
      items.map((item) => h("span", { key: item.label, style: { display: "inline-flex", alignItems: "center", gap: 4, ...FONT.dim } },
        h("span", { "aria-hidden": "true", style: { width: 7, height: 7, borderRadius: 3, border: `1.5px solid ${item.color}`, display: "inline-block" } }),
        item.label)));
  }

  /** 要点：每条一行（长了就省略），全文放 title 里悬停可读；没有要人动手的事就整块不出现。 */
  function renderAlertList(alerts, keyPrefix) {
    if (!alerts.length) return null;
    return h("ul", { "data-mod-swarm-board-notes": String(alerts.length), style: { listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 3 } },
      alerts.map((alert, index) => h("li", {
        key: `${keyPrefix}-${index}`,
        title: alert.title ?? alert.text,
        "data-mod-swarm-board-alert": alert.tone,
        style: { display: "flex", gap: 6, alignItems: "baseline", minWidth: 0, ...FONT.body },
      },
      dot(toneColor(alert.tone), 6),
      h("span", { style: { minWidth: 0, flex: "1 1 auto", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } }, alert.text))));
  }

    /** 看板内容：镜像由触发按钮订阅后传进来（单一订阅，按钮靠它决定要不要显示）。 */
  function BoardPanel(props) {
    const entry = isObject(props && props.entry) ? props.entry : { status: "ready", mirror: emptyMirrorView(), revision: 0, error: null };
    const now = useNow(1000);
    const reduceMotion = useReducedMotion();
    const [selectedId, setSelectedId] = React.useState(null);

    const view = React.useMemo(() => classifyMirror(entry.mirror, now), [entry.mirror, now]);
    const workflows = view.workflows;
    const selected = workflows.find((workflow) => workflow.id === selectedId) ?? workflows[0] ?? null;
    const source = isObject(view.source) ? view.source : null;
    const sourceTip = source && source.tool
      ? `镜像观测于 ${view.ageMs === null ? "未知时间" : `${formatDuration(view.ageMs)}前`} · 来源 ${source.tool} · ${shortCall(source.callId)}${source.nested ? "（嵌套调用）" : ""}`
      : "还没有收到任何 workflow 工具返回";

    const children = [];

    // 头部一行：标题 + 状态徽章 + 极简新鲜度（「46 秒前」，陈旧才变 warn 并加「陈旧」）。
    const headerBits = [h("span", { key: "title", style: FONT.title }, "Workflow 运行看板")];
    if (selected) headerBits.push(h("span", { key: "status", style: pill(selected.statusColor) }, selected.statusLabel));
    headerBits.push(h("span", {
      key: "fresh",
      title: sourceTip,
      "data-mod-swarm-board-freshness": view.stale ? "stale" : "fresh",
      style: {
        ...FONT.dim,
        marginLeft: "auto",
        color: view.stale ? "var(--status-warn)" : "var(--text-muted)",
        whiteSpace: "nowrap",
      },
    }, view.ageMs === null ? "未观测" : `${formatDuration(view.ageMs)}前${view.stale ? " · 陈旧" : ""}`));
    if (typeof props?.onClear === "function") {
      headerBits.push(h("button", {
        key: "clear",
        type: "button",
        "data-mod-swarm-board-clear": "true",
        title: "清空当前项目的 workflow 看板观测记录",
        onClick: props.onClear,
        style: {
          border: 0,
          background: "transparent",
          color: "var(--text-muted)",
          padding: "1px 5px",
          borderRadius: 4,
          cursor: "pointer",
          fontFamily: "inherit",
          fontSize: "calc(11px*var(--fs-scale))",
          lineHeight: 1.4,
        },
      }, "清空"));
    }
    children.push(h("div", { key: "header", style: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 8px" } }, headerBits));

    if (!selected) {
      // 兜底分支：按钮在没有 workflow 时只显示占位，正常路径到不了这里。
      if (view.alerts.length) children.push(h("div", { key: "alerts" }, renderAlertList(view.alerts, "mirror")));
      children.push(h("span", { key: "empty", style: FONT.dim }, "还没有 workflow 观测。"));
      return h("div", { style: FONT.root, "data-mod-swarm-board": "empty" }, children);
    }

    if (workflows.length > 1) {
      children.push(h("div", { key: "chips", style: { display: "flex", flexWrap: "wrap", gap: 6 } },
        workflows.map((workflow) => {
          const active = workflow.id === selected.id;
          return h("button", {
            key: workflow.id,
            type: "button",
            "aria-pressed": active,
            title: `${workflow.id} · ${workflow.statusLabel}`,
            onClick: () => setSelectedId(workflow.id),
            style: {
              display: "inline-flex", alignItems: "center", gap: 5,
              border: `1px solid ${active ? "var(--border-strong)" : "var(--border)"}`,
              background: active ? "var(--ghost-selected)" : "transparent",
              color: active ? "var(--text-primary)" : "var(--text-secondary)",
              borderRadius: 999, padding: "2px 9px", cursor: "pointer",
              fontFamily: "inherit", fontSize: "calc(11px*var(--fs-scale))", lineHeight: 1.6,
            },
          },
          h("span", { "aria-hidden": "true", style: { width: 6, height: 6, borderRadius: 999, background: workflow.statusColor } }),
          `${workflow.shortId} · ${workflow.statusLabel}`);
        })));
    }

    // 目标一行（截断）；wf id 与完整目标只进 tooltip，不再铺一段 id/kind/objective。
    children.push(h("div", {
      key: "goal",
      "data-mod-swarm-board-goal": "true",
      title: `${selected.id} · ${selected.kind}${selected.objective ? ` · ${selected.objective}` : ""}`,
      style: { ...FONT.dim, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 },
    }, selected.objective ? `目标：${truncateText(selected.objective, 46)}` : `${selected.kind} · ${selected.shortId}`));

    const graph = selected.graph.nodes.length ? h(GraphCard, { key: "graph", workflow: selected, reduceMotion }) : null;
    if (graph) children.push(graph);
    const legend = renderLegend(selected);
    if (legend) children.push(h("div", { key: "legend" }, legend));

    // 要点：镜像级（陈旧 / 工具报错）与流程级合并，按严重程度排序，最多四条。
    const severity = { bad: 0, warn: 1, muted: 2 };
    const notes = [...view.alerts, ...selected.alerts]
      .sort((a, b) => (severity[a.tone] ?? 3) - (severity[b.tone] ?? 3))
      .slice(0, 4);
    if (entry.status === "error") {
      notes.unshift({ tone: "bad", text: `订阅失败：${oneLineText(entry.error ?? "", 30)}`, title: `订阅失败：${entry.error ?? ""}` });
    }
    if (notes.length) children.push(h("div", { key: "notes" }, renderAlertList(notes, "note")));

    return h("div", { style: FONT.root, "data-mod-swarm-board": "ready", "data-mod-swarm-board-selected": selected.id }, children);
  }

  /** 触发按钮的图标：同样 16px 画布、1.3 笔画，画成一张迷你依赖图（两个上游汇到一个下游）。 */
  function TriggerIcon() {
    return h("svg", { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" },
      h("path", { d: "M4 6.4V7.8h8M12 6.4V7.8", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round" }),
      h("path", { d: "M8 7.8v1.8", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round" }),
      h("rect", { x: 1.8, y: 1.8, width: 4.4, height: 4.4, rx: 1.2, stroke: "currentColor", strokeWidth: 1.3 }),
      h("rect", { x: 9.8, y: 1.8, width: 4.4, height: 4.4, rx: 1.2, stroke: "currentColor", strokeWidth: 1.3 }),
      h("rect", { x: 5.8, y: 9.4, width: 4.4, height: 4.4, rx: 1.2, stroke: "currentColor", strokeWidth: 1.3 }));
  }

  /**
   * 顶栏追加点（`contributes["toolbar.action"]`，`view: "boardTrigger"`）：
   * 一个 32px 图标按钮 + 原生 Popover 面板（`popover="auto"`，进浏览器顶层，不受祖先
   * overflow / transform 影响）。宿主负责排位置和错误边界，按钮样式/浮层/aria 归这里。
   *
   * 可见性：按钮常驻订阅一次 `mirror` 存储（`emitInitial` 初值 + revision 推送）。
   * 未结项 workflow 常驻显示；全部已结项后保留 `TERMINAL_RETENTION_MS`（30 分钟）再
   * 自动收起（单次定时器到期重绘，零轮询）；也可在面板右上角点「清空」立即收起。
   */
  function BoardTrigger(props) {
    const size = TRIGGER_SIZE;
    const projectId = props && typeof props.projectId === "string" ? props.projectId : null;
    const entry = useMirror(projectId);
    const [, setExpireTick] = React.useState(0);
    const visibility = mirrorTriggerVisibility(entry, Date.now());
    const visible = visibility.visible;
    const [open, setOpen] = React.useState(false);
    const [hovered, setHovered] = React.useState(false);
    const triggerRef = React.useRef(null);
    const panelRef = React.useRef(null);
    const idRef = React.useRef(null);
    if (idRef.current === null) idRef.current = `harness-swarm-board-overlay-${++overlayInstances}`;
    const panelId = idRef.current;

    React.useEffect(() => {
      if (!visibility.visible || visibility.expiresAt === null) return undefined;
      if (typeof setTimeout !== "function") return undefined;
      const delay = Math.max(0, visibility.expiresAt - Date.now()) + 50;
      const timer = setTimeout(() => setExpireTick((n) => n + 1), delay);
      return () => { if (typeof clearTimeout === "function") clearTimeout(timer); };
    }, [visibility.visible, visibility.expiresAt]);

    const place = () => {
      if (typeof window === "undefined" || typeof window.innerWidth !== "number") return;
      const trigger = triggerRef.current;
      const node = panelRef.current;
      if (!trigger || !node || typeof trigger.getBoundingClientRect !== "function") return;
      const anchor = trigger.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = typeof window.innerHeight === "number" ? window.innerHeight : 720;
      // 先按宽度上限与视口定宽/最大高，量到真实高度后再算纵向位置。
      const initial = placeOverlay(anchor, viewportWidth, viewportHeight, 0);
      node.style.width = `${initial.width}px`;
      node.style.maxHeight = `${initial.maxHeight}px`;
      const measured = typeof node.getBoundingClientRect === "function" ? node.getBoundingClientRect().height : 0;
      const placement = placeOverlay(anchor, viewportWidth, viewportHeight, measured);
      node.style.left = `${placement.left}px`;
      node.style.top = `${placement.top}px`;
    };

    const close = () => {
      const node = panelRef.current;
      if (node && typeof node.hidePopover === "function" && typeof node.matches === "function" && node.matches(":popover-open")) {
        try { node.hidePopover(); } catch { /* 已经关了 */ }
      }
      setOpen(false);
      const trigger = triggerRef.current;
      if (trigger && typeof trigger.focus === "function") trigger.focus({ preventScroll: true });
    };

    React.useEffect(() => {
      if (!visible && open) setOpen(false);
    }, [visible, open]);

    React.useEffect(() => {
      if (!open || !visible) return undefined;
      place();
      const node = panelRef.current;
      let observer;
      if (node && typeof ResizeObserver === "function") {
        observer = new ResizeObserver(place);
        observer.observe(node);
      }
      const hasWindowEvents = typeof window !== "undefined" && typeof window.addEventListener === "function";
      if (hasWindowEvents) {
        window.addEventListener("resize", place);
        window.addEventListener("scroll", place, true);
      }
      return () => {
        if (observer) observer.disconnect();
        if (hasWindowEvents) {
          window.removeEventListener("resize", place);
          window.removeEventListener("scroll", place, true);
        }
      };
    }, [open, visible]);

    // 没有 workflow 时不渲染也不占位，避免无数据项目的顶栏留出空洞。
    if (!visible) return null;

    const button = h("button", {
      ref: triggerRef,
      type: "button",
      "aria-label": "Workflow 看板",
      title: "Workflow 看板（workflow 运行依赖图）",
      "aria-haspopup": "dialog",
      "aria-expanded": open,
      "aria-controls": panelId,
      popoverTarget: panelId,
      "data-mod-swarm-board-trigger": "true",
      onClick: () => { place(); },
      onMouseEnter: () => setHovered(true),
      onMouseLeave: () => setHovered(false),
      style: {
        display: "grid",
        placeItems: "center",
        width: size,
        height: size,
        flex: "0 0 auto",
        padding: 0,
        border: 0,
        borderRadius: 6,
        cursor: "pointer",
        color: open ? "var(--text-primary)" : "var(--text-secondary)",
        background: open ? "var(--ghost-selected)" : hovered ? "var(--ghost-hover)" : "transparent",
      },
    }, h(TriggerIcon));

    const clearMirror = storage && typeof storage.delete === "function"
      ? () => {
          close();
          try { void Promise.resolve(storage.delete(MIRROR_KEY)).catch(() => {}); } catch { /* ignore */ }
        }
      : undefined;

    const panel = h("div", {
      ref: panelRef,
      id: panelId,
      popover: "auto",
      role: "dialog",
      "aria-label": "Workflow 运行看板",
      tabIndex: -1,
      "data-mod-swarm-board-popover": "true",
      onToggle: (event) => {
        const node = event && event.currentTarget;
        const visible = !!(node && typeof node.matches === "function" && node.matches(":popover-open"));
        setOpen(visible);
        if (visible) {
          place();
          if (node && typeof node.focus === "function") node.focus({ preventScroll: true });
        }
      },
      onKeyDown: (event) => {
        // 只在自己持有焦点时处理 Escape（原生 popover 的 auto 关闭已足够，这里负责不让它冒泡去「返回列表」）。
        if (!event || event.key !== "Escape" || (event.nativeEvent && event.nativeEvent.isComposing)) return;
        event.preventDefault();
        event.stopPropagation();
        close();
      },
      style: {
        position: "fixed",
        inset: "auto",
        margin: 0,
        padding: 10,
        border: 0,
        borderRadius: "var(--radius-panel, 10px)",
        background: "var(--surface-1)",
        color: "var(--text-primary)",
        boxShadow: "var(--shadow-popover)",
        overflow: "auto",
        overscrollBehavior: "contain",
        maxWidth: "calc(100vw - 16px)",
        fontFamily: "var(--font-sans)",
        fontSize: "calc(12px*var(--fs-scale))",
      },
    }, open ? h(BoardPanel, { entry, onClear: clearMirror }) : null);

    return h("span", { style: { display: "inline-flex" }, "data-mod-swarm-board-entry": "toolbar.action" }, button, panel);
  }

  return {
    chips: { boardTrigger: BoardTrigger },
  };
}
