// 提示词开关台 — 浏览器侧：资源区常驻标签页。
// 线程/编排器两个 scope 各自独立；每个 scope 下逐项控制 16 个宿主段落。
// 每段三态：原文（保留宿主） / 关闭（置空该段） / 替换（自定义正文）。
// 另有「全部关闭」总开关（连 system 与工具定义一起移除）。
// 与 mod.mjs 共用 config key，样式照搬设置页卡片语言。

const STORAGE_KEY = "config";
const SIDES = [
  { key: "thread", label: "线程", desc: "新建 / 回复线程时的提示词" },
  { key: "orchestrator", label: "编排器", desc: "编排器会话的提示词" },
];
// 16 个固定宿主段落：key 与 mod.mjs / catalog 一致。icon 是内联 SVG path 的语义分组。
const SLOTS = [
  { key: "core.thread", name: "线程基础规则", desc: "执行线程 Core：身份、处理请求、派发、汇报等基础规则。", icon: "core" },
  { key: "core.orchestrator", name: "编排器基础规则", desc: "编排器 Core：理解需求、协调线程、跟进结果的规则。", icon: "core" },
  { key: "host.harness-thread-workspace", name: "工作目录", desc: "线程的工作目录、项目与 worktree 提示。", icon: "folder" },
  { key: "host.harness-repo-instructions", name: "仓库约定", desc: "AGENTS.md / CLAUDE.md 的项目约定。", icon: "file" },
  { key: "host.harness-tools", name: "工具契约", desc: "辅助工具的使用说明与调用约定。", icon: "tool" },
  { key: "host.harness-skills", name: "技能清单", desc: "可用技能列表与使用提示。", icon: "spark" },
  { key: "host.harness-web-tools", name: "联网工具", desc: "搜索、抓取与引用规则。", icon: "globe" },
  { key: "host.harness-browser", name: "浏览器", desc: "侧栏浏览器的导航与操作规则。", icon: "globe" },
  { key: "host.harness-connectors", name: "连接器", desc: "已启用连接器清单与按需加载规则。", icon: "plug" },
  { key: "host.harness-memory-bootstrap", name: "长期记忆", desc: "从记忆库注入的冻结记忆正文呈现。", icon: "brain" },
  { key: "host.harness-memory-tools", name: "记忆工具", desc: "记忆的检索、可信度与候选审批提示。", icon: "brain" },
  { key: "host.harness-goal-todo-protection", name: "目标与待办", desc: "本回合冻结的目标和待办快照。", icon: "target" },
  { key: "host.harness-orchestrator-scope", name: "编排器范围", desc: "编排器的项目范围与工作目录提示。", icon: "scope" },
  { key: "host.harness-history-recovery", name: "历史找回", desc: "交接后从历史找回上下文的提示。", icon: "history" },
  { key: "host.harness-images", name: "图像模型", desc: "可用图像模型目录与无模型提示。", icon: "image" },
  { key: "host.codemode", name: "Code Mode", desc: "Code Mode 说明与脚本工具清单。", icon: "code" },
];

// 语义图标：24x24 stroke，currentColor，装饰性（旁边有文字，aria-hidden）。
const ICONS = {
  core: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 16h6"/>',
  tool: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4L15 12l-3-3z"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.7 1.8L21.5 18l-1.8.7L19 20l-.7-1.3L16.5 18l1.8-.2z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/>',
  plug: '<path d="M9 3v6M15 3v6M7 9h10v3a5 5 0 0 1-10 0z"/><path d="M12 17v4"/>',
  brain: '<path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-1 5.8A3 3 0 0 0 7 18a3 3 0 0 0 2 2z"/><path d="M15 4a3 3 0 0 1 3 3 3 3 0 0 1 1 5.8A3 3 0 0 1 17 18a3 3 0 0 1-2 2z"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  scope: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 9h6v6H9z"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5L5 20"/>',
  code: '<path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/>',
};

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

