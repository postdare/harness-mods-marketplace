import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_TRACKED_WORKFLOWS,
  STORAGE_KEY,
  emptyMirror,
  enforceMirrorBudget,
  mergeObservation,
  noteToolError,
  parseWorkflowObservation,
  register,
} from "../mod.mjs";
import createMod, {
  AWAITING_DECISION_WARN_MS,
  GATE_ID,
  INACTIVE_WARN_MS,
  MIRROR_KEY,
  STALE_WINDOW_MS,
  TERMINAL_RETENTION_MS,
  TOOL_ERROR_TTL_MS,
  classifyMirror,
  classifyUnit,
  classifyWorkflow,
  formatDuration,
  layoutGraph,
  legendItems,
  mirrorEntryView,
  mirrorTriggerVisibility,
  placeOverlay,
  normalizeMirrorView,
  subscribeMirror,
  toneColor,
} from "../ui.js";

const WORKFLOW_ID = "wf-11111111-2222-3333-4444-555555555555";
const SECOND_ID = "wf-99999999-2222-3333-4444-555555555555";
const PROJECT_ID = "prj_0123456789abcdef";
const T0 = Date.parse("2026-12-15T14:00:00.000Z");

// ---------------------------------------------------------------------------
// 夹具：与 src/orchestration/workflows/tools.ts 的真实返回同形
// ---------------------------------------------------------------------------

function plan(overrides = {}) {
  return {
    requestId: "req-wf-1",
    objective: "把 workflow 运行看板做出来",
    kind: "swarm",
    maxConcurrent: 3,
    memberTimeoutMs: 0,
    members: [
      { id: "ctx", role: "worker", task: "查证字段", worktree: false, dependsOn: [] },
      { id: "probe", role: "worker", task: "核实可行性", worktree: false, dependsOn: [] },
      { id: "mod", role: "worker", task: "写 Mod", worktree: false, dependsOn: ["ctx", "probe"] },
      { id: "agg", role: "aggregator", task: "汇总报告", worktree: false, dependsOn: ["mod"] },
    ],
    ...overrides,
  };
}

function runningUnits() {
  return [
    { id: "ctx", attempt: 0, execution: { status: "done", threadId: "d-wf-aaaaaaaaaaaaaaaaaaaa", turnId: "turn-1", reply: "查证完毕" } },
    { id: "probe", attempt: 0, execution: { status: "running", threadId: "d-wf-bbbbbbbbbbbbbbbbbbbb", requestId: "workflow:wf:probe:0", turnId: "turn-2", startedAt: "2026-12-15T14:02:00.000Z" } },
    { id: "mod", attempt: 0, execution: { status: "pending" } },
    { id: "agg", attempt: 0, execution: { status: "pending" } },
  ];
}

function fullWorkflow(overrides = {}) {
  return {
    version: 1,
    id: WORKFLOW_ID,
    projectId: PROJECT_ID,
    revision: 3,
    input: plan(),
    inputHash: "a".repeat(64),
    status: "running",
    createdAt: "2026-12-15T14:00:00.000Z",
    updatedAt: "2026-12-15T14:05:00.000Z",
    units: runningUnits(),
    decision: null,
    ...overrides,
  };
}

/** summarizeWorkflow 精简视图：无 input、无时间戳、无 startedAt。 */
function summaryView(overrides = {}) {
  return {
    id: WORKFLOW_ID,
    kind: "swarm",
    status: "running",
    revision: 3,
    objective: "把 workflow 运行看板做出来",
    decision: null,
    units: [
      { id: "ctx", attempt: 0, status: "done", threadId: "d-wf-aaaaaaaaaaaaaaaaaaaa", turnId: "turn-1", replyHead: "查证完毕", replyLength: 4 },
      { id: "probe", attempt: 0, status: "running", threadId: "d-wf-bbbbbbbbbbbbbbbbbbbb", turnId: "turn-2" },
      { id: "mod", attempt: 0, status: "pending" },
      { id: "agg", attempt: 0, status: "pending" },
    ],
    ...overrides,
  };
}

function observe(tool, payload, args = {}) {
  const parsed = parseWorkflowObservation(tool, args, JSON.stringify(payload), false);
  assert.equal(parsed.ok, true, `parse failed: ${parsed.error}`);
  return parsed.observation;
}

function meta(tool = "get_workflow", extra = {}) {
  return { tool, callId: "call-1234567890", nested: false, ...extra };
}

function mergeAll(steps) {
  let mirror = emptyMirror();
  for (const step of steps) {
    const merged = mergeObservation(mirror, step.observation, step.meta ?? meta(step.tool), step.now);
    mirror = merged.mirror;
    if (step.expectAccepted !== undefined) assert.equal(merged.accepted, step.expectAccepted);
  }
  return mirror;
}

/** 一个成员各状态齐全的镜像，用来测归类与布局。 */
function richMirror(now = T0) {
  const awaiting = summaryView({
    status: "awaiting-decision",
    revision: 9,
    units: [
      { id: "ctx", attempt: 0, status: "done", threadId: "d-wf-aaaaaaaaaaaaaaaaaaaa", replyHead: "查证完毕", replyLength: 4 },
      { id: "probe", attempt: 1, status: "done", threadId: "d-wf-bbbbbbbbbbbbbbbbbbbb", replyHead: "两次才成", replyLength: 4 },
      { id: "mod", attempt: 0, status: "done", threadId: "d-wf-cccccccccccccccccccc" },
      { id: "agg", attempt: 0, status: "done", threadId: "d-wf-dddddddddddddddddddd" },
    ],
  });
  return mergeAll([
    { tool: "spawn_workflow", observation: observe("spawn_workflow", fullWorkflow()), now },
    {
      tool: "get_workflow",
      observation: observe("get_workflow", summaryView({
        status: "blocked",
        revision: 8,
        units: [
          { id: "ctx", attempt: 0, status: "done", threadId: "d-wf-aaaaaaaaaaaaaaaaaaaa" },
          { id: "probe", attempt: 0, status: "failed", threadId: "d-wf-bbbbbbbbbbbbbbbbbbbb", error: "模型失败：context 超限" },
          { id: "mod", attempt: 0, status: "pending" },
          { id: "agg", attempt: 0, status: "pending" },
        ],
      })),
      now: now + 30_000,
    },
    {
      tool: "decide_workflow",
      observation: observe("decide_workflow", fullWorkflow({
        status: "awaiting-decision",
        revision: 9,
        units: [
          { id: "ctx", attempt: 0, execution: { status: "done", threadId: "d-wf-aaaaaaaaaaaaaaaaaaaa", turnId: "t1", reply: "ok" } },
          { id: "probe", attempt: 1, execution: { status: "done", threadId: "d-wf-bbbbbbbbbbbbbbbbbbbb", turnId: "t2", reply: "ok" } },
          { id: "mod", attempt: 0, execution: { status: "done", threadId: "d-wf-cccccccccccccccccccc", turnId: "t3", reply: "ok" } },
          { id: "agg", attempt: 0, execution: { status: "done", threadId: "d-wf-dddddddddddddddddddd", turnId: "t4", reply: "ok" } },
        ],
      })),
      meta: meta("decide_workflow", { threads: { "d-wf-bbbbbbbbbbbbbbbbbbbb": "idle" } }),
      now: now + 90_000,
    },
  ]);
}

// ---------------------------------------------------------------------------
// Bridge 侧：解析
// ---------------------------------------------------------------------------

test("解析 spawn_workflow 完整记录：计划、attempt、startedAt、threadId", () => {
  const observation = observe("spawn_workflow", fullWorkflow());
  assert.equal(observation.full, true);
  assert.equal(observation.id, WORKFLOW_ID);
  assert.equal(observation.revision, 3);
  assert.deepEqual(Object.keys(observation.members), ["ctx", "probe", "mod", "agg"]);
  assert.deepEqual(observation.members.mod.dependsOn, ["ctx", "probe"]);
  assert.equal(observation.members.agg.role, "aggregator");
  assert.equal(observation.plan.maxConcurrent, 3);
  assert.equal(observation.plan.memberTimeoutMs, 0);
  assert.equal(observation.createdAt, T0);
  assert.equal(observation.units.find((unit) => unit.id === "probe").startedAt, Date.parse("2026-12-15T14:02:00.000Z"));
});

test("解析 get_workflow 精简视图、includeDeliveries 与 evidence 包装", () => {
  const summary = observe("get_workflow", summaryView());
  assert.equal(summary.full, false);
  assert.equal(summary.members, null);
  assert.equal(summary.units.find((unit) => unit.id === "probe").startedAt, undefined);

  const full = observe("get_workflow", fullWorkflow({ revision: 4 }), { includeDeliveries: true });
  assert.equal(full.full, true);
  assert.equal(full.revision, 4);

  const evidence = observe("get_workflow", { workflow: summaryView({ revision: 5 }), evidence: "task.md 全文" }, { evidence: "task.md" });
  assert.equal(evidence.revision, 5);
  assert.equal(evidence.evidenceNote, "task.md 全文");
});

test("解析 cancel_workflow：用顶层投影补 effectiveStatus", () => {
  const cancelled = fullWorkflow({ status: "cancelled", revision: 7 });
  cancelled.cancel = { requestedAt: "2026-12-15T14:10:00.000Z", units: {} };
  const payload = {
    workflow: cancelled,
    results: [{ unitId: "probe", interrupted: true }],
    ownedZero: false,
    cancelProgress: { probe: { phase: "stopRequested", result: "已发出停止请求" } },
    units: [
      { id: "ctx", attempt: 0, status: "done" },
      { id: "probe", attempt: 0, status: "running", effectiveStatus: "cancelling" },
      { id: "mod", attempt: 0, status: "pending" },
      { id: "agg", attempt: 0, status: "pending" },
    ],
  };
  const observation = observe("cancel_workflow", payload, { workflowId: WORKFLOW_ID, revision: 6 });
  assert.equal(observation.units.find((unit) => unit.id === "probe").effectiveStatus, "cancelling");
  assert.equal(observation.cancelProgress.probe.phase, "stopRequested");
  assert.equal(observation.ownedZero, false);
});

