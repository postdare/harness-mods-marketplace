// 提示词开关台 — 浏览器侧：资源区常驻标签页。
// 线程/编排器两个 scope 各自独立；每个 scope 下逐项控制 16 个宿主段落，
// 另有「全部关闭」总开关（连 system 与工具定义一起移除）。
// 与 mod.mjs 共用 config key，样式照搬设置页的卡片语言。

const STORAGE_KEY = "config";
const SIDES = [
  { key: "thread", label: "线程", desc: "新建 / 回复线程时的提示词" },
  { key: "orchestrator", label: "编排器", desc: "编排器会话的提示词" },
];
// 16 个固定宿主段落：key 与 mod.mjs / catalog 一致。
const SLOTS = [
  { key: "core.thread", name: "线程基础规则", desc: "执行线程 Core：身份、处理请求、派发、汇报等基础规则。" },
  { key: "core.orchestrator", name: "编排器基础规则", desc: "编排器 Core：理解需求、协调线程、跟进结果的规则。" },
  { key: "host.harness-thread-workspace", name: "工作目录", desc: "线程的工作目录、项目与 worktree 提示。" },
  { key: "host.harness-repo-instructions", name: "仓库约定", desc: "AGENTS.md / CLAUDE.md 的项目约定。" },
  { key: "host.harness-tools", name: "工具契约", desc: "辅助工具的使用说明与调用约定。" },
  { key: "host.harness-skills", name: "技能清单", desc: "可用技能列表与使用提示。" },
  { key: "host.harness-web-tools", name: "联网工具", desc: "搜索、抓取与引用规则。" },
  { key: "host.harness-browser", name: "浏览器", desc: "侧栏浏览器的导航与操作规则。" },
  { key: "host.harness-connectors", name: "连接器", desc: "已启用连接器清单与按需加载规则。" },
  { key: "host.harness-memory-bootstrap", name: "长期记忆", desc: "从记忆库注入的冻结记忆正文呈现。" },
  { key: "host.harness-memory-tools", name: "记忆工具", desc: "记忆的检索、可信度与候选审批提示。" },
  { key: "host.harness-goal-todo-protection", name: "目标与待办", desc: "本回合冻结的目标和待办快照。" },
  { key: "host.harness-orchestrator-scope", name: "编排器范围", desc: "编排器的项目范围与工作目录提示。" },
  { key: "host.harness-history-recovery", name: "历史找回", desc: "交接后从历史找回上下文的提示。" },
  { key: "host.harness-images", name: "图像模型", desc: "可用图像模型目录与无模型提示。" },
  { key: "host.codemode", name: "Code Mode", desc: "Code Mode 说明与脚本工具清单。" },
];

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

function normalizeConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return newConfig();
  if (raw.thread && raw.orchestrator) {
    return { thread: normalizeSide(raw.thread), orchestrator: normalizeSide(raw.orchestrator), extra: Array.isArray(raw.extra) ? raw.extra : [] };
  }
  const legacy = normalizeSide(raw);
  return { thread: { ...legacy, slots: { ...legacy.slots } }, orchestrator: { ...legacy, slots: { ...legacy.slots } }, extra: [] };
}

// Colors use the same tokens the settings page's Tailwind classes map to.
// Shapes (radius 8/12, padding, 11px faint description, 36px icon well) mirror ModsSettings.
const css = `
.pc-wrap { display:flex; flex-direction:column; gap:14px; padding:2px 2px 8px; font-family:var(--font-sans); color:var(--text-primary); font-size:calc(12px * var(--fs-scale)); }
.pc-head h2 { margin:0 0 2px; font-size:calc(13px * var(--fs-scale)); font-weight:500; }
.pc-head p { margin:0 0 4px; font-size:calc(11px * var(--fs-scale)); color:var(--text-muted); }
.pc-scope { display:flex; gap:6px; margin-bottom:2px; }
.pc-scope-btn { min-height:32px; padding:0 12px; border-radius:8px; border:1px solid var(--border); background:var(--surface-1); color:var(--text-secondary); font-size:calc(11.5px * var(--fs-scale)); cursor:pointer; }
.pc-scope-btn.active { border-color:var(--clay); background:var(--link-soft); color:var(--link); font-weight:600; }
.pc-total { display:flex; flex-direction:column; gap:6px; border-radius:12px; border:1px solid var(--border); background:var(--surface-1); padding:14px 16px; }
.pc-total.off { border-color:color-mix(in srgb, var(--status-bad) 40%, var(--border)); background:color-mix(in srgb, var(--status-bad) 5%, var(--surface-1)); }
.pc-row { display:flex; align-items:center; justify-content:space-between; gap:14px; }
.pc-name { font-weight:500; line-height:1.35; }
.pc-desc { margin-top:2px; font-size:calc(11px * var(--fs-scale)); color:var(--text-muted); line-height:1.35; }
.pc-toggle { position:relative; width:38px; height:22px; border-radius:11px; border:1px solid var(--border-strong); background:var(--surface-2); cursor:pointer; flex:none; padding:0; transition:background .15s, border-color .15s; }
.pc-toggle.on { background:var(--status-bad); border-color:var(--status-bad); }
.pc-knob { position:absolute; top:2px; left:2px; width:16px; height:16px; border-radius:50%; background:var(--surface-2); box-shadow:0 1px 2px rgba(0,0,0,.2); transition:left .15s; }
.pc-toggle.on .pc-knob { left:18px; }
.pc-list { display:flex; flex-direction:column; gap:8px; }
.pc-item { display:flex; align-items:center; gap:12px; border-radius:8px; border:1px solid var(--border); background:var(--surface-1); padding:10px 14px; }
.pc-item.off { border-color:color-mix(in srgb, var(--status-bad) 30%, var(--border)); }
.pc-well { flex:none; width:36px; height:36px; border-radius:8px; display:flex; align-items:center; justify-content:center; background:var(--surface-2); color:var(--text-muted); font-size:calc(13px * var(--fs-scale)); }
.pc-item-main { flex:1; min-width:0; }
.pc-state { flex:none; font-size:calc(10.5px * var(--fs-scale)); padding:2px 8px; border-radius:999px; background:var(--surface-2); color:var(--text-muted); }
.pc-state.off { color:var(--status-bad); }
.pc-foot { font-size:calc(11px * var(--fs-scale)); color:var(--text-muted); line-height:1.5; }
.pc-err { font-size:calc(11.5px * var(--fs-scale)); color:var(--status-bad); }
.pc-busy { opacity:.5; pointer-events:none; }
`;