// Tokens map to the settings page's Tailwind classes. 44px touch targets,
// visible focus ring, inline field errors, reduced-motion respected.
const css = `
.pc-wrap { display:flex; flex-direction:column; gap:14px; padding:2px 2px 12px; font-family:var(--font-sans); color:var(--text-primary); font-size:calc(12px * var(--fs-scale)); }
.pc-head h2 { margin:0 0 3px; font-size:calc(14px * var(--fs-scale)); font-weight:600; }
.pc-head p { margin:0; font-size:calc(11px * var(--fs-scale)); color:var(--text-muted); }
.pc-scope { display:flex; gap:6px; margin-bottom:2px; }
.pc-scope-btn { min-height:36px; padding:0 14px; border-radius:8px; border:1px solid var(--border); background:var(--surface-1); color:var(--text-secondary); font-size:calc(12px * var(--fs-scale)); cursor:pointer; }
.pc-scope-btn.active { border-color:var(--clay); background:var(--link-soft); color:var(--link); font-weight:600; }
.pc-total { display:flex; flex-direction:column; gap:8px; border-radius:12px; border:1px solid var(--border); background:var(--surface-1); padding:14px 16px; }
.pc-total.off { border-color:color-mix(in srgb, var(--status-bad) 40%, var(--border)); background:color-mix(in srgb, var(--status-bad) 5%, var(--surface-1)); }
.pc-row { display:flex; align-items:center; justify-content:space-between; gap:14px; }
.pc-name { font-weight:600; line-height:1.35; font-size:calc(12px * var(--fs-scale)); }
.pc-desc { margin-top:3px; font-size:calc(11px * var(--fs-scale)); color:var(--text-muted); line-height:1.4; }
.pc-toggle { position:relative; width:40px; height:24px; border-radius:12px; border:1px solid var(--border-strong); background:var(--surface-2); cursor:pointer; flex:none; padding:0; transition:background .15s, border-color .15s; }
.pc-toggle.on { background:var(--status-bad); border-color:var(--status-bad); }
.pc-knob { position:absolute; top:2px; left:2px; width:18px; height:18px; border-radius:50%; background:var(--surface-1); box-shadow:0 1px 2px rgba(0,0,0,.2); transition:left .15s; }
.pc-toggle.on .pc-knob { left:18px; }
.pc-list { display:flex; flex-direction:column; gap:8px; }
.pc-item { display:flex; align-items:center; gap:12px; border-radius:10px; border:1px solid var(--border); background:var(--surface-1); padding:12px 14px; transition:border-color .15s; }
.pc-item.off { border-color:color-mix(in srgb, var(--status-bad) 28%, var(--border)); }
.pc-item.replaced { border-color:color-mix(in srgb, var(--clay) 40%, var(--border)); }
.pc-well { flex:none; width:36px; height:36px; border-radius:8px; display:flex; align-items:center; justify-content:center; background:var(--surface-2); color:var(--text-secondary); }
.pc-well svg { width:18px; height:18px; }
.pc-item-main { flex:1; min-width:0; }
.pc-item-ctrl { flex:none; display:flex; align-items:center; gap:8px; }
.pc-mode { appearance:none; min-height:36px; padding:0 28px 0 10px; border-radius:8px; border:1px solid var(--border-strong); background:var(--surface-1) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E") no-repeat right 9px center; color:var(--text-primary); font-size:calc(11.5px * var(--fs-scale)); cursor:pointer; font-family:inherit; }
.pc-mode.off { color:var(--status-bad); }
.pc-mode.replaced { color:var(--link); border-color:var(--clay); }
.pc-edit { flex:none; min-width:44px; min-height:36px; padding:0 10px; border-radius:8px; border:1px solid var(--border); background:var(--surface-1); color:var(--text-secondary); cursor:pointer; font-size:calc(11px * var(--fs-scale)); }
.pc-edit:hover { background:var(--surface-2); }
.pc-editor { margin-top:12px; padding-top:12px; border-top:1px solid var(--border); }
.pc-editor-label { display:block; margin-bottom:6px; font-size:calc(11px * var(--fs-scale)); font-weight:600; color:var(--text-secondary); }
.pc-textarea { width:100%; box-sizing:border-box; min-height:120px; resize:vertical; padding:10px 12px; border-radius:8px; border:1px solid var(--border-strong); background:var(--surface-2); color:var(--text-primary); font-family:var(--font-mono, monospace); font-size:calc(11.5px * var(--fs-scale)); line-height:1.5; }
.pc-textarea.err { border-color:var(--status-bad); }
.pc-meta { display:flex; align-items:center; justify-content:space-between; gap:10px; margin-top:6px; }
.pc-count { font-size:calc(10.5px * var(--fs-scale)); color:var(--text-muted); }
.pc-count.over { color:var(--status-bad); }
.pc-actions { display:flex; gap:8px; }
.pc-btn { min-height:36px; padding:0 14px; border-radius:8px; border:1px solid var(--border-strong); background:var(--surface-1); color:var(--text-primary); cursor:pointer; font-size:calc(11.5px * var(--fs-scale)); font-family:inherit; }
.pc-btn:hover { background:var(--surface-2); }
.pc-btn.primary { background:var(--clay); border-color:var(--clay); color:#fff; }
.pc-btn.primary:hover { background:var(--clay-hover); }
.pc-field-err { margin-top:6px; font-size:calc(11px * var(--fs-scale)); color:var(--status-bad); }
.pc-foot { font-size:calc(11px * var(--fs-scale)); color:var(--text-muted); line-height:1.5; }
.pc-err { font-size:calc(11.5px * var(--fs-scale)); color:var(--status-bad); }
.pc-busy { opacity:.55; pointer-events:none; }
.pc-wrap button:focus-visible, .pc-wrap select:focus-visible, .pc-wrap textarea:focus-visible { outline:none; box-shadow:var(--focus-ring); }
@media (prefers-reduced-motion: reduce) { .pc-wrap * { transition:none !important; } }
`;