test("错误返回、截断文本和非 workflow 工具都不产出假观测", () => {
  const failed = parseWorkflowObservation("decide_workflow", { workflowId: WORKFLOW_ID }, "成员尚未全部交付", true);
  assert.equal(failed.ok, false);
  assert.equal(failed.error, "成员尚未全部交付");
  assert.equal(parseWorkflowObservation("get_workflow", {}, "<html>502</html>", false).ok, false);
  assert.equal(parseWorkflowObservation("get_workflow", {}, JSON.stringify({ id: "x", units: [] }), false).ok, false);
  assert.equal(parseWorkflowObservation("bash", {}, "{}", false), null);
  assert.equal(parseWorkflowObservation("spawn_workflow", {}, '{"version":1} trailing', false).ok, false);
});

// ---------------------------------------------------------------------------
// Bridge 侧：归并
// ---------------------------------------------------------------------------

test("首次观测建立镜像：新鲜度、状态起点与来源", () => {
  const mirror = mergeAll([{ tool: "spawn_workflow", observation: observe("spawn_workflow", fullWorkflow()), now: T0 }]);
  assert.equal(mirror.observedAt, T0);
  assert.equal(mirror.observedBy.tool, "spawn_workflow");
  const record = mirror.workflows[WORKFLOW_ID];
  assert.equal(record.status, "running");
  assert.equal(record.statusSince, T0);
  assert.equal(record.hasPlan, true);
  assert.equal(record.plan.maxConcurrent, 3);
  assert.equal(record.unitMeta.probe.statusSince, T0);
  assert.match(record.lastChangeSummary, /首次观测/);
});

test("精简视图不抹掉已学到的计划，且只留成员线程状态", () => {
  const mirror = mergeAll([
    {
      tool: "spawn_workflow",
      observation: observe("spawn_workflow", fullWorkflow()),
      meta: meta("spawn_workflow", { threads: { "d-wf-bbbbbbbbbbbbbbbbbbbb": "active", "d-other": "idle" } }),
      now: T0,
    },
    {
      tool: "get_workflow",
      observation: observe("get_workflow", summaryView({ revision: 4 })),
      meta: meta("get_workflow", { threads: { "d-wf-bbbbbbbbbbbbbbbbbbbb": "idle" } }),
      now: T0 + 30_000,
    },
  ]);
  const record = mirror.workflows[WORKFLOW_ID];
  assert.equal(record.hasPlan, true);
  assert.deepEqual(record.members.mod.dependsOn, ["ctx", "probe"]);
  assert.deepEqual(record.threads, { "d-wf-bbbbbbbbbbbbbbbbbbbb": "idle" }, "非成员线程不进镜像");
  assert.equal(record.revision, 4);
});

test("状态推进与重派：attempt 增加写入 retryLog 并带上一次失败原因", () => {
  const mirror = richMirror();
  const record = mirror.workflows[WORKFLOW_ID];
  assert.equal(record.status, "awaiting-decision");
  assert.equal(record.statusSince, T0 + 90_000);
  assert.equal(record.retryLog.length, 1);
  assert.deepEqual(record.retryLog[0], { unit: "probe", from: 0, to: 1, at: T0 + 90_000, reason: "模型失败：context 超限" });
  assert.equal(record.units.find((unit) => unit.id === "probe").attempt, 1);
  assert.ok(record.events.some((event) => /成员 probe 重派：attempt 0 → 1/.test(event.text)));
  assert.match(record.lastChangeSummary, /状态 blocked → awaiting-decision/);
});

test("更旧的 revision 被忽略；相同 revision 只推新鲜度", () => {
  const first = mergeObservation(emptyMirror(), observe("get_workflow", summaryView({ status: "awaiting-decision", revision: 12 })), meta(), T0);
  const older = mergeObservation(first.mirror, observe("get_workflow", summaryView({ status: "running", revision: 9 })), meta(), T0 + 10_000);
  assert.equal(older.accepted, false);
  assert.equal(older.ignored, "older-revision");
  assert.equal(older.mirror.workflows[WORKFLOW_ID].status, "awaiting-decision");
  assert.equal(older.mirror.observedAt, T0, "被忽略的观测不能刷新新鲜度");

  const same = mergeObservation(first.mirror, observe("get_workflow", summaryView({ status: "awaiting-decision", revision: 12 })), meta(), T0 + 20_000);
  assert.equal(same.accepted, true);
  assert.equal(same.changed, false);
  assert.equal(same.mirror.observedAt, T0 + 20_000);
  assert.equal(same.mirror.workflows[WORKFLOW_ID].lastChangeAt, T0);
});

test("工具报错只记错误文本，成功观测会清掉它", () => {
  const first = mergeObservation(emptyMirror(), observe("get_workflow", summaryView()), meta(), T0);
  const noted = noteToolError(first.mirror, "decide_workflow", { workflowId: WORKFLOW_ID }, "成员尚未全部交付", T0 + 5_000);
  assert.equal(noted.mirror.lastToolError.message, "成员尚未全部交付");
  assert.equal(noted.mirror.workflows[WORKFLOW_ID].status, "running", "工具报错不能改状态");
  const cleared = mergeObservation(noted.mirror, observe("get_workflow", summaryView()), meta(), T0 + 10_000);
  assert.equal(cleared.mirror.lastToolError, null);
});

test("镜像有界：最多 6 个 workflow，且始终压在单个值 32 KiB 以内", () => {
  let mirror = emptyMirror();
  for (let index = 0; index < 10; index += 1) {
    const id = `wf-00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    const observation = observe("get_workflow", summaryView({ id, revision: 1 }));
    mirror = mergeObservation(mirror, observation, meta(), T0 + index * 1_000).mirror;
  }
  assert.ok(Object.keys(mirror.workflows).length <= MAX_TRACKED_WORKFLOWS);
  assert.ok(mirror.workflows["wf-00000000-0000-4000-8000-000000000009"], "最近观测的必须保留");

  // 真实体积：6 个 12 成员的长文本 workflow 走归一后再塞进镜像
  let fat = emptyMirror();
  for (let index = 0; index < 8; index += 1) {
    const id = `wf-00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
    const members = Array.from({ length: 12 }, (_, memberIndex) => ({
      id: `m${memberIndex}`,
      role: "worker",
      task: "任务".repeat(120),
      worktree: true,
      dependsOn: memberIndex ? [`m${memberIndex - 1}`] : [],
    }));
    const units = members.map((member) => ({ id: member.id, attempt: 0, execution: { status: "done", threadId: `d-wf-${member.id}`.padEnd(25, "0"), turnId: "t", reply: "很长".repeat(600) } }));
    const observation = observe("get_workflow", fullWorkflow({ id, status: "awaiting-decision", revision: 20 + index, input: plan({ objective: "目标".repeat(150), members }), units }));
    const threads = Object.fromEntries(members.map((member) => [`d-wf-${member.id}`.padEnd(25, "0"), "idle"]));
    fat = mergeObservation(fat, observation, meta("get_workflow", { threads }), T0 + index * 1_000).mirror;
  }
  const bytes = Buffer.byteLength(JSON.stringify(fat), "utf8");
  assert.ok(bytes <= 24_000, `镜像仍有 ${bytes} 字节，超过 24 KiB 预算`);
  assert.ok(Object.keys(fat.workflows).length >= 1 && Object.keys(fat.workflows).length <= MAX_TRACKED_WORKFLOWS);
  assert.ok(fat.workflows["wf-00000000-0000-4000-8000-000000000007"], "最近观测的必须保留");
});

// ---------------------------------------------------------------------------
// Bridge 接线（假宿主：只提供 storage + host.introspect）
// ---------------------------------------------------------------------------

function fakeHost({ threads = [] } = {}) {
  const handlers = new Map();
  const bucket = new Map();
  const touched = new Set();
  const record = { introspectCalls: 0 };
  const capabilities = {
    storage: {
      get(scope, key) {
        assert.equal(scope.projectId, PROJECT_ID);
        return bucket.has(key) ? { found: true, value: bucket.get(key), revision: 1 } : { found: false, revision: 1 };
      },
      set(scope, key, value) {
        assert.equal(scope.projectId, PROJECT_ID);
        bucket.set(key, JSON.parse(JSON.stringify(value)));
        return { revision: 2 };
      },
    },
    host: {
      async introspect() {
        record.introspectCalls += 1;
        return { projectId: PROJECT_ID, threads };
      },
    },
  };
  // 任何未声明的能力（如 ui.panel / clock）被访问就记下来，由用例断言没有发生。
  const $ = new Proxy(capabilities, {
    get(target, prop) {
      touched.add(String(prop));
      return target[prop];
    },
  });
  const on = (event, matcher, handler) => { handlers.set(event, handler ?? matcher); };
  register(on, $);
  return { handlers, bucket, record, touched };
}

const SCOPE = { kind: "orchestrator", projectId: PROJECT_ID, conversationId: "7", issueId: null };

test("接线：tool.result 观测落盘，结果原样透传，且只用 storage 与 host 能力", async () => {
  const { handlers, bucket, touched, record } = fakeHost({
    threads: [{ issueId: "d-wf-bbbbbbbbbbbbbbbbbbbb", state: "active", projectId: PROJECT_ID }],
  });
  const handler = handlers.get("tool.result");
  assert.ok(handler);
  const sentinel = { isError: false, outputText: "unchanged" };
  const result = await handler({
    scope: SCOPE,
    tool: "spawn_workflow",
    callId: "call-1234567890",
    arguments: { plan: "{}" },
    nested: false,
    isError: false,
    outputText: JSON.stringify(fullWorkflow()),
    diagnostics: [],
  }, async () => sentinel);
  assert.equal(result, sentinel, "工具结果必须原样透传");

  const mirror = bucket.get(STORAGE_KEY);
  assert.equal(mirror.observedAt > 0, true);
  assert.equal(mirror.observedBy.tool, "spawn_workflow");
  assert.equal(mirror.workflows[WORKFLOW_ID].hasPlan, true);
  assert.deepEqual(mirror.workflows[WORKFLOW_ID].threads, { "d-wf-bbbbbbbbbbbbbbbbbbbb": "active" });
  assert.deepEqual([...touched].sort(), ["host", "storage"], "旧版的 ui.panel / clock / ui.action 已经删掉");
  assert.equal(record.introspectCalls, 1);
});

