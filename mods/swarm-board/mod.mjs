/**
 * Workflow 观测镜像（Bridge 侧）for Harness.
 *
 * Mod 读不到 `<STATE_DIR>/workflows/wf-*.json`：`$.host.introspect` 只给
 * skills / mods / threads / models，`$.workspace.read` 限项目根。所以这里只做
 * 一件事——在 `tool.result` 上侧录 workflow 工具的**返回值**，叠上
 * `$.host.introspect` 里成员线程的 state，写成一份「镜像」存进 `$.storage`
 * （key `mirror`，ref × 项目 命名空间）。浏览器入口 `ui.js` 订阅同一个 key，
 * 靠 revision 推送自动重绘。
 *
 * 严格只读：不派发、不验收、不重派、不取消、不向线程发消息、不碰核心文件。
 */

const WORKFLOW_TOOL_PATTERN = /^(spawn_workflow|get_workflow|decide_workflow|cancel_workflow)$/;

export const STORAGE_KEY = "mirror";
export const MIRROR_VERSION = 1;
export const MAX_TRACKED_WORKFLOWS = 6;
export const MAX_EVENTS_PER_WORKFLOW = 6;
export const MAX_RETRY_LOG = 6;
export const MAX_TASK_CHARS = 160;
export const MAX_MIRROR_BYTES = 24_000;
export const THREAD_CACHE_MS = 5_000;

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

function isObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function clamp(value, limit) {
  const text = typeof value === "string" ? value : String(value ?? "");
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, Math.max(0, limit - 1))}…` : flat;
}

function utf8Length(text) {
  let bytes = 0;
  for (const ch of String(text)) {
    const code = ch.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

// ---------------------------------------------------------------------------
// 解析：把 workflow 工具的返回值归一成一份观测
// ---------------------------------------------------------------------------

function normalizeUnit(raw) {
  if (!isObject(raw)) return null;
  const id = typeof raw.id === "string" && raw.id ? raw.id : null;
  if (!id) return null;
  const execution = isObject(raw.execution) ? raw.execution : null;
  const source = execution ?? raw;
  const status = typeof source.status === "string" ? source.status : typeof raw.status === "string" ? raw.status : "";
  if (!status) return null;
  const startedAt = typeof source.startedAt === "string" ? Date.parse(source.startedAt) : Number.NaN;
  const unit = {
    id,
    attempt: Number.isInteger(raw.attempt) && raw.attempt >= 0 ? raw.attempt : 0,
    status,
  };
  if (typeof raw.effectiveStatus === "string" && raw.effectiveStatus) unit.effectiveStatus = raw.effectiveStatus;
  if (typeof source.threadId === "string" && source.threadId) unit.threadId = source.threadId;
  if (typeof source.turnId === "string" && source.turnId) unit.turnId = source.turnId;
  if (typeof source.error === "string" && source.error) unit.error = clamp(source.error, 240);
  else if (typeof raw.error === "string" && raw.error) unit.error = clamp(raw.error, 240);
  if (typeof source.reply === "string") {
    unit.replyLength = source.reply.length;
    unit.replyHead = clamp(source.reply, 160);
  } else if (typeof raw.replyHead === "string") {
    unit.replyHead = clamp(raw.replyHead, 160);
    if (Number.isFinite(raw.replyLength)) unit.replyLength = raw.replyLength;
  }
  if (Array.isArray(source.artifacts)) unit.artifactCount = source.artifacts.length;
  else if (Array.isArray(raw.artifacts)) unit.artifactCount = raw.artifacts.length;
  if (Number.isFinite(startedAt)) unit.startedAt = startedAt;
  return unit;
}

function normalizeMembers(input) {
  const members = {};
  for (const raw of Array.isArray(input) ? input : []) {
    if (!isObject(raw)) continue;
    const id = typeof raw.id === "string" && raw.id ? raw.id : null;
    if (!id) continue;
    members[id] = {
      id,
      role: typeof raw.role === "string" && raw.role ? raw.role : "unknown",
      task: typeof raw.task === "string" ? clamp(raw.task, MAX_TASK_CHARS) : "",
      worktree: raw.worktree === true,
      dependsOn: Array.isArray(raw.dependsOn) ? raw.dependsOn.filter((item) => typeof item === "string") : [],
      artifactPaths: Array.isArray(raw.artifactPaths)
        ? raw.artifactPaths.filter((item) => typeof item === "string").slice(0, 8)
        : [],
    };
  }
  return members;
}

function normalizeDecision(raw) {
  if (!isObject(raw)) return null;
  const verdict = typeof raw.verdict === "string" ? raw.verdict : "";
  if (!verdict) return null;
  return { verdict, evidence: clamp(raw.evidence, 240) };
}

function readEnvelope(outputText) {
  if (typeof outputText !== "string") return null;
  const trimmed = outputText.trim();
  if (!trimmed || trimmed[0] !== "{" || trimmed[trimmed.length - 1] !== "}") return null;
  try {
    const parsed = JSON.parse(trimmed);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 归一一个 workflow 工具的返回。
 *
 * 真实形状（src/orchestration/workflows/tools.ts）：
 * - spawn_workflow / decide_workflow → 完整 Workflow 记录（含 input.members、createdAt、
 *   updatedAt、units[].execution.startedAt 等）
 * - get_workflow → summarizeWorkflow 精简视图（无 input、无时间戳）；includeDeliveries 时是完整
 *   记录；带 evidence 时是 `{ workflow, evidence }`
 * - cancel_workflow → `{ workflow, results, ownedZero, cancelProgress, units(投影) }`
 */
export function parseWorkflowObservation(tool, args, outputText, isError) {
  if (typeof tool !== "string" || !WORKFLOW_TOOL_PATTERN.test(tool)) return null;
  if (isError) return { ok: false, tool, error: clamp(outputText, 200) || "工具返回错误" };
  const data = readEnvelope(outputText);
  if (!data) return { ok: false, tool, error: "返回值不是 workflow JSON 视图（可能被截断或不是结构化输出）" };
  const wrapped = isObject(data.workflow) ? data.workflow : null;
  const view = wrapped ?? data;
  const id = typeof view.id === "string" && /^wf-[0-9a-f-]{36}$/.test(view.id) ? view.id : null;
  if (!id || !Array.isArray(view.units)) return { ok: false, tool, error: "返回内容不含 workflow 视图（缺少 id 或 units）" };

  const input = isObject(view.input) ? view.input : null;
  const full = !!input && Array.isArray(input.members) && input.members.length > 0;
  const units = [];
  for (const raw of view.units) {
    const unit = normalizeUnit(raw);
    if (unit) units.push(unit);
  }
  // cancel_workflow 的顶层 units 是 projectUnits 投影（带 effectiveStatus），
  // 而包装里的完整记录 units 没有这个派生字段。
  const projection = wrapped && Array.isArray(data.units) ? data.units : [];
  if (projection.length) {
    const byId = new Map();
    for (const raw of projection) {
      if (isObject(raw) && typeof raw.id === "string" && typeof raw.effectiveStatus === "string") byId.set(raw.id, raw.effectiveStatus);
    }
    for (const unit of units) {
      const effective = byId.get(unit.id);
      if (effective && !unit.effectiveStatus) unit.effectiveStatus = effective;
    }
  }

  const createdAt = typeof view.createdAt === "string" ? Date.parse(view.createdAt) : Number.NaN;
  const updatedAt = typeof view.updatedAt === "string" ? Date.parse(view.updatedAt) : Number.NaN;
  const observation = {
    id,
    tool,
    full,
    status: typeof view.status === "string" ? view.status : "unknown",
    revision: Number.isInteger(view.revision) && view.revision > 0 ? view.revision : 0,
    kind: typeof view.kind === "string" ? view.kind : input && typeof input.kind === "string" ? input.kind : null,
    objective: typeof view.objective === "string" ? clamp(view.objective, 200) : input && typeof input.objective === "string" ? clamp(input.objective, 200) : "",
    decision: normalizeDecision(view.decision),
    members: full ? normalizeMembers(input.members) : null,
    plan: full
      ? {
          requestId: typeof input.requestId === "string" ? clamp(input.requestId, 80) : null,
          baseCommit: typeof input.baseCommit === "string" ? input.baseCommit.slice(0, 12) : null,
          maxConcurrent: finite(input.maxConcurrent),
          memberTimeoutMs: finite(input.memberTimeoutMs),
        }
      : null,
    units,
    cancelProgress: isObject(data.cancelProgress) ? data.cancelProgress : null,
    ownedZero: typeof data.ownedZero === "boolean" ? data.ownedZero : undefined,
    evidenceNote: typeof data.evidence === "string" ? clamp(data.evidence, 160) : undefined,
  };
  if (Number.isFinite(createdAt)) observation.createdAt = createdAt;
  if (Number.isFinite(updatedAt)) observation.updatedAt = updatedAt;
  return { ok: true, tool, observation };
}

// ---------------------------------------------------------------------------
// 镜像：归并观测，跟踪状态 / 尝试次数变化
// ---------------------------------------------------------------------------

export function emptyMirror() {
  return { version: MIRROR_VERSION, observedAt: 0, observedBy: null, workflows: {}, lastToolError: null };
}

export function normalizeMirror(value) {
  if (!isObject(value) || value.version !== MIRROR_VERSION || !isObject(value.workflows)) return emptyMirror();
  const mirror = clone(value);
  mirror.observedAt = Number.isFinite(mirror.observedAt) ? mirror.observedAt : 0;
  mirror.observedBy = isObject(mirror.observedBy) ? mirror.observedBy : null;
  mirror.lastToolError = isObject(mirror.lastToolError) ? mirror.lastToolError : null;
  return mirror;
}

function countStatuses(units) {
  const counts = { done: 0, running: 0, failed: 0, pending: 0, other: 0 };
  for (const unit of units) {
    const status = unit.status === "dispatching" ? "running" : unit.status;
    if (status === "done") counts.done += 1;
    else if (status === "running") counts.running += 1;
    else if (status === "failed") counts.failed += 1;
    else if (status === "pending") counts.pending += 1;
    else counts.other += 1;
  }
  return counts;
}

function pushEvent(list, at, text) {
  list.push({ at, text: clamp(text, 160) });
  while (list.length > MAX_EVENTS_PER_WORKFLOW) list.shift();
}

function pruneWorkflows(mirror) {
  const ids = Object.keys(mirror.workflows);
  if (ids.length <= MAX_TRACKED_WORKFLOWS) return;
  ids.sort((a, b) => (mirror.workflows[b].lastObservedAt ?? 0) - (mirror.workflows[a].lastObservedAt ?? 0));
  for (const stale of ids.slice(MAX_TRACKED_WORKFLOWS)) delete mirror.workflows[stale];
}

/** 单个值的存储上限是 32 KiB：超预算时先丢最久没被观测到的 workflow，再从文本长度上降级。 */
export function enforceMirrorBudget(mirror) {
  pruneWorkflows(mirror);
  let round = 0;
  while (utf8Length(JSON.stringify(mirror)) > MAX_MIRROR_BYTES) {
    const ids = Object.keys(mirror.workflows);
    if (ids.length > 1) {
      ids.sort((a, b) => (mirror.workflows[a].lastObservedAt ?? 0) - (mirror.workflows[b].lastObservedAt ?? 0));
      delete mirror.workflows[ids[0]];
      continue;
    }
    if (!ids.length) break;
    const record = mirror.workflows[ids[0]];
    round += 1;
    if (round === 1) {
      record.events = [];
      record.retryLog = (record.retryLog ?? []).map((entry) => ({ ...entry, reason: clamp(entry.reason, 40) }));
      for (const member of Object.values(record.members ?? {})) member.task = clamp(member.task, 40);
      for (const unit of record.units ?? []) {
        if (unit.replyHead) unit.replyHead = clamp(unit.replyHead, 40);
        if (unit.error) unit.error = clamp(unit.error, 120);
      }
    } else if (round === 2) {
      record.objective = clamp(record.objective, 60);
      record.lastChangeSummary = clamp(record.lastChangeSummary, 60);
      for (const member of Object.values(record.members ?? {})) member.task = "";
      for (const unit of record.units ?? []) {
        unit.replyHead = undefined;
        delete unit.replyHead;
        if (unit.error) unit.error = clamp(unit.error, 60);
      }
    } else {
      // 极端情况：只保留状态骨架，至少让图能画。
      record.events = [];
      record.retryLog = [];
      record.members = {};
      record.hasPlan = false;
      for (const unit of record.units ?? []) {
        for (const key of ["replyHead", "threadId", "turnId", "error"]) delete unit[key];
      }
      if (utf8Length(JSON.stringify(mirror)) > MAX_MIRROR_BYTES) break;
    }
  }
  return mirror;
}

/** 只保留本 workflow 成员线程的状态，避免把项目里所有线程都塞进镜像。 */
function pickThreadStates(threads, units) {
  if (!isObject(threads)) return {};
  const out = {};
  for (const unit of units) {
    const threadId = unit.threadId;
    if (typeof threadId !== "string" || !threadId) continue;
    const entry = threads[threadId];
    if (!entry) continue;
    const state = typeof entry === "string" ? entry : typeof entry.state === "string" ? entry.state : "";
    if (state) out[threadId] = state;
  }
  return out;
}

/**
 * 把一次观测并进镜像。
 *
 * - 记录版本（revision）更旧的观测被忽略：延迟到达的摘要不能把状态回退。
 * - 相同版本只推进新鲜度（lastObservedAt / observedBy），不伪造变更事件。
 * - 成员 attempt 增加时记入 retryLog（哪个切片重派、上次为什么挂）。
 * - meta.threads 是本次 introspect 的线程状态（`{threadId: state}`），只留成员线程。
 */
export function mergeObservation(mirror, observation, meta, now) {
  const next = normalizeMirror(mirror);
  const id = observation.id;
  const previous = isObject(next.workflows[id]) ? next.workflows[id] : null;

  if (previous && observation.revision > 0 && previous.revision > 0 && observation.revision < previous.revision) {
    return { mirror: next, accepted: false, changed: false, ignored: "older-revision" };
  }

  const record = previous ?? {
    id,
    kind: observation.kind,
    objective: observation.objective,
    status: observation.status,
    revision: observation.revision,
    decision: observation.decision,
    createdAt: observation.createdAt ?? null,
    updatedAt: observation.updatedAt ?? null,
    hasPlan: false,
    members: {},
    plan: null,
    units: [],
    unitMeta: {},
    threads: {},
    retryLog: [],
    events: [],
    cancelProgress: null,
    ownedZero: undefined,
    statusSince: now,
    firstObservedAt: now,
    lastObservedAt: now,
    lastChangeAt: now,
    lastChangeSummary: "首次观测",
    lastSource: { tool: meta.tool, callId: meta.callId, nested: meta.nested === true, at: now },
  };

  const events = [];
  let changed = false;
  const summaries = [];

  if (!previous) {
    const counts = countStatuses(observation.units);
    summaries.push(`首次观测：${observation.status}（done ${counts.done} / running ${counts.running} / failed ${counts.failed} / pending ${counts.pending}）`);
    pushEvent(events, now, summaries[summaries.length - 1]);
    changed = true;
  } else if (previous.status !== observation.status) {
    summaries.push(`状态 ${previous.status} → ${observation.status}`);
    pushEvent(events, now, summaries[summaries.length - 1]);
    changed = true;
  }

  if (observation.full && observation.members) {
    const planChanged = !record.hasPlan || JSON.stringify(record.members) !== JSON.stringify(observation.members);
    record.members = observation.members;
    record.hasPlan = Object.keys(observation.members).length > 0;
    if (observation.plan) record.plan = observation.plan;
    if (planChanged && previous) pushEvent(events, now, "补齐成员计划（角色 / 依赖 / 任务）");
  }
  if (observation.kind) record.kind = observation.kind;
  if (observation.objective) record.objective = observation.objective;
  if (observation.createdAt !== undefined) record.createdAt = observation.createdAt;
  if (observation.updatedAt !== undefined) record.updatedAt = observation.updatedAt;
  if (observation.revision > 0) record.revision = observation.revision;
  if (observation.decision) {
    const changedDecision = JSON.stringify(previous?.decision ?? null) !== JSON.stringify(observation.decision);
    record.decision = observation.decision;
    if (changedDecision) {
      pushEvent(events, now, `验收结论 verdict=${observation.decision.verdict}`);
      if (!previous?.decision) summaries.push(`验收结论 verdict=${observation.decision.verdict}`);
      changed = true;
    }
  }
  if (observation.cancelProgress) record.cancelProgress = observation.cancelProgress;
  if (observation.ownedZero !== undefined) record.ownedZero = observation.ownedZero;

  // 成员状态与尝试次数
  const previousUnits = new Map((previous?.units ?? []).map((unit) => [unit.id, unit]));
  const unitMeta = {};
  const retryLog = previous?.retryLog ? clone(previous.retryLog) : [];
  const units = [];
  for (const unit of observation.units) {
    const before = previousUnits.get(unit.id) ?? null;
    const metaBefore = previous?.unitMeta?.[unit.id] ?? {};
    const statusChanged = !before || before.status !== unit.status || (before.effectiveStatus ?? "") !== (unit.effectiveStatus ?? "");
    const attemptChanged = !!before && unit.attempt > before.attempt;
    const errorChanged = !!before && (before.error ?? "") !== (unit.error ?? "");
    if (attemptChanged) {
      const reason = before.error
        ? before.error
        : before.status === "failed"
          ? "上次状态 failed（返回里没有 error 文本）"
          : `上次状态 ${before.status}`;
      retryLog.push({ unit: unit.id, from: before.attempt, to: unit.attempt, at: now, reason: clamp(reason, 120) });
      pushEvent(events, now, `成员 ${unit.id} 重派：attempt ${before.attempt} → ${unit.attempt}（${clamp(reason, 60)}）`);
      changed = true;
      summaries.push(`成员 ${unit.id} 重派到 attempt ${unit.attempt}`);
    } else if (statusChanged) {
      const from = before ? before.status : "(新)";
      pushEvent(events, now, `成员 ${unit.id}：${from} → ${unit.status}`);
      changed = true;
      summaries.push(`成员 ${unit.id} ${from} → ${unit.status}`);
    } else if (errorChanged && unit.error) {
      pushEvent(events, now, `成员 ${unit.id} 错误文本更新`);
      changed = true;
    }
    const nextMeta = {
      statusSince: statusChanged ? now : Number.isFinite(metaBefore.statusSince) ? metaBefore.statusSince : now,
    };
    if (attemptChanged) nextMeta.attemptAt = now;
    else if (Number.isFinite(metaBefore.attemptAt)) nextMeta.attemptAt = metaBefore.attemptAt;
    unitMeta[unit.id] = nextMeta;
    units.push(unit);
  }
  for (const leftover of previous?.units ?? []) {
    if (!observation.units.some((unit) => unit.id === leftover.id)) units.push(leftover);
  }
  while (retryLog.length > MAX_RETRY_LOG) retryLog.shift();

  record.units = units;
  record.unitMeta = unitMeta;
  record.retryLog = retryLog;
  record.events = [...(previous?.events ?? []), ...events].slice(-MAX_EVENTS_PER_WORKFLOW);
  record.threads = pickThreadStates(meta.threads, units);

  if (record.status !== observation.status) {
    record.statusSince = now;
  } else if (!Number.isFinite(record.statusSince)) {
    record.statusSince = now;
  }
  record.status = observation.status;
  record.lastObservedAt = now;
  record.lastSource = { tool: meta.tool, callId: meta.callId, nested: meta.nested === true, at: now };
  if (summaries.length) {
    record.lastChangeSummary = clamp(summaries.join("；"), 140);
    record.lastChangeAt = now;
  } else if (changed) {
    record.lastChangeAt = now;
  }

  next.workflows[id] = record;
  next.observedAt = now;
  next.observedBy = { tool: meta.tool, callId: meta.callId, nested: meta.nested === true, at: now };
  next.lastToolError = null;
  return { mirror: enforceMirrorBudget(next), accepted: true, changed };
}

/** 一次失败的 workflow 工具调用：只记错误文本（如 revision 冲突、成员尚未交付），不改状态。 */
export function noteToolError(mirror, tool, args, message, now) {
  const next = normalizeMirror(mirror);
  const workflowId = isObject(args) && typeof args.workflowId === "string" ? args.workflowId : "";
  next.lastToolError = {
    tool: String(tool ?? ""),
    message: clamp(message, 200),
    at: now,
    ...(workflowId ? { workflowId } : {}),
  };
  if (workflowId && isObject(next.workflows[workflowId])) next.workflows[workflowId].lastErrorAt = now;
  return { mirror: next, accepted: false, changed: true };
}

// ---------------------------------------------------------------------------
// Bridge 注册：只观测，不投影任何 UI
// ---------------------------------------------------------------------------

/** @type {import("./harness-mod.d.ts").ModRegister} */
export function register(on, $) {
  // introspect 会扫技能目录与线程记录；轮询观察时 5 秒内复用同一份线程状态。
  const threadCache = new Map();

  const scopeFor = (projectId) => ({ kind: "orchestrator", projectId: projectId ?? null, conversationId: "", issueId: null });

  const loadMirror = (projectId) => {
    try {
      const got = $.storage.get(scopeFor(projectId), STORAGE_KEY);
      return got && got.found ? normalizeMirror(got.value) : emptyMirror();
    } catch {
      return emptyMirror();
    }
  };

  const saveMirror = (projectId, mirror) => {
    try {
      $.storage.set(scopeFor(projectId), STORAGE_KEY, mirror);
    } catch {
      /* 存储写失败不能影响工具结果 */
    }
  };

  const readThreads = async (projectId) => {
    const cached = threadCache.get(projectId);
    if (cached && Date.now() - cached.at < THREAD_CACHE_MS) return cached.map;
    const map = {};
    try {
      const view = await $.host.introspect(scopeFor(projectId));
      for (const thread of view?.threads ?? []) {
        if (!isObject(thread) || typeof thread.issueId !== "string") continue;
        if (projectId && thread.projectId && thread.projectId !== projectId) continue;
        map[thread.issueId] = typeof thread.state === "string" ? thread.state : "unknown";
      }
    } catch {
      /* introspect 失败时只丢失实时线程状态，镜像仍可显示 */
    }
    threadCache.set(projectId, { at: Date.now(), map });
    return map;
  };

  on("tool.result", { tool: WORKFLOW_TOOL_PATTERN }, async (event, next) => {
    if (!WORKFLOW_TOOL_PATTERN.test(String(event.tool ?? ""))) return next();
    try {
      const projectId = event.scope?.projectId ?? null;
      if (projectId) {
        const now = Date.now();
        const mirror = loadMirror(projectId);
        const parsed = parseWorkflowObservation(event.tool, event.arguments, event.outputText, event.isError === true);
        if (parsed && parsed.ok) {
          const threads = await readThreads(projectId);
          const merged = mergeObservation(mirror, parsed.observation, { tool: event.tool, callId: event.callId, nested: event.nested === true, threads }, now);
          if (merged.accepted) saveMirror(projectId, merged.mirror);
        } else if (parsed && !parsed.ok) {
          const noted = noteToolError(mirror, event.tool, event.arguments, parsed.error, now);
          saveMirror(projectId, noted.mirror);
        }
      }
    } catch {
      /* 观测失败绝不改写工具结果 */
    }
    return next();
  });
}