export default function createMod({ apiVersion, React, storage }) {
  if (apiVersion !== 3) throw new Error("提示词开关台需要 Mod API v3");
  const h = React.createElement;
  const { useState, useEffect, useCallback } = React;

  const MAX_BYTES = 32768; // 与宿主的每项字节上限一致。
  const byteLen = (s) => { try { return new TextEncoder().encode(s).length; } catch { return s.length; } };
  const modeOf = (val) => (val?.mode === "off" || val?.mode === "replace") ? val.mode : "original";

  function Item({ item, side, value, allOff, onMode, onSave, disabled }) {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(value?.mode === "replace" ? value.text : "");
    const [err, setErr] = useState("");
    const mode = modeOf(value);
    const effective = allOff ? "off" : mode;

    useEffect(() => { setDraft(value?.mode === "replace" ? value.text : ""); setErr(""); }, [value?.mode, value?.text]);

    const changeMode = (e) => {
      const next = e.target.value;
      if (next === "replace") { setEditing(true); setErr(""); return; }
      setEditing(false);
      onMode(item.key, next);
    };
    const save = () => {
      const bytes = byteLen(draft);
      if (bytes > MAX_BYTES) {
        setErr(`内容超过 ${MAX_BYTES} 字节上限（当前 ${bytes}）。请精简后再保存。`);
        return;
      }
      setErr("");
      onSave(item.key, draft);
      setEditing(false);
    };

    return h("div", { className: `pc-item${effective === "off" ? " off" : ""}${effective === "replace" ? " replaced" : ""}` },
      h("div", { className: "pc-well", "aria-hidden": "true" },
        h("svg", { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" },
          h("g", { dangerouslySetInnerHTML: { __html: ICONS[item.icon] || ICONS.core } }))),
      h("div", { className: "pc-item-main" },
        h("div", { className: "pc-name" }, item.name),
        h("div", { className: "pc-desc" }, item.desc),
        editing ? h("div", { className: "pc-editor" },
          h("label", { className: "pc-editor-label", htmlFor: `ta-${item.key}` }, `替换「${item.name}」的正文（将原样发给模型）`),
          h("textarea", {
            id: `ta-${item.key}`, className: `pc-textarea${err ? " err" : ""}`, value: draft,
            "aria-invalid": err ? "true" : "false", "aria-describedby": err ? `err-${item.key}` : undefined,
            placeholder: "留空保存等同于关闭该段；输入你希望模型看到的提示词正文。",
            onChange: (e) => setDraft(e.target.value),
            onBlur: () => { const b = byteLen(draft); setErr(b > MAX_BYTES ? `超过 ${MAX_BYTES} 字节` : ""); },
            disabled,
          }),
          h("div", { className: "pc-meta" },
            h("span", { className: `pc-count${byteLen(draft) > MAX_BYTES ? " over" : ""}` }, `${byteLen(draft)} / ${MAX_BYTES} 字节`),
            h("div", { className: "pc-actions" },
              h("button", { type: "button", className: "pc-btn", onClick: () => { setEditing(false); setErr(""); }, disabled }, "取消"),
              h("button", { type: "button", className: "pc-btn primary", onClick: save, disabled }, "保存替换"),
            ),
          ),
          err ? h("div", { id: `err-${item.key}`, className: "pc-field-err", role: "alert" }, err) : null,
        ) : null,
      ),
      h("div", { className: "pc-item-ctrl" },
        h("select", {
          className: `pc-mode${effective === "off" ? " off" : ""}${mode === "replace" && !allOff ? " replaced" : ""}`,
          value: mode, onChange: changeMode, disabled,
          "aria-label": `${item.name} 的提示词模式`, title: "原文 / 关闭 / 替换",
        },
          h("option", { value: "original" }, "原文"),
          h("option", { value: "off" }, "关闭"),
          h("option", { value: "replace" }, "替换"),
        ),
        mode === "replace" ? h("button", {
          type: "button", className: "pc-edit", onClick: () => { setEditing(v => !v); setErr(""); }, disabled,
          "aria-label": `编辑「${item.name}」的替换内容`, title: "编辑替换内容",
        }, "编辑") : null,
      ),
    );
  }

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

    const toggleAll = () => commit(c => ({ ...c, [side]: { ...c[side], allOff: !c[side].allOff } }));
    const setMode = (slot, mode) => commit(c => {
      const s = c[side]; const slots = { ...s.slots };
      if (mode === "original") delete slots[slot];
      else if (mode === "off") slots[slot] = { mode: "off" };
      return { ...c, [side]: { ...s, slots } };
    });
    const saveText = (slot, text) => commit(c => {
      const s = c[side]; const slots = { ...s.slots };
      slots[slot] = { mode: "replace", text };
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
        h("div", { className: "pc-scope", role: "tablist", "aria-label": "会话类型" }, ...SIDES.map(s => h("button", {
          type: "button", key: s.key, role: "tab", "aria-selected": side === s.key,
          className: `pc-scope-btn${side === s.key ? " active" : ""}`, onClick: () => setSide(s.key),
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
        h("div", { className: "pc-list" }, ...SLOTS.map(item => h(Item, {
          key: item.key, item, side, value: cur.slots[item.key], allOff: cur.allOff,
          onMode: setMode, onSave: saveText, disabled: busy,
        }))),
        err ? h("div", { className: "pc-err", role: "alert" }, err) : null,
        h("div", { className: "pc-foot" },
          "替换内容下次请求生效，不影响历史；留空保存等同于关闭该段。宿主上限每段 32768 字节。",
          h("br"),
          `存储：${meta.found ? `已保存 (rev ${meta.revision})` : "未保存过，使用宿主原文"}`,
        ),
      ),
    );
  }

  return { tabViews: { "prompt-control": Panel } };
}