test("接线：非 workflow 工具、非项目作用域与解析失败都不产生副作用", async () => {
  const { handlers, bucket } = fakeHost();
  const handler = handlers.get("tool.result");
  const sentinel = { isError: false, outputText: "kept" };
  assert.equal(await handler({ scope: SCOPE, tool: "bash", callId: "c1", arguments: {}, nested: false, isError: false, outputText: "ok", diagnostics: [] }, async () => sentinel), sentinel);
  assert.equal(await handler({ scope: { ...SCOPE, projectId: null }, tool: "get_workflow", callId: "c2", arguments: {}, nested: false, isError: false, outputText: JSON.stringify(summaryView()), diagnostics: [] }, async () => sentinel), sentinel);
  assert.equal(bucket.has(STORAGE_KEY), false, "barnone 工具与无项目作用域不写镜像");

  await handler({
    scope: SCOPE, tool: "decide_workflow", callId: "c3", arguments: { workflowId: WORKFLOW_ID },
    nested: false, isError: true, outputText: "工作流不存在", diagnostics: [],
  }, async () => sentinel);
  const mirror = bucket.get(STORAGE_KEY);
  assert.equal(mirror.lastToolError.message, "工作流不存在");
  assert.equal(mirror.workflows[WORKFLOW_ID], undefined);
});

// ---------------------------------------------------------------------------
// 浏览器侧：读取与订阅
// ---------------------------------------------------------------------------

function fakeStorage(initial) {
  const listeners = new Set();
  const record = { subscribeCalls: 0, unsubscribes: 0 };
  let entry = initial ?? { found: false, revision: 1 };
  return {
    record,
    subscribe(key, listener, options) {
      assert.equal(key, MIRROR_KEY);
      record.subscribeCalls += 1;
      assert.equal(options?.emitInitial, true, "需要初值，否则重开标签页是空的");
      const sub = (next) => listener(next);
      listeners.add(sub);
      if (options?.emitInitial) sub(entry);
      return () => { listeners.delete(sub); record.unsubscribes += 1; };
    },
    push(next) { entry = next; for (const listener of [...listeners]) listener(next); },
    get listenerCount() { return listeners.size; },
  };
}

test("存储条目归一：未找到是空态，损坏值退化为空镜像，错误保留", () => {
  assert.equal(mirrorEntryView({ found: false, revision: 3 }).status, "empty");
  assert.equal(mirrorEntryView(undefined).status, "empty");
  const ready = mirrorEntryView({ found: true, revision: 4, value: { version: 1, observedAt: T0, observedBy: { tool: "get_workflow" }, workflows: {}, lastToolError: null } });
  assert.equal(ready.status, "ready");
  assert.equal(ready.revision, 4);
  assert.equal(mirrorEntryView({ found: true, revision: 5, value: "垃圾" }).status, "ready");
  assert.deepEqual(Object.keys(mirrorEntryView({ found: true, revision: 5, value: "垃圾" }).mirror.workflows), []);
  assert.equal(mirrorEntryView({ error: "读取失败" }).status, "error");
  assert.equal(normalizeMirrorView({ version: 2, workflows: {} }).version, 1);
});

test("订阅：emitInitial 拿初值，只接受更高 revision，取消后不再回调", () => {
  const storage = fakeStorage({ found: true, revision: 2, value: { version: 1, observedAt: T0, observedBy: null, workflows: {}, lastToolError: null } });
  const seen = [];
  const off = subscribeMirror(storage, MIRROR_KEY, (view) => seen.push(view));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].status, "ready");
  assert.equal(seen[0].revision, 2);

  storage.push({ found: true, revision: 2, value: { version: 1, observedAt: T0, observedBy: null, workflows: {}, lastToolError: null } });
  assert.equal(seen.length, 1, "同 revision 的重复推送不能再回调");

  storage.push({ found: true, revision: 3, value: { version: 1, observedAt: T0 + 1, observedBy: null, workflows: {}, lastToolError: null } });
  assert.equal(seen.length, 2);
  assert.equal(seen[1].revision, 3);

  storage.push({ found: true, revision: 1, value: { version: 1, observedAt: T0, observedBy: null, workflows: {}, lastToolError: null } });
  assert.equal(seen.length, 2, "旧 revision 不能把界面拉回去");

  off();
  off();
  assert.equal(storage.record.unsubscribes, 1, "取消函数必须幂等");
  assert.equal(storage.listenerCount, 0);
  storage.push({ found: true, revision: 9, value: null });
  assert.equal(seen.length, 2);
});

test("订阅：宿主缺少 subscribe 或订阅抛错时给出错误态而不是崩溃", () => {
  const seen = [];
  subscribeMirror(null, MIRROR_KEY, (view) => seen.push(view));
  assert.equal(seen[0].status, "error");
  const throwing = { subscribe() { throw new Error("未信任或未启用"); } };
  const off = subscribeMirror(throwing, MIRROR_KEY, (view) => seen.push(view));
  assert.equal(seen[1].status, "error");
  assert.match(seen[1].error, /未信任或未启用/);
  off();
});

// ---------------------------------------------------------------------------
// 浏览器侧：状态归类
// ---------------------------------------------------------------------------

function unitOf(id, patch = {}) {
  return { id, status: "pending", attempt: 0, dependsOn: [], ...patch };
}

function classifyOne(unit, extraUnits = [], context = {}) {
  const all = [unit, ...extraUnits];
  const byId = Object.fromEntries(all.map((item) => [item.id, item]));
  return classifyUnit(unit, { now: T0, byId, members: {}, unitMeta: {}, threads: {}, observedAt: T0, ...context });
}

test("成员状态归类：待派发 / 等依赖 / 运行中 / 已完成 / 失败 / 已取消", () => {
  const done = unitOf("ctx", { status: "done" });
  const ready = classifyOne(unitOf("a", { dependsOn: ["ctx"] }), [done]);
  assert.equal(ready.group, "ready");
  assert.equal(ready.label, "待派发");
  const queued = classifyOne(unitOf("b", { dependsOn: ["x"] }), [unitOf("x", { status: "running" })]);
  assert.equal(queued.group, "queued");
  assert.equal(queued.label, "等依赖");
  assert.deepEqual(queued.waitingFor, ["x"]);
  assert.match(queued.detail, /等 x/);
  assert.equal(queued.dashed, true);

  const running = classifyOne(unitOf("r", { status: "running", startedAt: T0 }));
  assert.equal(running.group, "running");
  assert.equal(running.tone, "accent");
  assert.equal(running.pulsing, true);

  const dispatching = classifyOne(unitOf("d", { status: "dispatching" }));
  assert.equal(dispatching.group, "running");
  assert.equal(dispatching.label, "派发中");

  const failed = classifyOne(unitOf("f", { status: "failed", error: "模型失败：超限" }));
  assert.equal(failed.group, "failed");
  assert.equal(failed.tone, "bad");
  assert.equal(failed.error, "模型失败：超限");

  assert.equal(classifyOne(unitOf("c", { status: "running", effectiveStatus: "cancelling" })).label, "取消中");
  assert.equal(classifyOne(unitOf("c2", { status: "done" })).group, "done");
  assert.equal(classifyOne(unitOf("c3", { status: "running", effectiveStatus: "cancelled" })).group, "cancelled");
});

test("成员归类：运行时长、久无活动、线程状态不一致、重派标记", () => {
  const startedAt = T0 - 11 * 60_000;
  const inactive = classifyOne(unitOf("p", { status: "running", startedAt, attempt: 1, threadId: "d-wf-p" }), [], {
    threads: { "d-wf-p": "idle" },
    retryReason: () => "模型失败：context 超限",
  });
  assert.equal(inactive.inactive, true);
  assert.equal(inactive.pulsing, false, "久无活动的节点不再假装在流动");
  assert.match(inactive.detail, /久无活动/);
  assert.equal(inactive.threadMismatch, true);
  assert.equal(inactive.retried, true);
  assert.equal(inactive.retryReason, "模型失败：context 超限");

  const fresh = classifyOne(unitOf("q", { status: "running", startedAt: T0 - 2 * 60_000, threadId: "d-wf-q" }), [], { threads: { "d-wf-q": "active" } });
  assert.equal(fresh.inactive, false);
  assert.equal(fresh.threadMismatch, false);
  assert.match(fresh.detail, /运行中 2 分/);

  // 精简视图没有 startedAt：退化为「首次观测到 running 的时间」
  const fallback = classifyOne(unitOf("s", { status: "running" }), [], { observedAt: T0 - (INACTIVE_WARN_MS + 1_000) });
  assert.equal(fallback.inactive, true);
});