export default function createMod({ apiVersion, React, storage }) {
  if (apiVersion !== 3) throw new Error("提示词开关台需要 Mod API v3");
  const h = React.createElement;
  const { useState, useEffect, useCallback } = React;

  function Panel({ projectId, projectName, root }) {
    const [config, setConfig] = useState(newConfig());
    const [meta, setMeta] = useState({ found: false, revision: 0 });
    const [side, setSide] = useState("thread");
    const [err, setErr] = useState("");
    const [busy, setBusy] = useState(false);
    const label = projectName || (root ? String(root).split("/").filter(Boolean).pop() : null) || projectId || "当前项目";

    const load = useCallback(async () => {
      try {
        const res = await storage.get(STORAGE_KEY);
        setMeta({ found: res.found, revision: res.revision });
        setConfig(res.found ? normalizeConfig(res.value) : newConfig());
        setErr("");
      } catch (e) { setErr(`读取失败：${String(e?.message ?? e)}`); }
    }, []);
    useEffect(() => { void load(); }, [load]);

    const commit = useCallback(async (mutate, message) => {
      setBusy(true); setErr("");
      try {
        const res = await storage.get(STORAGE_KEY);
        const cur = res.found ? normalizeConfig(res.value) : newConfig();
        const next = mutate(cur);
        const written = await storage.set(STORAGE_KEY, next, res.found ? { ifRevision: res.revision } : undefined);
        setMeta({ found: true, revision: written.revision });
        setConfig(next);
      } catch (e) { setErr(`保存失败（未生效）：${String(e?.message ?? e)}`); }
      finally { setBusy(false); }
    }, []);

    const toggleAll = () => commit(c => ({
      ...c, [side]: { ...c[side], allOff: !c[side].allOff },
    }));

    const toggleSlot = (slot) => commit(c => {
      const s = c[side];
      const slots = { ...s.slots };
      if (slots[slot]?.mode === "off") delete slots[slot];
      else slots[slot] = { mode: "off" };
      return { ...c, [side]: { ...s, slots } };
    });

    const cur = config[side] || sideConfig();
    const Toggle = ({ on, onClick, label }) => h("button", {
      type: "button", className: `pc-toggle${on ? " on" : ""}`, role: "switch",
      "aria-checked": on, "aria-label": label, title: on ? "点击恢复" : "点击关闭", onClick,
    }, h("span", { className: "pc-knob" }));

    return h(React.Fragment, null,
      h("style", null, css),
      h("div", { className: `pc-wrap${busy ? " pc-busy" : ""}` },
        h("div", { className: "pc-head" },
          h("h2", null, "提示词开关"),
          h("p", null, `项目 ${label} · 线程与编排器分开管理`),
        ),
        h("div", { className: "pc-scope" }, ...SIDES.map(s => h("button", {
          type: "button", key: s.key,
          className: `pc-scope-btn${side === s.key ? " active" : ""}`,
          onClick: () => setSide(s.key),
        }, s.label))),
        h("div", { className: `pc-total${cur.allOff ? " off" : ""}` },
          h("div", { className: "pc-row" },
            h("div", null,
              h("div", { className: "pc-name" }, "全部关闭"),
              h("div", { className: "pc-desc" }, "整段系统提示与工具定义都不发送，只发对话消息"),
            ),
            h(Toggle, { on: cur.allOff, onClick: toggleAll, label: "全部关闭" }),
          ),
        ),
        h("div", { className: "pc-list" }, ...SLOTS.map(item => {
          const on = cur.allOff || cur.slots[item.key]?.mode === "off";
          return h("div", { key: item.key, className: `pc-item${on ? " off" : ""}` },
            h("div", { className: "pc-well" }, item.name.slice(0, 1)),
            h("div", { className: "pc-item-main" },
              h("div", { className: "pc-name" }, item.name),
              h("div", { className: "pc-desc" }, item.desc),
            ),
            h("span", { className: `pc-state${on ? " off" : ""}` }, cur.allOff ? "全关" : on ? "已关" : "原文"),
            h(Toggle, { on, onClick: () => toggleSlot(item.key), label: item.name }),
          );
        })),
        err ? h("div", { className: "pc-err" }, err) : null,
        h("div", { className: "pc-foot" },
          cur.allOff ? "全关开启时逐项开关被覆盖；关掉全关后可单独控制每一项。" : "逐项关闭只置空该段落；改动下次请求生效，不影响历史。",
          h("br"),
          `存储：${meta.found ? `已保存 (rev ${meta.revision})` : "未保存过，使用宿主原文"}`,
        ),
      ),
    );
  }

  return { tabViews: { "prompt-control": Panel } };
}
