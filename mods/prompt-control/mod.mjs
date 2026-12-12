// 提示词开关台 — Bridge 侧：只负责按配置注入/移除提示词，不带任何 UI。
// UI 在 ui.js（浏览器侧 resource.tab 常驻标签页），两端通过 $.storage 的 config key 对齐。
//
// 全开 = 保留宿主原文；全关 = 本次请求不发送 system 消息（工具随之消失），只剩对话消息。
// 配置结构：{ thread: {...}, orchestrator: {...}, extra: [] }，与 ui.js 共用。
// 改入口会变指纹，需要重新信任。

const STORAGE_KEY = "config";
const CORE_SLOTS = ["core.thread", "core.orchestrator"];
const HOST_SLOTS = [
  "host.harness-thread-workspace", "host.harness-repo-instructions", "host.harness-tools",
  "host.harness-skills", "host.harness-web-tools", "host.harness-browser", "host.harness-connectors",
  "host.harness-memory-bootstrap", "host.harness-memory-tools", "host.harness-goal-todo-protection",
  "host.harness-orchestrator-scope", "host.harness-history-recovery", "host.harness-images", "host.codemode",
];
const DYNAMIC_SLOT = /^(?:tools|skills)\.[A-Za-z0-9_:.\/-]{1,192}$/;

const sideConfig = () => ({ allOff: false, slots: {}, append: "" });
const newConfig = () => ({ thread: sideConfig(), orchestrator: sideConfig(), extra: [] });

function normalizeSide(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return sideConfig();
  const slots = {};
  for (const [slot, value] of Object.entries(raw.slots ?? {})) {
    if (value?.mode === "off") slots[slot] = { mode: "off" };
    else if (value?.mode === "replace" && typeof value.text === "string") slots[slot] = { mode: "replace", text: value.text };
  }
  return { allOff: raw.allOff === true, slots, append: typeof raw.append === "string" ? raw.append : "" };
}

/** New {thread,orchestrator,extra} or legacy flat config (applied to both sides). */
function normalizeConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return newConfig();
  const extra = [...new Set((Array.isArray(raw.extra) ? raw.extra : []).filter(s => typeof s === "string" && DYNAMIC_SLOT.test(s)))];
  if (raw.thread && raw.orchestrator) {
    return { thread: normalizeSide(raw.thread), orchestrator: normalizeSide(raw.orchestrator), extra };
  }
  const legacy = normalizeSide(raw);
  return { thread: { ...legacy, slots: { ...legacy.slots } }, orchestrator: { ...legacy, slots: { ...legacy.slots } }, extra };
}

function resolveSlot(side, slot) {
  if (side.allOff) return { variantId: "all-off", arm: "all-off", text: "" };
  const value = side.slots[slot];
  if (!value) return undefined;
  if (value.mode === "off") return { variantId: "off", arm: "off", text: "" };
  if (value.mode === "replace") return { variantId: "replace", arm: "replace", text: value.text };
  return undefined;
}

export function register(_on, $) {
  const readConfig = scope => {
    const result = $.storage.get(scope, STORAGE_KEY);
    return result.found ? normalizeConfig(result.value) : newConfig();
  };
  const kindSide = scope => scope?.kind === "orchestrator" ? "orchestrator" : "thread";

  // Dynamic description slots are registered once at load from the global allowlist.
  let registeredExtra = [];
  try { registeredExtra = readConfig(null).extra.slice(0, 4); } catch { /* none */ }

  const renderFor = slot => ({ scope }) => resolveSlot(readConfig(scope)[kindSide(scope)], slot);
  for (const slot of CORE_SLOTS) $.prompt.core(slot, renderFor(slot));
  for (const slot of HOST_SLOTS) $.prompt.variant(slot, renderFor(slot));
  for (const slot of registeredExtra) $.prompt.variant(slot, renderFor(slot));

  // 全关时连 system 一起移除：对应的 kind 决定用哪个子配置。
  $.prompt.empty(({ scope }) => readConfig(scope)[kindSide(scope)].allOff);
  $.prompt.section("prompt-control-append", ({ scope }) => {
    const side = readConfig(scope)[kindSide(scope)];
    return !side.allOff && side.append.trim() ? side.append : undefined;
  });

  return () => {};
}