test("workflow 归类：验收关卡、停滞阈值与要点", () => {
  const mirror = richMirror();
  const record = mirror.workflows[WORKFLOW_ID];
  const ok = classifyWorkflow(record, T0 + 90_000 + 30_000);
  assert.equal(ok.statusLabel, "等待验收");
  assert.equal(ok.statusTone, "warn");
  assert.equal(ok.gate.id, GATE_ID);
  assert.equal(ok.gate.tone, "warn");
  assert.equal(ok.gate.stalled, false);
  assert.match(ok.gate.detail, /已等待 30 秒/);
  assert.equal(ok.counts.done, 4);
  assert.equal(ok.counts.total, 4);
  // 还没到停滞阈值：不刷「等待验收」告警（关卡节点自己写着「已等待 30 秒」）
  assert.equal(ok.alerts.some((alert) => /等待验收/.test(alert.text)), false, "未停滞时不加等待验收告警");
  const retryAlert = ok.alerts.find((alert) => /重派/.test(alert.text));
  assert.ok(retryAlert, "重派要在要点里出现");
  assert.equal(retryAlert.text, "probe 重派 0→1：模型失败：context 超限", "短句一行");
  assert.match(retryAlert.title, /重派：probe attempt 0 → 1（模型失败：context 超限）/, "全文留在 tooltip");

  const stalled = classifyWorkflow(record, T0 + 90_000 + AWAITING_DECISION_WARN_MS + 60_000);
  assert.equal(stalled.gate.stalled, true);
  assert.match(stalled.gate.detail, /已停滞/);
  const stalledAlert = stalled.alerts.find((alert) => /等待验收/.test(alert.text));
  assert.ok(stalledAlert, "停滞才出等待验收告警");
  assert.match(stalledAlert.text, /^等待验收停滞 /);
  assert.match(stalledAlert.title, /需要 decide_workflow 才能推进/);

  // 依赖图：4 个成员 + 验收关卡，叶子 agg 连到关卡
  assert.deepEqual(ok.graph.nodes, ["ctx", "probe", "mod", "agg", GATE_ID]);
  assert.ok(ok.graph.edges.some((edge) => edge.from === "mod" && edge.to === "agg"));
  const gateEdges = ok.graph.edges.filter((edge) => edge.to === GATE_ID);
  assert.deepEqual(gateEdges.map((edge) => edge.from), ["agg"]);
});

test("workflow 归类：blocked / completed / cancelled 与运行中（无关卡）", () => {
  const base = mergeAll([{ tool: "spawn_workflow", observation: observe("spawn_workflow", fullWorkflow()), now: T0 }]).workflows[WORKFLOW_ID];
  assert.equal(classifyWorkflow({ ...base, status: "running" }, T0).gate, null, "还在跑时图上不出现验收关卡");

  const blocked = classifyWorkflow({ ...base, status: "blocked", decision: null }, T0);
  assert.equal(blocked.statusLabel, "阻塞");
  assert.equal(blocked.gate.tone, "bad");
  const blockedAlert = blocked.alerts.find((alert) => /^阻塞 · /.test(alert.text));
  assert.ok(blockedAlert, `阻塞要有要点：${JSON.stringify(blocked.alerts.map((alert) => alert.text))}`);
  assert.match(blockedAlert.title, /blocked 且无 decision/);
  assert.match(blockedAlert.title, /decide_workflow\(retryUnit\)/, "重派办法在 tooltip 里");

  const withDecision = classifyWorkflow({ ...base, status: "blocked", decision: { verdict: "ISSUES", evidence: "缺验证" } }, T0);
  const decisionAlert = withDecision.alerts.find((alert) => /decision=ISSUES/.test(alert.text));
  assert.equal(decisionAlert.text, "阻塞 · decision=ISSUES");
  assert.match(decisionAlert.title, /decision=ISSUES：缺验证/);

  const completed = classifyWorkflow({ ...base, status: "completed", decision: { verdict: "PASS", evidence: "已核验" } }, T0);
  assert.equal(completed.statusLabel, "已完成");
  assert.equal(completed.gate.tone, "ok");

  const cancelled = classifyWorkflow({ ...base, status: "cancelled", ownedZero: true, cancelProgress: { probe: { phase: "terminalConfirmed" } } }, T0);
  assert.equal(cancelled.statusLabel, "已取消");
  assert.equal(cancelled.gate.tone, "muted");
});

test("镜像归类：活跃优先排序、陈旧窗口与工具报错有效期", () => {
  const mirror = richMirror();
  const second = mergeObservation(mirror, observe("get_workflow", summaryView({ id: SECOND_ID, status: "running", revision: 1 })), meta(), T0 + 100_000).mirror;
  const view = classifyMirror(second, T0 + 120_000);
  assert.equal(view.ageMs, 20_000);
  assert.equal(view.stale, false);
  assert.equal(view.workflows.length, 2);
  assert.equal(view.workflows[0].id, SECOND_ID, "两个都活跃时，最近观测的在前");

  // 已完成流程即使比活跃流程更晚被观测，也要排在后面
  const withDone = mergeObservation(second, observe("get_workflow", summaryView({ id: "wf-77777777-2222-3333-4444-555555555555", status: "completed", revision: 1 })), meta(), T0 + 110_000).mirror;
  const ordered = classifyMirror(withDone, T0 + 120_000);
  assert.equal(ordered.workflows.length, 3);
  assert.equal(ordered.workflows[2].status, "completed", "非活跃流程排在活跃流程之后");

  const stale = classifyMirror(second, T0 + 100_000 + STALE_WINDOW_MS + 1_000);
  assert.equal(stale.stale, true);
  const staleAlert = stale.alerts.find((alert) => /未更新/.test(alert.text));
  assert.ok(staleAlert, "陈旧要有要点");
  assert.match(staleAlert.text, /^镜像 .* 未更新$/, "短句一行");
  assert.match(staleAlert.title, /get_workflow/, "怎么变新写在 tooltip 里");

  const empty = classifyMirror(null, T0);
  assert.equal(empty.ageMs, null);
  assert.equal(empty.stale, true);
  assert.equal(empty.workflows.length, 0);
  assert.equal(empty.alerts[0].text, "还没有 workflow 观测");

  const errored = noteToolError(second, "decide_workflow", { workflowId: WORKFLOW_ID }, "工作流版本冲突", T0 + 110_000).mirror;
  const errorAlert = classifyMirror(errored, T0 + 115_000).alerts.find((alert) => /decide_workflow/.test(alert.text));
  assert.equal(errorAlert.text, "decide_workflow：工作流版本冲突");
  assert.match(errorAlert.title, /报错：工作流版本冲突/);
  assert.equal(classifyMirror(errored, T0 + 110_000 + TOOL_ERROR_TTL_MS + 1_000).toolError, null);
});

// ---------------------------------------------------------------------------
// 浏览器侧：依赖图布局
// ---------------------------------------------------------------------------

test("布局：分层按最长依赖路径，边从右接左，层内不重叠", () => {
  const layout = layoutGraph({
    nodes: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }],
    edges: [{ from: "a", to: "b" }, { from: "a", to: "c" }, { from: "b", to: "d" }, { from: "c", to: "d" }],
  });
  const byId = Object.fromEntries(layout.nodes.map((node) => [node.id, node]));
  assert.equal(byId.a.layer, 0);
  assert.equal(byId.b.layer, 1);
  assert.equal(byId.d.layer, 2);
  assert.equal(byId.a.x, 10);
  assert.ok(byId.b.x > byId.a.x && byId.d.x > byId.b.x);
  assert.equal(byId.b.x, byId.c.x);
  assert.notEqual(byId.b.y, byId.c.y);
  assert.ok(Math.abs(byId.b.y - byId.c.y) >= byId.b.h, "同层节点不重叠");
  assert.equal(layout.width, 10 * 2 + 3 * 128 + 2 * 28);
  assert.equal(layout.height, 10 * 2 + 2 * 64 + 14);
  assert.equal(layout.edges.length, 4);
  for (const edge of layout.edges) {
    assert.equal(edge.x1, byId[edge.from].x + byId[edge.from].w, "边从父节点右侧出发");
    assert.equal(edge.x2, byId[edge.to].x, "边接到子节点左侧");
    assert.equal(edge.y1, byId[edge.from].y + byId[edge.from].h / 2);
  }
});

test("布局：忽略未知节点与自环，环不挂死且不画同层边", () => {
  const layout = layoutGraph({
    nodes: ["a", "b", "c"],
    edges: [{ from: "a", to: "b" }, { from: "b", to: "a" }, { from: "a", to: "ghost" }, { from: "c", to: "c" }],
  });
  assert.equal(layout.nodes.length, 3);
  assert.ok(Number.isFinite(layout.width) && layout.width > 0);
  const layers = new Set(layout.nodes.map((node) => node.layer));
  assert.ok(layers.size <= 3, `环只应收敛到有限层数，实际 ${layers.size}`);
  for (const edge of layout.edges) {
    const from = layout.nodes.find((node) => node.id === edge.from);
    const to = layout.nodes.find((node) => node.id === edge.to);
    assert.ok(to.layer > from.layer, "同层边不画");
  }
  assert.equal(layoutGraph({ nodes: [], edges: [] }).nodes.length, 0);
  assert.equal(layoutGraph({ nodes: ["solo"] }).layers, 1);
  assert.equal(layoutGraph({ nodes: ["solo"] }).edges.length, 0);
});

test("布局：12 成员 + 验收关卡的横向自然宽度可预期", () => {
  const members = Array.from({ length: 12 }, (_, index) => ({ id: `m${index}` }));
  const edges = members.slice(1).map((member, index) => ({ from: `m${index}`, to: member.id }));
  edges.push({ from: "m11", to: "__gate" });
  const layout = layoutGraph({ nodes: [...members, { id: "__gate" }], edges });
  assert.equal(layout.layers, 13);
  assert.equal(layout.orientation, "horizontal");
  assert.equal(layout.width, 10 * 2 + 13 * 128 + 12 * 28);
  assert.equal(layout.nodes.length, 13);
  for (let index = 0; index < layout.edges.length; index += 1) {
    const edge = layout.edges[index];
    assert.ok(edge.x2 > edge.x1);
    assert.equal(edge.path, `M ${edge.x1} ${edge.y1} C ${edge.x1 + Math.max(14, Math.round((edge.x2 - edge.x1) / 2))} ${edge.y1}, ${edge.x2 - Math.max(14, Math.round((edge.x2 - edge.x1) / 2))} ${edge.y2}, ${edge.x2} ${edge.y2}`);
  }
});

// ---------------------------------------------------------------------------
// 自适应布局：容器宽度决定方向
// ---------------------------------------------------------------------------

function chainGraph(count) {
  const nodes = Array.from({ length: count }, (_, index) => ({ id: `m${index}` }));
  const edges = nodes.slice(1).map((node, index) => ({ from: `m${index}`, to: node.id }));
  return { nodes, edges };
}

function assertInside(layout, containerWidth) {
  for (const node of layout.nodes) {
    assert.ok(node.x >= 0, `${node.id} x=${node.x} 越出左边界`);
    assert.ok(node.x + node.w <= containerWidth, `${node.id} 右边 ${node.x + node.w} 超出 ${containerWidth}`);
    assert.ok(node.y >= 0, `${node.id} y=${node.y} 越出上边界`);
    assert.ok(node.y + node.h <= layout.height, `${node.id} 下边 ${node.y + node.h} 超出 ${layout.height}`);
  }
  for (let a = 0; a < layout.nodes.length; a += 1) {
    for (let b = a + 1; b < layout.nodes.length; b += 1) {
      const left = layout.nodes[a];
      const right = layout.nodes[b];
      const overlap = left.x < right.x + right.w && right.x < left.x + left.w
        && left.y < right.y + right.h && right.y < left.y + left.h;
      assert.equal(overlap, false, `${left.id} 与 ${right.id} 重叠`);
    }
  }
  for (const edge of layout.edges) {
    for (const value of [edge.x1, edge.x2]) assert.ok(value >= 0 && value <= containerWidth, `边的 x=${value} 超出 ${containerWidth}`);
    for (const value of [edge.y1, edge.y2]) assert.ok(value >= 0 && value <= layout.height, `边的 y=${value} 超出 ${layout.height}`);
  }
}

test("自适应布局：面板宽 380 时转纵向分层，全部节点完整可见且不重叠", () => {
  const graph = chainGraph(4);
  graph.nodes.push({ id: "__gate" });
  graph.edges.push({ from: "m3", to: "__gate" });
  const layout = layoutGraph({ ...graph, options: { containerWidth: 380 } });
  assert.equal(layout.orientation, "vertical");
  assert.equal(layout.width, 380);
  assert.equal(layout.layers, 5);
  assert.equal(layout.height, 10 * 2 + 5 * 64 + 4 * 26);
  assertInside(layout, 380);
  // 纵向：层级沿 y 递增，节点按中心对齐
  const byId = Object.fromEntries(layout.nodes.map((node) => [node.id, node]));
  for (let index = 1; index < 4; index += 1) {
    assert.ok(byId[`m${index}`].y > byId[`m${index - 1}`].y, "层应自上而下排列");
  }
  assert.equal(byId.m0.x, byId.m3.x, "单列节点水平居中且对齐");
  assert.equal(byId.__gate.y + byId.__gate.h, layout.height - 10, "验收关卡在最底一层");
  for (const edge of layout.edges) {
    assert.ok(edge.y2 > edge.y1, "纵向边自父节点底部流向子节点顶部");
    assert.equal(edge.y1, byId[edge.from].y + byId[edge.from].h);
    assert.equal(edge.y2, byId[edge.to].y);
    assert.equal(edge.x1, Math.round(byId[edge.from].x + byId[edge.from].w / 2));
    assert.match(edge.path, /^M \d+ \d+ C /);
  }
});

test("自适应布局：面板宽 900 时横向分层放得下就用横向，节点都在可视范围内", () => {
  const wide = layoutGraph({ ...chainGraph(4), options: { containerWidth: 900 } });
  assert.equal(wide.orientation, "horizontal");
  assert.equal(wide.width, 10 * 2 + 4 * 128 + 3 * 28);
  assert.ok(wide.width <= 900);
  assertInside(wide, 900);
  assert.ok(wide.nodes.every((node) => node.w === 128 && node.h === 64));

  // 13 层的长链在 900 里横向放不下 → 自动转纵向，仍然全部可见
  const long = layoutGraph({ ...chainGraph(13), options: { containerWidth: 900 } });
  assert.equal(long.orientation, "vertical");
  assert.equal(long.layers, 13);
  assert.equal(long.width, 900);
  assertInside(long, 900);
  assert.ok(long.height > 900, "纵向层数多了靠纵向滚动，而不是横向裁切");
});

test("自适应布局：同层多节点在窄宽度下自动换行，宽宽度下并排纵向叠放", () => {
  const nodes = [{ id: "r0" }, { id: "r1" }, ...Array.from({ length: 6 }, (_, index) => ({ id: `w${index}` }))];
  const edges = [{ from: "r0", to: "r1" }, ...Array.from({ length: 6 }, (_, index) => ({ from: "r1", to: `w${index}` }))];

  const narrow = layoutGraph({ nodes, edges, options: { containerWidth: 380 } });
  assert.equal(narrow.orientation, "vertical");
  assert.equal(narrow.layers, 3);
  assertInside(narrow, 380);
  const workers = narrow.nodes.filter((node) => node.id.startsWith("w"));
  assert.equal(workers.length, 6);
  assert.equal(new Set(workers.map((node) => node.y)).size, 3, "6 个同层节点在 380px 里折成 3 行");
  assert.equal(new Set(workers.map((node) => node.x)).size, 2, "每行两个节点");

  const wide = layoutGraph({ nodes, edges, options: { containerWidth: 1200 } });
  assert.equal(wide.orientation, "horizontal");
  assert.equal(wide.width, 10 * 2 + 3 * 128 + 2 * 28);
  assertInside(wide, 1200);
  const wideWorkers = wide.nodes.filter((node) => node.id.startsWith("w"));
  assert.equal(new Set(wideWorkers.map((node) => node.x)).size, 1, "横向分层时同层节点同一列");
  assert.equal(new Set(wideWorkers.map((node) => node.y)).size, 6);
});

test("自适应布局：极窄容器也不把节点压到不可读，且不越界", () => {
  const layout = layoutGraph({ nodes: [{ id: "a" }, { id: "b" }], edges: [{ from: "a", to: "b" }], options: { containerWidth: 200 } });
  assert.equal(layout.orientation, "vertical");
  assertInside(layout, 200);
  assert.ok(layout.nodes.every((node) => node.w >= 104), "节点宽度守住可读下限");
});

// ---------------------------------------------------------------------------
// 浏览器侧：组件渲染（假 React + 假 storage）
// ---------------------------------------------------------------------------

function flatChild(children) {
  const out = [];
  for (const child of children) {
    if (Array.isArray(child)) out.push(...flatChild(child));
    else if (child !== null && child !== undefined && child !== false && child !== true) out.push(child);
  }
  return out;
}

/** 一个够用的迷你渲染器：按路径分配 hook 槽，展开函数组件，副作用由驱动器执行。 */
function createHarness() {
  const buckets = new Map();
  let bucket = null;
  let index = 0;
  let pending = [];
  const timers = [];
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  globalThis.setInterval = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  globalThis.clearInterval = () => {};

  const dom = { clientWidth: 0, scrollWidth: 0, scrollHeight: 0, clientHeight: 0 };
  const observers = [];
  const realResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(callback) {
      this.callback = callback;
      this.disconnected = false;
      observers.push(this);
    }
    observe() {}
    disconnect() {
      this.disconnected = true;
    }
  };

  const slot = () => index++;
  const React = {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: flatChild(children) };
    },
    useState(initial) {
      const hooks = bucket.hooks;
      const at = slot();
      if (hooks[at] === undefined) hooks[at] = { value: typeof initial === "function" ? initial() : initial };
      const set = (next) => { hooks[at].value = typeof next === "function" ? next(hooks[at].value) : next; };
      return [hooks[at].value, set];
    },
    useEffect(fn, deps) {
      const hooks = bucket.hooks;
      const at = slot();
      const previous = hooks[at];
      const changed = !previous || !deps || !previous.deps
        || deps.length !== previous.deps.length
        || deps.some((value, position) => !Object.is(value, previous.deps[position]));
      if (!changed) return;
      pending.push(() => {
        if (previous && typeof previous.cleanup === "function") previous.cleanup();
        const cleanup = fn();
        hooks[at] = { deps, cleanup: typeof cleanup === "function" ? cleanup : undefined };
      });
    },
    useMemo(fn) {
      slot();
      return fn();
    },
    useRef(initial) {
      const hooks = bucket.hooks;
      const at = slot();
      if (hooks[at] === undefined) hooks[at] = { current: initial };
      return hooks[at];
    },
  };

  const visited = new Set();

  function expand(element, path) {
    if (element === null || element === undefined || typeof element !== "object" || Array.isArray(element)) return element;
    if (Array.isArray(element)) return element.map((child, position) => expand(child, `${path}${position}.`));
    if (typeof element.type === "function") {
      let store = buckets.get(path);
      if (!store) {
        store = { hooks: [] };
        buckets.set(path, store);
      }
      visited.add(path);
      const previousBucket = bucket;
      const previousIndex = index;
      bucket = store;
      index = 0;
      let output;
      try {
        output = element.type(element.props);
      } finally {
        bucket = previousBucket;
        index = previousIndex;
      }
      return expand(output, `${path}/`);
    }
    // 宿主元素的 ref 拿到的是一个可度量的假节点：组件用 clientWidth 决定布局方向。
    const ref = element.props?.ref;
    if (ref && typeof ref === "object") ref.current = dom;
    const children = (element.children ?? []).map((child, position) => expand(child, `${path}${position}.`));
    return { ...element, children };
  }

  return {
    React,
    timers,
    dom,
    /** 模拟容器尺寸变化：ResizeObserver 的回调会被触发。 */
    resize(width) {
      dom.clientWidth = width;
      dom.scrollWidth = width;
      for (const observer of observers) if (!observer.disconnected) observer.callback();
    },
    /** `render(null)` 模拟整棵子树卸载（用于断言 effect cleanup / 退订）。 */
    render(Component, props) {
      pending = [];
      visited.clear();
      const tree = Component === null ? null : expand({ type: Component, props: props ?? {}, children: [] }, "root");
      for (const run of pending.splice(0)) run();
      // 这一轮没被渲染的组件视为卸载：执行它的 effect cleanup 并丢掉 hook 槽。
      for (const [path, store] of [...buckets]) {
        if (visited.has(path)) continue;
        buckets.delete(path);
        for (const hook of store.hooks) {
          if (hook && typeof hook.cleanup === "function") {
            try { hook.cleanup(); } catch { /* isolate */ }
          }
        }
      }
      return tree;
    },
    dispose() {
      globalThis.setInterval = realSetInterval;
      globalThis.clearInterval = realClearInterval;
      if (realResizeObserver === undefined) delete globalThis.ResizeObserver;
      else globalThis.ResizeObserver = realResizeObserver;
    },
  };
}

function walk(node, visit) {
  if (node === null || node === undefined || typeof node !== "object") return;
  if (Array.isArray(node)) { for (const child of node) walk(child, visit); return; }
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

function findAll(tree, predicate) {
  const out = [];
  walk(tree, (node) => { if (predicate(node)) out.push(node); });
  return out;
}

/** 看板根节点（`data-mod-swarm-board`）；它现在挂在 popover 面板里面。 */
function boardRootOf(tree) {
  return findAll(tree, (node) => node.props && node.props["data-mod-swarm-board"] !== undefined)[0];
}

function textOf(tree) {
  let text = "";
  const visit = (node) => {
    if (node === null || node === undefined || node === false || node === true) return;
    if (typeof node === "string" || typeof node === "number") { text += String(node); return; }
    if (Array.isArray(node)) { node.forEach(visit); return; }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  return text;
}

const ENTRY_PROPS = { projectId: PROJECT_ID, scope: null, theme: "light", host: {} };

const OPEN_EVENT = { currentTarget: { matches: (selector) => selector === ":popover-open" } };
const CLOSE_EVENT = { currentTarget: { matches: () => false } };

function mountBoard(storage, props = ENTRY_PROPS) {
  const harness = createHarness();
  const mod = createMod({ React: harness.React, storage });
  const View = mod.chips?.boardTrigger;
  assert.equal(typeof View, "function", "chips.boardTrigger 必须是追加点的渲染器");
  const render = () => harness.render(View, props);
  const popoverOf = (tree) => findAll(tree, (node) => node.props?.popover === "auto")[0];
  /** 渲染到按钮出现（镜像非空 + 首次订阅拿到初值，需要两轮）。 */
  const renderButton = () => {
    render();
    return render();
  };
  return {
    harness,
    render,
    popoverOf,
    renderButton,
    /** 按钮出现后触发 popover 的 toggle（等价于点开），再渲染到看板与图挂载。 */
    renderOpen() {
      let tree = renderButton();
      const popover = popoverOf(tree);
      assert.ok(popover, "镜像非空时 popover 壳应当存在");
      popover.props.onToggle(OPEN_EVENT);
      render();
      return render();
    },
  };
}

test("追加点按钮：镜像为空时返回 null 不留空洞，有 workflow 才出现按钮，清空后消失", () => {
  const now = Date.now();
  const storage = fakeStorage({ found: false, revision: 1 });
  const board = mountBoard(storage);
  try {
    // 还没读到镜像：返回 null（不留空洞）
    const first = board.render();
    assert.equal(first, null, "镜像未读到前不渲染");
    assert.equal(storage.record.subscribeCalls, 1, "按钮组件挂载即订阅一次镜像（可见性靠它判断）");

    // 空镜像：仍返回 null
    const second = board.render();
    assert.equal(second, null, "空镜像不渲染");
    storage.push({ found: true, revision: 2, value: emptyMirror() });
    const third = board.render();
    assert.equal(third, null, "有镜像但没有 workflow 条目：不渲染");

    // 有 workflow → 渲染真按钮
    storage.push({ found: true, revision: 3, value: richMirror(now) });
    const fourth = board.render();
    const button = findAll(fourth, (node) => node.props?.["data-mod-swarm-board-trigger"] === "true")[0];
    assert.ok(button, "有 workflow 后按钮出现（不需要刷新页面）");
    assert.equal(button.props["aria-label"], "Workflow 看板");
    assert.equal(button.props["aria-expanded"], false);
    assert.equal(button.props.style.width, 32, "顶栏按钮 32px 方形");
    assert.equal(boardRootOf(fourth), undefined, "还没点开时不挂看板");

    // 镜像清空 → 回到 null
    storage.push({ found: false, revision: 4 });
    const fifth = board.render();
    assert.equal(fifth, null, "镜像清空后消失不留空洞");
  } finally {
    board.harness.dispose();
  }
});

test("渲染：打开 popover 后出现依赖图，推送到来时自动重绘", () => {
  const now = Date.now();
  const storage = fakeStorage({ found: true, revision: 2, value: richMirror(now) });
  const board = mountBoard(storage);
  try {
    let tree = board.renderOpen();
    assert.equal(boardRootOf(tree).props["data-mod-swarm-board"], "ready");
    assert.equal(boardRootOf(tree).props["data-mod-swarm-board-selected"], WORKFLOW_ID);

    const svgs = findAll(boardRootOf(tree), (node) => node.type === "svg");
    assert.equal(svgs.length, 1);
    assert.equal(svgs[0].props.role, "img");
    assert.match(svgs[0].props["aria-label"], /4 个成员/);
    const groups = findAll(svgs[0], (node) => node.type === "g");
    assert.equal(groups.length, 5, "4 个成员 + 验收关卡");
    const paths = findAll(svgs[0], (node) => node.type === "path");
    assert.ok(paths.length >= 4, "至少有 4 条依赖边");

    const text = textOf(svgs[0]);
    assert.match(text, /ctx/);
    assert.match(text, /probe · |probe/);
    assert.match(text, /重派 1/);
    assert.match(text, /验收关卡/);
    assert.match(text, /decide_workflow/);
    assert.match(text, /已等待|已停滞/);

    // 状态着色：done → --status-ok，关卡（等待验收）→ --status-warn
    const strokes = findAll(svgs[0], (node) => node.type === "rect").map((node) => node.props.style?.stroke);
    assert.ok(strokes.includes("var(--status-ok)"), `没有 ok 色：${JSON.stringify(strokes)}`);
    assert.ok(strokes.includes("var(--status-warn)"), "等待验收的关卡要 warn 色");
    assert.ok(findAll(svgs[0], (node) => node.type === "animate").length > 0, "等待验收要有流动/脉冲动效");

    // 精简后的头部：标题 + 状态徽章 + 极简新鲜度（来源只进 tooltip）
    const freshness = findAll(tree, (node) => node.props["data-mod-swarm-board-freshness"] !== undefined)[0];
    assert.equal(freshness.props["data-mod-swarm-board-freshness"], "fresh");
    assert.match(textOf(freshness), /^\d+ (秒|分)前$/, "新鲜度只留「46 秒前」这种短句");
    assert.match(freshness.props.title, /来源 decide_workflow · 34567890/, "来源与 callId 只在 title 里");
    assert.equal(textOf(tree).includes("镜像更新"), false, "不再铺「镜像更新 … · 来源 …」");

    // 目标一行截断，wf id/kind/完整目标只进 tooltip
    const goal = findAll(tree, (node) => node.props["data-mod-swarm-board-goal"] === "true")[0];
    assert.equal(textOf(goal), "目标：把 workflow 运行看板做出来");
    assert.match(goal.props.title, /wf-11111111-2222-3333-4444-555555555555 · swarm · 把 workflow 运行看板做出来/);
    assert.equal(goal.props.style.whiteSpace, "nowrap");
    assert.equal(goal.props.style.textOverflow, "ellipsis");

    // 删掉的调试段：最近变更 / 修订 / 并发上限 / 成员超时 / 本次来源
    for (const dropped of ["最近变更", "修订 r", "并发上限", "成员超时", "本次来源"]) {
      assert.equal(textOf(tree).includes(dropped), false, `不该再出现「${dropped}」`);
    }

    // 要点：只留要人动手的短句，全文在 tooltip
    const notes = findAll(tree, (node) => node.props["data-mod-swarm-board-notes"] !== undefined)[0];
    assert.equal(notes.props["data-mod-swarm-board-notes"], "1", "只有重派这一条要点");
    const noteItem = findAll(notes, (node) => node.type === "li")[0];
    assert.equal(textOf(noteItem), "probe 重派 0→1：模型失败：context 超限");
    assert.match(noteItem.props.title, /重派：probe attempt 0 → 1（模型失败：context 超限）/);
    const noteText = findAll(noteItem, (node) => node.type === "span")[1];
    assert.equal(noteText.props.style.whiteSpace, "nowrap", "每条要点只占一行");
    assert.equal(noteText.props.style.textOverflow, "ellipsis");

    // 图例只列出现过的状态（全部已完成 + 等待验收关卡 → 2 项）
    const legend = findAll(tree, (node) => node.props["data-mod-swarm-board-legend"] !== undefined)[0];
    assert.equal(legend.props["data-mod-swarm-board-legend"], "2");
    const legendText = textOf(legend);
    assert.match(legendText, /已完成/);
    assert.match(legendText, /等待验收/);
    assert.equal(/失败|运行中|已取消/.test(legendText), false, "没出现过的状态不列");

    // 推送新 revision：同一个订阅、不重挂看板，图跟着变
    const stale = mergeObservation(richMirror(now - 10_000), observe("get_workflow", summaryView({ revision: 12 })), meta(), now + 1_000).mirror;
    assert.equal(storage.record.subscribeCalls, 1);
    storage.push({ found: true, revision: 3, value: stale });
    tree = board.render();
    assert.equal(storage.record.subscribeCalls, 1, "推送只重绘，不重订阅");
    assert.equal(boardRootOf(tree).props["data-mod-swarm-board"], "ready");
  } finally {
    board.harness.dispose();
  }
});

test("渲染：状态推进会改写图（失败节点变红、等待验收变陈旧），且不重建订阅", () => {
  const running = mergeAll([{ tool: "spawn_workflow", observation: observe("spawn_workflow", fullWorkflow()), now: T0 }]);
  const storage = fakeStorage({ found: true, revision: 2, value: running });
  const board = mountBoard(storage);
  try {
    board.renderOpen();
    assert.equal(storage.record.subscribeCalls, 1);

    const mirror = mergeAll([
      { tool: "spawn_workflow", observation: observe("spawn_workflow", fullWorkflow()), now: T0 },
      {
        tool: "get_workflow",
        observation: observe("get_workflow", summaryView({
          status: "blocked",
          revision: 8,
          units: [
            { id: "ctx", attempt: 0, status: "done", threadId: "d-wf-aaaaaaaaaaaaaaaaaaaa" },
            { id: "probe", attempt: 0, status: "failed", threadId: "d-wf-bbbbbbbbbbbbbbbbbbbb", error: "模型失败：context 超限" },
            { id: "mod", attempt: 0, status: "pending" },
            { id: "agg", attempt: 0, status: "pending" },
          ],
        })),
        now: T0 + 30_000,
      },
    ]);
    storage.push({ found: true, revision: 3, value: mirror });
    let tree = board.render();
    assert.equal(storage.record.subscribeCalls, 1, "推送只重绘，不重订阅");
    assert.equal(boardRootOf(tree).props["data-mod-swarm-board"], "ready");
    const svg = findAll(boardRootOf(tree), (node) => node.type === "svg")[0];
    const strokes = findAll(svg, (node) => node.type === "rect").map((node) => node.props.style?.stroke);
    assert.ok(strokes.includes("var(--status-bad)"), "失败节点用 bad 色");
    assert.match(textOf(svg), /失败/);
    assert.match(textOf(tree), /probe 失败：模型失败：context 超限/);
    assert.equal(findAll(svg, (node) => node.type === "g").length, 5, "blocked 时也有关卡");
  } finally {
    board.harness.dispose();
  }
});

test("渲染：多个 workflow 用切换条选择，切换后改的是选中项", () => {
  let mirror = mergeAll([{ tool: "spawn_workflow", observation: observe("spawn_workflow", fullWorkflow()), now: T0 }]);
  mirror = mergeObservation(mirror, observe("get_workflow", summaryView({ id: SECOND_ID, status: "running", revision: 1 })), meta(), T0 + 60_000).mirror;
  const storage = fakeStorage({ found: true, revision: 2, value: mirror });
  const board = mountBoard(storage);
  try {
    let tree = board.renderOpen();
    const chips = findAll(boardRootOf(tree), (node) => node.type === "button");
    assert.equal(chips.length, 2, "两个 workflow 才出现切换条");
    assert.equal(chips.filter((chip) => chip.props["aria-pressed"] === true).length, 1);
    assert.equal(boardRootOf(tree).props["data-mod-swarm-board-selected"], SECOND_ID, "最近观测的运行中流程默认选中");

    const first = chips.find((chip) => String(textOf(chip)).includes(WORKFLOW_ID.slice(0, 12)));
    first.props.onClick();
    tree = board.render();
    assert.equal(boardRootOf(tree).props["data-mod-swarm-board-selected"], WORKFLOW_ID);
  } finally {
    board.harness.dispose();
  }
});

test("图例只列出现过的状态，少于两种就不画图例", () => {
  const running = mergeAll([{ tool: "spawn_workflow", observation: observe("spawn_workflow", fullWorkflow()), now: T0 }]).workflows[WORKFLOW_ID];
  assert.deepEqual(legendItems(classifyWorkflow(running, T0)).map((item) => item.label), ["已完成", "运行中", "等依赖"]);

  // 全部已完成且还没到验收关卡：只有一种状态 → 不画图例
  const plain = mergeAll([{
    tool: "get_workflow",
    observation: observe("get_workflow", summaryView({
      status: "running",
      revision: 4,
      units: [
        { id: "ctx", attempt: 0, status: "done" },
        { id: "probe", attempt: 0, status: "done" },
      ],
    })),
    now: Date.now(),
  }]);
  const classified = classifyMirror(plain, Date.now()).workflows[0];
  assert.equal(classified.gate, null, "全部交付但还没进验收阶段：没有关卡");
  assert.deepEqual(legendItems(classified).map((item) => item.label), ["已完成"]);

  const storage = fakeStorage({ found: true, revision: 2, value: plain });
  const board = mountBoard(storage);
  try {
    const tree = board.renderOpen();
    assert.equal(findAll(tree, (node) => node.props["data-mod-swarm-board-legend"] !== undefined).length, 0, "只有一种状态时不画图例");
  } finally {
    board.harness.dispose();
  }
});

test("渲染：陈旧镜像、工具报错与未观测计划都有说明", () => {
  const now = Date.now();
  const observedAt = now - STALE_WINDOW_MS - 5_000;
  const mirror = noteToolError(
    mergeObservation(emptyMirror(), observe("get_workflow", summaryView()), meta(), observedAt).mirror,
    "decide_workflow",
    { workflowId: WORKFLOW_ID },
    "成员尚未全部交付",
    now - 1_000,
  ).mirror;
  const storage = fakeStorage({ found: true, revision: 2, value: mirror });
  const board = mountBoard(storage);
  try {
    const tree = board.renderOpen();
    const freshness = findAll(tree, (node) => node.props["data-mod-swarm-board-freshness"] !== undefined)[0];
    assert.equal(freshness.props["data-mod-swarm-board-freshness"], "stale");
    assert.match(textOf(freshness), /前 · 陈旧$/, "陈旧时新鲜度才加「· 陈旧」");
    assert.match(freshness.props.title, /get_workflow/);
    // 三条要点：工具报错（bad）→ 陈旧（warn）→ 未观测到计划（muted）
    const notes = findAll(tree, (node) => node.props["data-mod-swarm-board-notes"] !== undefined)[0];
    assert.equal(notes.props["data-mod-swarm-board-notes"], "3");
    const noteItems = findAll(notes, (node) => node.type === "li");
    assert.deepEqual(noteItems.map((item) => textOf(item)), [
      "decide_workflow：成员尚未全部交付",
      `镜像 ${formatDuration(Date.now() - observedAt)} 未更新`,
      "未观测到成员计划",
    ]);
    assert.match(noteItems[0].props.title, /工具|报错/, "报错全文在 tooltip");
    assert.match(noteItems[1].props.title, /需要编排器再次调用 get_workflow/);
    assert.equal(noteItems[2].props.title.includes("spawn_workflow"), true, "为什么缺计划写在 tooltip");
    assert.equal(findAll(tree, (node) => node.props["data-mod-swarm-board"] === "empty").length, 0);
    assert.match(textOf(tree), /角色未观测/);
  } finally {
    board.harness.dispose();
  }
});

test("渲染：容器宽度变化时由 ResizeObserver 实时重排（窄→纵向，宽→横向）", () => {
  const storage = fakeStorage({ found: true, revision: 2, value: richMirror(Date.now()) });
  const board = mountBoard(storage);
  try {
    board.harness.dom.clientWidth = 310;
    let tree = board.renderOpen();
    tree = board.render(); // GraphCard 量到 310 后重排
    const orientationOf = (value) => findAll(value, (node) => node.props["data-mod-swarm-board-orientation"] !== undefined)[0]?.props["data-mod-swarm-board-orientation"];
    const svgOf = (value) => findAll(boardRootOf(value), (node) => node.type === "svg")[0];

    assert.equal(orientationOf(tree), "vertical", "候选中栏宽 310 时用纵向分层");
    let svg = svgOf(tree);
    assert.equal(svg.props.width, 310 - 14, "纵向布局吃满可用宽度");
    assert.ok(svg.props.width <= 310, "图不超出容器");
    assert.ok(findAll(svg, (node) => node.type === "g").length === 5, "成员 + 验收关卡都在图里");
    assert.ok(findAll(svg, (node) => node.type === "animate").length > 0, "窄面板也要保留动效");

    // 面板拖宽：不重新挂载、不重新订阅，只是重排
    board.harness.resize(900);
    tree = board.render();
    assert.equal(orientationOf(tree), "horizontal", "变宽后回到横向分层");
    svg = svgOf(tree);
    assert.equal(svg.props.width, 10 * 2 + 4 * 128 + 3 * 28, "横向自然宽度 616 放得下");
    assert.ok(svg.props.width <= 900 - 14);
    assert.equal(storage.record.subscribeCalls, 1, "尺寸变化不重建订阅");

    // 再收窄回去：仍然实时生效
    board.harness.resize(300);
    tree = board.render();
    assert.equal(orientationOf(tree), "vertical");
    assert.equal(svgOf(tree).props.width, 300 - 14);
  } finally {
    board.harness.dispose();
  }
});

test("渲染：prefers-reduced-motion 时不挂任何动画元素", () => {
  const storage = fakeStorage({ found: true, revision: 2, value: richMirror(Date.now()) });
  const board = mountBoard(storage);
  const previousWindow = globalThis.window;
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  try {
    const tree = board.renderOpen();
    const svg = findAll(boardRootOf(tree), (node) => node.type === "svg")[0];
    assert.equal(findAll(svg, (node) => node.type === "animate").length, 0);
  } finally {
    globalThis.window = previousWindow;
    board.harness.dispose();
  }
});

test("无项目绑定与订阅失败时返回 null（不崩，也不留空洞）", () => {
  const storage = fakeStorage({ found: true, revision: 2, value: richMirror(Date.now()) });
  const unboundBoard = mountBoard(storage, { ...ENTRY_PROPS, projectId: null });
  try {
    const tree = unboundBoard.render();
    assert.equal(tree, null, "没有项目：不渲染");
    assert.equal(storage.record.subscribeCalls, 0, "没有项目就不订阅");
  } finally {
    unboundBoard.harness.dispose();
  }

  const brokenStorage = { subscribe() { throw new Error("未信任或未启用"); } };
  const brokenBoard = mountBoard(brokenStorage);
  try {
    const tree = brokenBoard.render();
    assert.equal(tree, null, "订阅失败：不渲染");
  } finally {
    brokenBoard.harness.dispose();
  }
});

// ---------------------------------------------------------------------------
// 顶栏 slot（workspace.overview）+ 原生 popover
// ---------------------------------------------------------------------------

test("追加点：按钮与 popover 壳（按钮常驻订阅一次，关闭态不挂看板）", () => {
  const storage = fakeStorage({ found: true, revision: 2, value: richMirror(Date.now()) });
  const board = mountBoard(storage);
  try {
    const tree = board.renderButton();
    const button = findAll(tree, (node) => node.type === "button")[0];
    assert.ok(button, "要有一个触发按钮");
    assert.equal(button.props["aria-label"], "Workflow 看板");
    assert.match(button.props.title, /Workflow 看板/);
    assert.equal(button.props["aria-haspopup"], "dialog");
    assert.equal(button.props["aria-expanded"], false);
    const popover = board.popoverOf(tree);
    assert.ok(popover, "popover 壳常驻，开合交给原生 Popover API");
    assert.equal(popover.props.role, "dialog");
    assert.equal(popover.props["aria-label"], "Workflow 运行看板");
    assert.equal(popover.props.tabIndex, -1);
    assert.equal(button.props["aria-controls"], popover.props.id);
    assert.equal(button.props.popoverTarget, popover.props.id, "按钮用 popoverTarget 当原生 invoker");
    // 16px 画布、1.3 笔画的图标（与内置顶栏图标同一线宽）
    const icon = findAll(button, (node) => node.type === "svg")[0];
    assert.equal(icon.props.width, 16);
    assert.equal(icon.props.height, 16);
    assert.equal(findAll(icon, (node) => node.type === "rect").length, 3);
    assert.equal(findAll(icon, (node) => node.type === "path").every((node) => node.props.strokeWidth === 1.3), true);
    assert.equal(button.props.style.width, 32, "顶栏用 32px 触发按钮");
    assert.equal(button.props.style.height, 32);
    // 可见性靠这一次订阅；但看板内容只在点开后才挂
    assert.equal(storage.record.subscribeCalls, 1, "按钮组件订阅一次镜像");
    assert.equal(boardRootOf(tree), undefined, "关闭态不挂看板内容");
  } finally {
    board.harness.dispose();
  }
});

test("追加点：点开后渲图；Escape 关闭不冒泡且保留按钮订阅；外部点击（toggle）同步状态", () => {
  const now = Date.now();
  const storage = fakeStorage({ found: true, revision: 2, value: richMirror(now) });
  const board = mountBoard(storage);
  try {
    let tree = board.renderOpen();
    assert.equal(boardRootOf(tree).props["data-mod-swarm-board"], "ready");
    assert.equal(storage.record.subscribeCalls, 1, "打开不新增订阅（同一个镜像订阅）");
    assert.equal(findAll(tree, (node) => node.type === "button")[0].props["aria-expanded"], true, "打开后 aria-expanded 同步");
    const svg = findAll(boardRootOf(tree), (node) => node.type === "svg")[0];
    assert.equal(findAll(svg, (node) => node.type === "g").length, 5, "图在 popover 里完整渲出");

    // Escape：只在自己有焦点（面板内）时处理，阻止冒泡，关合并把焦点还给触发按钮
    const popover = board.popoverOf(tree);
    const calls = { prevented: 0, stopped: 0 };
    popover.props.onKeyDown({
      key: "Escape",
      nativeEvent: {},
      preventDefault() { calls.prevented += 1; },
      stopPropagation() { calls.stopped += 1; },
    });
    assert.equal(calls.prevented, 1);
    assert.equal(calls.stopped, 1, "Escape 不能冒泡去触发宿主的「返回列表」");
    tree = board.render();
    assert.equal(boardRootOf(tree), undefined, "关闭后看板内容卸载");
    assert.equal(storage.record.unsubscribes, 0, "按钮还在，订阅保留");
    assert.equal(findAll(tree, (node) => node.type === "button")[0].props["aria-expanded"], false);

    // 非 Escape 键不拦
    let prevented = 0;
    board.popoverOf(tree).props.onKeyDown({ key: "a", nativeEvent: {}, preventDefault() { prevented += 1; }, stopPropagation() {} });
    assert.equal(prevented, 0);

    // 再次打开（之后由原生 light-dismiss 关掉）：onToggle(false) 同步状态、卸载看板
    tree = board.renderOpen();
    assert.equal(boardRootOf(tree).props["data-mod-swarm-board"], "ready");
    assert.equal(storage.record.subscribeCalls, 1);
    board.popoverOf(tree).props.onToggle(CLOSE_EVENT);
    tree = board.render();
    assert.equal(boardRootOf(tree), undefined);
    assert.equal(storage.record.unsubscribes, 0);

    // 卸载整个按钮组件（Mod 停用 / 切项目）才释放订阅
    board.harness.render(null);
    assert.equal(storage.record.unsubscribes, 1, "组件卸载时退订");
  } finally {
    board.harness.dispose();
  }
});

test("popover 定位：宽度自适应并在视口内 clamp，下面放不下就上移", () => {
  // 430px 窄视口：面板铺满可用宽度（不再固定 460），左右各留 8
  const narrow = placeOverlay({ left: 380, right: 420, top: 8, bottom: 40 }, 430, 820, 320);
  assert.equal(narrow.width, 430 - 16);
  assert.equal(narrow.left, 8);
  assert.ok(narrow.left + narrow.width <= 430 - 8 + 0.001, "不越出右边界");
  assert.equal(narrow.maxHeight, 820 - 16);
  assert.equal(narrow.top, 46, "默认贴在触发按钮下方 6px");

  // 1280 宽视口：上限 460，右对齐触发按钮但不越界
  const wide = placeOverlay({ left: 1230, right: 1262, top: 8, bottom: 40 }, 1280, 860, 420);
  assert.equal(wide.width, 460);
  assert.ok(wide.left >= 8 && wide.left + wide.width <= 1280 - 8);
  assert.equal(wide.left + wide.width, 1262, "右边对齐触发按钮右缘");

  // 面板较高、下面放不下：上移到视口内，且不超过最大高度
  const tall = placeOverlay({ left: 600, right: 632, top: 700, bottom: 732 }, 1280, 760, 600);
  assert.equal(tall.maxHeight, 760 - 16);
  assert.ok(tall.top >= 8);
  assert.ok(tall.top + 600 <= 760 - 8 + 0.001, "整体落在视口内");
  assert.ok(tall.top < 732 + 6, "已从默认位置往上挪");

  // 极窄视口：宽度不小于可读下限（240）
  const tiny = placeOverlay({ left: 100, right: 132, top: 4, bottom: 36 }, 200, 400, 200);
  assert.equal(tiny.width, 240);
  assert.equal(tiny.left, 8);
});

test("触发按钮可见性：进行中常驻，已结项保留 30 分钟后自动收起", () => {
  const now = 1_700_000_000_000;
  const makeEntry = (workflows) => ({ status: "ready", mirror: { version: 1, observedAt: now, observedBy: null, workflows, lastToolError: null }, revision: 1, error: null });

  const running = mirrorTriggerVisibility(makeEntry({
    "wf-a": { id: "wf-a", status: "running", updatedAt: now - TERMINAL_RETENTION_MS * 3 },
  }), now);
  assert.deepEqual(running, { visible: true, expiresAt: null }, "进行中即使很久也常驻显示");

  const recentDone = mirrorTriggerVisibility(makeEntry({
    "wf-a": { id: "wf-a", status: "completed", updatedAt: now - 5 * 60_000 },
  }), now);
  assert.equal(recentDone.visible, true, "刚结项 5 分钟仍在保留期内");
  assert.equal(recentDone.expiresAt, now - 5 * 60_000 + TERMINAL_RETENTION_MS);

  const expiredDone = mirrorTriggerVisibility(makeEntry({
    "wf-a": { id: "wf-a", status: "completed", updatedAt: now - TERMINAL_RETENTION_MS - 1 },
    "wf-b": { id: "wf-b", status: "cancelled", updatedAt: now - TERMINAL_RETENTION_MS - 60_000 },
  }), now);
  assert.deepEqual(expiredDone, { visible: false, expiresAt: null }, "全部结项超过 30 分钟自动收起");
});

test("面板清空按钮：点击后调用 storage.delete('mirror') 并收起 popover", () => {
  const now = Date.now();
  const deleted = [];
  const base = fakeStorage({ found: true, revision: 2, value: richMirror(now) });
  const storage = {
    ...base,
    delete(key) { deleted.push(key); base.push({ found: false, revision: 3 }); },
  };
  const board = mountBoard(storage);
  try {
    board.render();
    let tree = board.render();
    const popover = findAll(tree, (node) => node.props?.["data-mod-swarm-board-popover"] === "true")[0];
    popover.props.onToggle({ currentTarget: { matches: (sel) => sel === ":popover-open", focus() {} } });
    tree = board.render();
    const clearBtn = findAll(tree, (node) => node.props?.["data-mod-swarm-board-clear"] === "true")[0];
    assert.ok(clearBtn, "展开面板后右上角有清空按钮");
    clearBtn.props.onClick();
    assert.deepEqual(deleted, [MIRROR_KEY]);
    assert.equal(board.render(), null, "清空后顶栏按钮立刻消失");
  } finally {
    board.harness.dispose();
  }
});

test("时长格式与配色映射", () => {
  assert.equal(formatDuration(0), "0 秒");
  assert.equal(formatDuration(48_000), "48 秒");
  assert.equal(formatDuration(200_000), "3 分 20 秒");
  assert.equal(formatDuration(12 * 60_000), "12 分");
  assert.equal(formatDuration(3_600_000 + 5 * 60_000), "1 小时 5 分");
  assert.equal(formatDuration(26 * 3_600_000), "1 天 2 小时");
  assert.equal(toneColor("ok"), "var(--status-ok)");
  assert.equal(toneColor("warn"), "var(--status-warn)");
  assert.equal(toneColor("bad"), "var(--status-bad)");
  assert.equal(toneColor("accent"), "var(--accent)");
  assert.equal(toneColor("neutral"), "var(--text-secondary)");
});
