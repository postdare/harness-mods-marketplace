// 提示词开关台 — 浏览器侧：资源区常驻标签页。
// 线程/编排器两个 scope 各自独立；每个 scope 下逐项控制 15 个宿主段落。
// 每段三态：原文（保留宿主） / 关闭（置空该段） / 替换（自定义正文）。
// 另有「全部关闭」总开关（连 system 与工具定义一起移除）。
// 与 mod.mjs 共用 config key，样式照搬设置页卡片语言。

const STORAGE_KEY = "config";
const SIDES = [
  { key: "thread", label: "线程" },
  { key: "orchestrator", label: "编排器" },
];
// 15 个固定宿主段落：key 与 mod.mjs / catalog 一致。icon 是内联 SVG path 的语义分组。
const SLOTS = [
  {
    key: "core.thread",
    name: "线程基础规则",
    desc: "执行线程 Core：身份、处理请求、派发、汇报等基础规则。",
    icon: "core",
  },
  {
    key: "core.orchestrator",
    name: "编排器基础规则",
    desc: "编排器 Core：理解需求、协调线程、跟进结果的规则。",
    icon: "core",
  },
  {
    key: "host.harness-thread-workspace",
    name: "工作目录",
    desc: "线程的工作目录、项目与 worktree 提示。",
    icon: "folder",
  },
  {
    key: "host.harness-repo-instructions",
    name: "仓库约定",
    desc: "AGENTS.md / CLAUDE.md 的项目约定。",
    icon: "file",
  },
  { key: "host.harness-tools", name: "工具契约", desc: "辅助工具的使用说明与调用约定。", icon: "tool" },
  { key: "host.harness-skills", name: "技能清单", desc: "可用技能列表与使用提示。", icon: "spark" },
  { key: "host.harness-web-tools", name: "联网工具", desc: "搜索、抓取与引用规则。", icon: "globe" },
  { key: "host.harness-connectors", name: "连接器", desc: "已启用连接器清单与按需加载规则。", icon: "plug" },
  {
    key: "host.harness-memory-bootstrap",
    name: "长期记忆",
    desc: "从记忆库注入的冻结记忆正文呈现。",
    icon: "brain",
  },
  {
    key: "host.harness-memory-tools",
    name: "记忆工具",
    desc: "记忆的检索、可信度与候选审批提示。",
    icon: "brain",
  },
  {
    key: "host.harness-goal-todo-protection",
    name: "目标与待办",
    desc: "本回合冻结的目标和待办快照。",
    icon: "target",
  },
  {
    key: "host.harness-orchestrator-scope",
    name: "编排器范围",
    desc: "编排器的项目范围与工作目录提示。",
    icon: "scope",
  },
  {
    key: "host.harness-history-recovery",
    name: "历史找回",
    desc: "交接后从历史找回上下文的提示。",
    icon: "history",
  },
  { key: "host.harness-images", name: "图像模型", desc: "可用图像模型目录与无模型提示。", icon: "image" },
  { key: "host.codemode", name: "Code Mode", desc: "Code Mode 说明与脚本工具清单。", icon: "code" },
];

// 语义图标：24x24 stroke，currentColor，装饰性（旁边有文字，aria-hidden）。
const ICONS = {
  core: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 16h6"/>',
  tool: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4L15 12l-3-3z"/>',
  spark:
    '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.7 1.8L21.5 18l-1.8.7L19 20l-.7-1.3L16.5 18l1.8-.2z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/>',
  plug: '<path d="M9 3v6M15 3v6M7 9h10v3a5 5 0 0 1-10 0z"/><path d="M12 17v4"/>',
  brain:
    '<path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-1 5.8A3 3 0 0 0 7 18a3 3 0 0 0 2 2z"/><path d="M15 4a3 3 0 0 1 3 3 3 3 0 0 1 1 5.8A3 3 0 0 1 17 18a3 3 0 0 1-2 2z"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  scope: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 9h6v6H9z"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  image:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5L5 20"/>',
  code: '<path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/>',
};

const sideConfig = () => ({ allOff: false, slots: {}, append: "" });
const newConfig = () => ({ thread: sideConfig(), orchestrator: sideConfig(), extra: [] });

function normalizeSide(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return sideConfig();
  const slots = {};
  for (const [slot, value] of Object.entries(raw.slots ?? {})) {
    if (value?.mode === "off") slots[slot] = { mode: "off" };
    else if (value?.mode === "replace" && typeof value.text === "string")
      slots[slot] = { mode: "replace", text: value.text };
  }
  return { allOff: raw.allOff === true, slots, append: typeof raw.append === "string" ? raw.append : "" };
}

function normalizeConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return newConfig();
  if (raw.thread && raw.orchestrator) {
    return {
      thread: normalizeSide(raw.thread),
      orchestrator: normalizeSide(raw.orchestrator),
      extra: Array.isArray(raw.extra) ? raw.extra : [],
    };
  }
  const legacy = normalizeSide(raw);
  return {
    thread: { ...legacy, slots: { ...legacy.slots } },
    orchestrator: { ...legacy, slots: { ...legacy.slots } },
    extra: [],
  };
}

// Scoped styles use Harness theme tokens and the actual resource pane width.
const css = `
.lab-root {font:400 calc(12px * var(--fs-scale,1))/1.5 var(--font-sans,system-ui); color:var(--text-primary); min-width:0; overflow-wrap:anywhere}
.lab-head {display:flex; gap:10px; align-items:baseline; justify-content:space-between; padding:14px 16px 10px}
.lab-head .pc-name {font-size:1.25em}
.lab-head .pc-desc {white-space:nowrap; text-overflow:ellipsis; overflow:hidden; min-width:0}
.lab-tabs {display:flex; padding:3px; background:var(--ghost-hover); border-radius:8px; gap:2px}
.lab-root>.lab-tabs {margin:0 16px 4px}
.lab-tabs button {padding:5px 7px; flex:1; color:var(--text-secondary); font-size:.96em; border-radius:6px; cursor:pointer; white-space:nowrap}
.lab-tabs button[aria-pressed=true] {color:var(--text-primary); background:var(--surface-2); box-shadow:0 1px 3px #0001; font-weight:550}
.lab-body {display:flex;flex-direction:column;gap:12px; padding:12px 16px 24px; min-width:0}
.lab-body .pc-row {flex-wrap:wrap; gap:6px}
.lab-body .pc-desc {line-height:1.6; margin-top:0}
.lab-body .pc-btn {padding:4px 9px; min-height:30px;border-radius:6px}
.lab-root button:disabled {opacity:.5;cursor:default}
.lab-body button:focus-visible,.lab-root .lab-tabs button:focus-visible,.lab-field:focus-visible {outline:1.5px solid var(--accent)}
.lab-box,.lab-plan {display:grid; grid-template-columns:minmax(0,1fr); gap:9px; padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--surface-1)}
.lab-plan {border-width:0 0 1px;border-radius:0;background:none;padding:10px 0}
.lab-field {width:100%;min-width:0;padding:7px 9px;color:inherit;border:1px solid var(--border);border-radius:6px;background:var(--surface-1)}
.lab-body .pc-row .lab-field {flex:1}
.lab-body textarea {min-height:84px;margin-top:6px}
.lab-body details {border-top:1px solid var(--border);padding-top:8px}
.lab-body summary {cursor:pointer; color:var(--text-secondary)}
.lab-body pre {white-space:pre-wrap;overflow-wrap:anywhere;max-height:240px;overflow:auto; font:inherit;font-family:var(--font-mono,monospace);padding:8px; background:var(--ghost-hover);border-radius:6px}
.lab-table {border-collapse:collapse;width:100%;table-layout:fixed;font-variant-numeric:tabular-nums}
.lab-table th,.lab-table td {padding:6px 2px;text-align:right;border-bottom:1px solid var(--border)}
.lab-table :first-child:is(td,th) {text-align:left;width:39%;color:var(--text-secondary)}

.pc-wrap { display:flex; flex-direction:column; gap:14px; padding:14px 16px 22px; container-type:inline-size; font-family:var(--font-sans); color:var(--text-primary); font-size:calc(12px * var(--fs-scale)); }
.pc-scope { display:flex; gap:16px; margin-bottom:2px; border-bottom:1px solid var(--border); margin:0; }
.pc-scope-btn { min-height:26px; padding:0 1px 8px; border-radius:0; border:0; background:transparent; color:var(--text-muted); font-size:calc(12px * var(--fs-scale)); cursor:pointer; border-bottom:2px solid transparent; }
.pc-scope-btn.active { border-color:var(--text-primary); background:var(--link-soft); color:var(--text-primary); font-weight:600; }
.pc-total { display:flex; flex-direction:column; border-radius:8px; border:1px solid var(--border); background:var(--surface-1); padding:10px 12px; }
.pc-total.off { border-color:color-mix(in srgb, var(--status-bad) 40%, var(--border)); background:color-mix(in srgb, var(--status-bad) 5%, var(--surface-1)); }
.pc-row { display:flex; align-items:center; justify-content:space-between; gap:14px; }
.pc-name { font-weight:600; line-height:1.35; font-size:calc(12px * var(--fs-scale)); }
.pc-desc { margin-top:3px; font-size:calc(11px * var(--fs-scale)); color:var(--text-muted); line-height:1.4; }
.pc-toggle { position:relative; width:40px; height:24px; border-radius:12px; border:1px solid var(--border-strong); background:var(--surface-2); cursor:pointer; flex:none; padding:0; transition:background .15s, border-color .15s; }
.pc-toggle.on { background:var(--status-bad); border-color:var(--status-bad); }
.pc-knob { position:absolute; top:2px; left:2px; width:18px; height:18px; border-radius:50%; background:var(--surface-1); box-shadow:0 1px 2px rgba(0,0,0,.2); transition:left .15s; }
.pc-toggle.on .pc-knob { left:18px; }
.pc-list { display:flex; flex-direction:column; gap:0; }
.pc-item { display:grid; align-items:center; gap:5px 8px; border-radius:0; border:0; background:transparent; padding:11px 0; grid-template-columns:18px minmax(0,1fr) auto; border-bottom:1px solid var(--border); }
.pc-well { flex:none; width:18px; height:18px; border-radius:8px; display:flex; align-items:center; justify-content:center; background:transparent; color:var(--text-secondary); }
.pc-well svg { width:18px; height:18px; }
.pc-item-main { flex:1; min-width:0; }

.pc-seg { display:inline-flex; padding:2px; gap:2px; border-radius:7px; border:0; background:var(--ghost-hover); grid-column:3; grid-row:1; }
.pc-seg-btn { min-width:0; min-height:25px; padding:2px 7px; border:0; border-radius:5px; background:transparent; color:var(--text-secondary); cursor:pointer; font-family:inherit; font-size:calc(11.5px * var(--fs-scale)); }
.pc-seg-btn:hover { background:var(--surface-1); }
.pc-seg-btn.active { background:var(--surface-2); color:var(--text-primary); font-weight:600; box-shadow:0 1px 2px rgba(0,0,0,.1); }
.pc-seg-btn.active.off { color:var(--status-bad); }
.pc-seg-btn.active.replaced { color:var(--link); }
.pc-editor { margin-top:12px; padding-top:7px; border-top:1px solid var(--border); grid-column:1/-1; grid-row:3; border:0; margin:0; }
.pc-editor-label { display:block; margin-bottom:6px; font-size:calc(11px * var(--fs-scale)); font-weight:600; color:var(--text-secondary); }
.pc-textarea { width:100%; box-sizing:border-box; min-height:120px; resize:vertical; padding:10px 12px; border-radius:8px; border:1px solid var(--border-strong); background:var(--surface-2); color:var(--text-primary); font-family:var(--font-mono, monospace); font-size:calc(11.5px * var(--fs-scale)); line-height:1.5; }
.pc-textarea.err { border-color:var(--status-bad); }
.pc-meta { display:flex; align-items:center; justify-content:space-between; gap:10px; margin-top:6px; flex-wrap:wrap; }
.pc-count { font-size:calc(10.5px * var(--fs-scale)); color:var(--text-muted); }
.pc-count.over { color:var(--status-bad); }
.pc-actions { display:flex; gap:8px; }
.pc-btn { min-height:30px; padding:0 10px; border-radius:6px; border:1px solid var(--border-strong); background:var(--surface-1); color:var(--text-primary); cursor:pointer; font-size:calc(11.5px * var(--fs-scale)); font-family:inherit; }
.pc-btn:hover { background:var(--surface-2); }
.pc-btn.primary { background:var(--cta); border-color:var(--cta); color:var(--cta-fg); }
.pc-btn.primary:hover { background:var(--cta-hover); }
.pc-field-err { margin-top:6px; font-size:calc(11px * var(--fs-scale)); color:var(--status-bad); }
.pc-foot { min-height:1.5em; font-size:calc(11px * var(--fs-scale)); color:var(--text-muted); line-height:1.5; }
.pc-err { position:sticky; top:0; z-index:1; background:var(--surface-0); padding:9px 0; font-size:calc(11.5px * var(--fs-scale)); color:var(--status-bad); }
.pc-wrap button:focus-visible, .pc-wrap select:focus-visible, .pc-wrap textarea:focus-visible { outline:none; box-shadow:var(--focus-ring); }
.pc-filter {display:flex;gap:6px;align-items:center}
.pc-filter input {min-width:0;flex:1;border:1px solid var(--border);border-radius:7px;background:var(--surface-1);padding:6px 9px;color:inherit}
.pc-filter button {white-space:nowrap;border-radius:6px;padding:6px 9px;cursor:pointer}
.pc-filter button[aria-pressed=true],.pc-filter button:hover {background:var(--ghost-selected)}
.pc-group {font-weight:550;color:var(--text-secondary);padding:8px 0 2px}
.pc-wrap .pc-item-main {display:contents}
.pc-wrap .pc-item .pc-desc {grid-column:2/-1;grid-row:2;margin:0}
.pc-wrap button:disabled {cursor:default;opacity:.56}
.pc-wrap input:focus-visible {outline:1px solid var(--accent)}
.pc-notice {padding:9px 0;color:var(--text-secondary)}
@container(max-width:280px){.pc-wrap .pc-seg {grid-row:3;grid-column:2/-1;justify-self:start}.pc-wrap .pc-editor{grid-row:4}}
@media (prefers-reduced-motion: reduce) { .pc-wrap * { transition:none !important; } }
`;

const groups = [
  [
    "基础与工作区",
    [
      "core.thread",
      "core.orchestrator",
      "host.harness-thread-workspace",
      "host.harness-orchestrator-scope",
      "host.harness-repo-instructions",
    ],
  ],
  [
    "工具与技能",
    [
      "host.harness-tools",
      "host.harness-skills",
      "host.harness-web-tools",
      "host.harness-connectors",
      "host.harness-images",
      "host.codemode",
    ],
  ],
  [
    "记忆与上下文",
    [
      "host.harness-memory-bootstrap",
      "host.harness-memory-tools",
      "host.harness-goal-todo-protection",
      "host.harness-history-recovery",
    ],
  ],
];
function available(key, kind) {
  if (["core.thread", "host.harness-thread-workspace"].includes(key)) return kind === "thread";
  if (["core.orchestrator", "host.harness-orchestrator-scope", "host.harness-history-recovery"].includes(key))
    return kind === "orchestrator";
  return true;
}

export default function createMod({ React, storage, invokeCommand }) {
  const h = React.createElement;
  const { useState, useEffect, useCallback } = React;

  const MAX_BYTES = 32768; // 与宿主的每项字节上限一致。
  const byteLen = (s) => {
    try {
      return new TextEncoder().encode(s).length;
    } catch {
      return s.length;
    }
  };
  const modeOf = (val) => (val?.mode === "off" || val?.mode === "replace" ? val.mode : "original");

  function Item({ item, side, value, onMode, onSave, onEdit, disabled }) {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(value?.mode === "replace" ? value.text : "");
    const [err, setErr] = useState("");
    const mode = modeOf(value);
    const displayMode = editing ? "replace" : mode;

    const pickMode = async (next) => {
      if (next === "replace") {
        onEdit();
        if (!editing) setDraft(value?.text ?? "");
        setEditing(true);
        setErr("");
        return;
      }
      if (await onMode(item.key, next)) setEditing(false);
    };
    const save = async () => {
      const bytes = byteLen(draft);
      if (bytes > MAX_BYTES) {
        setErr(`内容超过 ${MAX_BYTES} 字节上限（当前 ${bytes}）。请精简后再保存。`);
        return;
      }
      setErr("");
      if (await onSave(item.key, draft)) setEditing(false);
    };

    return h(
      "div",
      { className: "pc-item" },
      h(
        "div",
        { className: "pc-well", "aria-hidden": "true" },
        h(
          "svg",
          {
            viewBox: "0 0 24 24",
            fill: "none",
            stroke: "currentColor",
            strokeWidth: 1.8,
            strokeLinecap: "round",
            strokeLinejoin: "round",
          },
          h("g", { dangerouslySetInnerHTML: { __html: ICONS[item.icon] || ICONS.core } }),
        ),
      ),
      h(
        "div",
        { className: "pc-item-main" },
        h("div", { className: "pc-name" }, item.name),
        h("div", { className: "pc-desc" }, item.desc),
        editing
          ? h(
              "div",
              { className: "pc-editor" },
              h(
                "label",
                { className: "pc-editor-label", htmlFor: `ta-${side}-${item.key}` },
                `替换「${item.name}」的正文（将原样发给模型）`,
              ),
              h("textarea", {
                autoFocus: true,
                id: `ta-${side}-${item.key}`,
                className: `pc-textarea${err ? " err" : ""}`,
                value: draft,
                "aria-invalid": err ? "true" : "false",
                "aria-describedby": err ? `err-${side}-${item.key}` : undefined,
                placeholder: "留空保存等同于关闭该段；输入你希望模型看到的提示词正文。",
                onChange: (e) => {
                  onEdit();
                  setDraft(e.target.value);
                },
                onBlur: () => {
                  const b = byteLen(draft);
                  setErr(b > MAX_BYTES ? `超过 ${MAX_BYTES} 字节` : "");
                },
                disabled,
              }),
              h(
                "div",
                { className: "pc-meta" },
                h(
                  "span",
                  { className: `pc-count${byteLen(draft) > MAX_BYTES ? " over" : ""}` },
                  `${byteLen(draft).toLocaleString("zh-CN")} / 32,768 字节`,
                ),
                h(
                  "div",
                  { className: "pc-actions" },
                  h(
                    "button",
                    {
                      type: "button",
                      className: "pc-btn",
                      onClick: () => {
                        setEditing(false);
                        setErr("");
                      },
                      disabled,
                    },
                    "取消",
                  ),
                  h(
                    "button",
                    { type: "button", className: "pc-btn primary", onClick: save, disabled },
                    "保存替换",
                  ),
                ),
              ),
              err
                ? h("div", { id: `err-${side}-${item.key}`, className: "pc-field-err", role: "alert" }, err)
                : null,
            )
          : null,
      ),
      h(
        "div",
        { className: "pc-seg", role: "group", "aria-label": `${item.name} 的提示词模式` },
        ...[
          ["original", "原文"],
          ["off", "关闭"],
          ["replace", "替换"],
        ].map(([val, label]) => {
          const active = displayMode === val;
          const cls = `pc-seg-btn${active ? " active" : ""}${val === "off" ? " off" : ""}${val === "replace" ? " replaced" : ""}`;
          return h(
            "button",
            {
              type: "button",
              key: val,
              className: cls,
              "aria-pressed": active,
              disabled,
              onClick: () => pickMode(val),
              title: label,
            },
            label,
          );
        }),
      ),
    );
  }

  function Panel({ projectId, projectName, root, scope, editor }) {
    const [config, setConfig] = useState(newConfig());
    const [revision, setRevision] = useState(null);
    const [side, setSide] = useState(scope?.kind === "thread" ? "thread" : "orchestrator");
    const [query, setQuery] = useState("");
    const [changedOnly, setChangedOnly] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const [saved, setSaved] = useState(false);
    const [err, setErr] = useState("");
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
      setBusy(true);
      setSaved(false);
      try {
        const res = await storage.get(STORAGE_KEY);
        setRevision(res.revision);
        setConfig(res.found ? normalizeConfig(res.value) : newConfig());
        setErr("");
      } catch (e) {
        setErr(`读取失败：${String(e?.message ?? e)}`);
      } finally {
        setBusy(false);
      }
    }, []);
    useEffect(() => {
      editor.current = { reload: load };
      void load();
    }, [load]);

    const commit = async (mutate) => {
      if (busy || revision === null) return false;
      setBusy(true);
      setErr("");
      try {
        const next = mutate(config);
        if (byteLen(JSON.stringify(next)) > MAX_BYTES)
          throw new Error("项目配置合计超过 32 KiB，请精简替换内容。");
        const written = await storage.set(STORAGE_KEY, next, { ifRevision: revision });
        setRevision(written.revision);
        setConfig(next);
        setConfirm(false);
        setSaved(true);
        return true;
      } catch (e) {
        // 失败时清掉过期的“已保存”，避免与错误提示并存；成功时不再闪回 false→true。
        setSaved(false);
        setErr("保存失败，改动未生效。" + e.message);
        return false;
      } finally {
        setBusy(false);
      }
    };
    const toggleAll = () => commit((c) => ({ ...c, [side]: { ...c[side], allOff: !c[side].allOff } }));
    const setMode = (slot, mode) =>
      commit((c) => {
        const s = c[side];
        const slots = { ...s.slots };
        if (mode === "original") delete slots[slot];
        else if (mode === "off") slots[slot] = { mode: "off" };
        return { ...c, [side]: { ...s, slots } };
      });
    const saveText = (slot, text) =>
      commit((c) => {
        const s = c[side];
        const slots = { ...s.slots };
        slots[slot] = text ? { mode: "replace", text } : { mode: "off" };
        return { ...c, [side]: { ...s, slots } };
      });

    const cur = config[side];

    const disabled = busy || revision === null;
    const needle = query.trim().toLowerCase();
    const count = (kind) =>
      SLOTS.filter((item) => available(item.key, kind) && config[kind].slots[item.key]).length;
    function matches(item, kind) {
      return (
        available(item.key, kind) &&
        (!changedOnly || config[kind].slots[item.key]) &&
        [item.key, item.name, item.desc].some((value) => value.toLowerCase().includes(needle))
      );
    }
    return h(
      "section",
      { className: "pc-wrap" },

      h(
        "div",
        { className: "pc-scope", role: "group", "aria-label": "会话类型" },
        ...SIDES.map((s) =>
          h(
            "button",
            {
              type: "button",
              key: s.key,
              "aria-pressed": side === s.key,
              "aria-label": s.label,
              disabled,
              className: "pc-scope-btn" + (side === s.key ? " active" : ""),
              onClick: () => {
                setSide(s.key);
                setConfirm(false);
                setSaved(false);
              },
            },
            s.label,
            count(s.key) ? " · " + count(s.key) : "",
          ),
        ),
      ),
      h(
        "div",
        { className: "pc-total" + (cur.allOff || confirm ? " off" : "") },
        h(
          "div",
          { className: "pc-row" },
          h(
            "div",
            null,
            h("div", { className: "pc-name" }, "全部关闭"),
            h(
              "div",
              { className: "pc-desc" },
              cur.allOff
                ? "系统提示和工具已暂停，恢复后沿用下方配置。"
                : "关闭后仅发送对话，不发送系统提示和工具定义。",
            ),
          ),
          h(
            "button",
            {
              type: "button",
              className: "pc-toggle" + (cur.allOff ? " on" : ""),
              role: "switch",
              "aria-checked": cur.allOff,
              "aria-label": "全部关闭",
              disabled,
              onClick: () => (cur.allOff ? toggleAll() : setConfirm(!confirm)),
            },
            h("span", { className: "pc-knob" }),
          ),
        ),
        confirm &&
          h(
            "div",
            { className: "pc-actions" },
            h("button", { className: "pc-btn", disabled, onClick: () => setConfirm(false) }, "取消"),
            h("button", { className: "pc-btn primary", disabled, onClick: toggleAll }, "确认全部关闭"),
          ),
      ),
      h(
        "div",
        { className: "pc-filter" },
        h("input", {
          type: "search",
          value: query,
          placeholder: "搜索提示词段落",
          "aria-label": "搜索提示词段落",
          onChange: (e) => setQuery(e.target.value),
        }),
        h(
          "button",
          { type: "button", "aria-pressed": changedOnly, onClick: () => setChangedOnly(!changedOnly) },
          "仅看已修改 · " + count(side),
        ),
      ),
      err &&
        h(
          "div",
          { className: "pc-err", role: "alert" },
          err,
          " ",
          h("button", { className: "pc-btn", disabled: busy, onClick: load }, "重新读取"),
        ),
      h(
        "div",
        { role: "status", className: "pc-foot" },
        saved && !err ? "已保存 · 下次请求生效" : "",
      ),
      !SLOTS.some((item) => matches(item, side)) &&
        h("div", { className: "pc-notice" }, needle ? "没有匹配的段落" : "当前范围没有修改"),
      ...SIDES.map(({ key: kind }) =>
        h(
          "div",
          { key: kind, hidden: kind !== side },
          ...groups.map(([title, keys]) => {
            const items = keys
              .map((key) => SLOTS.find((item) => item.key === key))
              .filter((item) => available(item.key, kind));
            return h(
              "div",
              { key: title, hidden: !items.some((item) => matches(item, kind)) },
              h("div", { className: "pc-group" }, title),
              ...items.map((item) =>
                h(
                  "div",
                  { key: item.key, hidden: !matches(item, kind) },
                  h(Item, {
                    item,
                    side: kind,
                    value: config[kind].slots[item.key],
                    onMode: setMode,
                    onSave: saveText,
                    onEdit: () => setSaved(false),
                    disabled: disabled || config[kind].allOff || confirm || kind !== side,
                  }),
                ),
              ),
            );
          }),
        ),
      ),
    );
  }
  const num = (n) => (n == null ? "—" : n.toLocaleString("zh-CN", { maximumFractionDigits: 2 }));
  const seconds = (ms) => (ms == null ? "—" : ms < 1000 ? num(ms) + " ms" : num(ms / 1000) + " s");
  const row = (...children) =>
    h(
      "div",
      { className: "pc-row" },
      ...children.map((child, i) => (typeof child === "string" ? h("span", { key: i }, child) : child)),
    );
  const box = (...children) => h("div", { className: "lab-box" }, ...children);
  const hint = (text) => h("div", { className: "pc-desc" }, text);
  const title = (text) => h("div", { className: "pc-name" }, text);
  const action = (label, onClick, primary = false, disabled = false) =>
    h("button", { type: "button", className: "pc-btn" + (primary ? " primary" : ""), onClick, disabled }, label);
  const fold = (label, ...children) => h("details", null, h("summary", null, label), ...children);
  const field = (name, value, onChange, props = {}) =>
    h("input", {
      className: "lab-field",
      "aria-label": name,
      placeholder: name,
      value,
      onChange: (e) => onChange(e.target.value),
      ...props,
    });
  const area = (name, value, onChange, props = {}) =>
    h("textarea", {
      className: "pc-textarea",
      "aria-label": name,
      placeholder: name,
      value,
      onChange: (e) => onChange(e.target.value),
      ...props,
    });
  const metrics = (rows) =>
    h(
      "table",
      { className: "lab-table" },
      h("thead", null, h("tr", null, ...["指标", "A", "B"].map((x) => h("th", { key: x }, x)))),
      h(
        "tbody",
        null,
        ...rows.map(([key, a, b]) => h("tr", { key }, h("td", null, key), h("td", null, a), h("td", null, b))),
      ),
    );
  const choices = (options, selected, choose, disabled = false) =>
    h(
      "div",
      { className: "lab-tabs" },
      ...options.map(([key, label]) =>
        h(
          "button",
          { type: "button", key, disabled, "aria-pressed": selected === key, onClick: () => choose(key) },
          label,
        ),
      ),
    );
  const presetTasks = [
    ["配置查询", "配置为 qa=8100, prod=8200，当前环境为 prod。只输出端口号，不附加任何解释。", "8200"],
    [
      "代码推理",
      "JavaScript 表达式 [2,3,4].map(n=>n*2).filter(n=>n>4).join('-') 的结果是什么？只输出字符串内容，不加引号。",
      "6-8",
    ],
    [
      "格式遵循",
      "从日志 ERROR code=E42 retry=false 中提取错误码。只输出紧凑 JSON 对象，唯一字段为 code。",
      '{"code":"E42"}',
    ],
  ];
  // Harness creates one UI module instance per project. Keep explicit pins
  // through resource-tab remounts, never in shared Mod storage.
  let pinned = {};
  const subscribers = new Set();
  function subscribe(fn) {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  }
  function setPair(value) {
    pinned = value;
    for (const fn of subscribers) fn();
  }
  function Lab({ projectId, projectName, scope }) {
    const [page, setPage] = useState("edit");
    const [profiles, setProfiles] = useState([]);
    const [name, setName] = useState("");
    const [sample, setSample] = useState({ state: "idle" });
    const pair = React.useSyncExternalStore(subscribe, () => pinned);
    const [texts, setTexts] = useState(() => ({ A: pair.A?.system ?? "", B: pair.B?.system ?? "" }));
    const [modelOptions, setModelOptions] = useState([]);
    const [modelIndex, setModelIndex] = useState(0);
    const [repeats, setRepeats] = useState(1);
    const [task, setTask] = useState(presetTasks[0][1]);
    const [expected, setExpected] = useState(presetTasks[0][2]);
    const [rows, setRows] = useState([]);
    const [running, setRunning] = useState(false);
    const stop = React.useRef(false);
    const alive = React.useRef(true);
    const [labError, setLabError] = useState("");
    const [notice, setNotice] = useState("");
    const [review, setReview] = useState(false);
    const [snapshot, setSnapshot] = useState(null);
    const [profileAction, setProfileAction] = useState(null);
    const [saving, setSaving] = useState(false);
    const issueId = scope?.kind === "thread" ? scope.id : null;
    const editor = React.useRef(null);
    const model = modelOptions[modelIndex];
    const cmd = async (id, input) => {
      const result = await invokeCommand(id, input ? JSON.stringify(input) : "", {
        issueId,
        conversationId: issueId || "",
      });
      if (result.error || !result.output) throw new Error(result.error || "未收到结果");
      return result.output;
    };
    useEffect(() => {
      alive.current = true;
      return () => {
        alive.current = false;
        stop.current = true;
      };
    }, []);
    function navigate(key) {
      setPage(key);
      setLabError("");
      setNotice("");
      setReview(false);
      setProfileAction(null);
    }
    async function readProfiles() {
      const [active, keys] = await Promise.all([storage.get("config"), storage.keys({ limit: 256 })]);
      const list = await Promise.all(
        keys.keys
          .filter((k) => k.startsWith("lab:"))
          .map(async (k) => ({ key: k, ...(await storage.get(k)).value })),
      );
      setSnapshot({
        config: active.found ? normalizeConfig(active.value) : newConfig(),
        revision: active.revision,
      });
      setProfiles(list.filter((p) => p.config).sort((a, b) => b.at - a.at));
    }
    useEffect(() => {
      if (page === "plans") readProfiles().catch((e) => setLabError(e.message));
      if (page === "experiment" && !modelOptions.length)
        cmd("models")
          .then(({ current, choices }) => {
            const all = [current, ...choices].filter(Boolean);
            setModelOptions(
              all.filter(
                (m, i) => all.findIndex((x) => x.providerId === m.providerId && x.modelId === m.modelId) === i,
              ),
            );
          })
          .catch((e) => setLabError(e.message));
    }, [page]);
    async function manage(kind, profile) {
      setSaving(true);
      setLabError("");
      setNotice("");
      try {
        const guard = { ifRevision: snapshot.revision };
        if (kind === "save") {
          if (!name.trim() || profiles.some((p) => p.name === name.trim()))
            throw new Error("请输入未使用的方案名");
          await storage.set(
            "lab:" + crypto.randomUUID(),
            { name: name.trim(), at: Date.now(), config: snapshot.config },
            guard,
          );
          setName("");
          setNotice("已保存当前项目的两组配置");
        } else if (kind === "delete") {
          await storage.delete(profile.key, guard);
        } else {
          await storage.set("config", profile.config, guard);
          setNotice("已应用「" + profile.name + "」，下一次请求生效");
        }
        await readProfiles();
        await editor.current?.reload();
      } catch (e) {
        setLabError(e.message + " · 重新打开方案页后核对版本");
      } finally {
        setSaving(false);
        setProfileAction(null);
      }
    }
    // Only show registered host slots in saved plans. Leave stored data intact.
    const planSlots = (part) =>
      Object.entries(part.slots).filter(([id]) => !id.startsWith("host.") || SLOTS.some((item) => item.key === id));
    const describe = (cfg) =>
      SIDES.map(({ key, label }) => {
        const part = cfg[key];
        return (
          label +
          " " +
          (part.allOff ? "全部关闭" : planSlots(part).length + " 项修改" + (part.append ? " + 追加" : ""))
        );
      }).join("　");
    const planList =
      page === "plans" &&
      snapshot &&
      h(
        React.Fragment,
        null,
        box(
          title("保存为方案"),
          hint("保存已生效的线程与编排器配置，不包括编辑草稿。"),
          hint(describe(snapshot.config)),
          row(
            field("方案名称", name, setName, { maxLength: 40 }),
            action("保存方案", () => manage("save"), true, saving || !name.trim()),
          ),
        ),
        row(
          title("项目方案"),
          action(
            "恢复默认",
            () => setProfileAction({ kind: "apply", profile: { name: "宿主默认", config: newConfig() } }),
            false,
            saving,
          ),
        ),
        profileAction &&
          box(
            title(
              (profileAction.kind === "delete" ? "删除" : "应用") + "「" + profileAction.profile.name + "」？",
            ),
            hint(
              profileAction.kind === "delete"
                ? "不影响当前生效配置。"
                : "将覆盖本项目两种会话的配置，建议先保存当前方案。" + describe(profileAction.profile.config),
            ),
            row(
              action("返回", () => setProfileAction(null), false, saving),
              action("确认", () => manage(profileAction.kind, profileAction.profile), true, saving),
            ),
          ),
        !profiles.length && hint("还没有方案。建议先保留当前基线。"),
        ...profiles.map((p) =>
          h(
            "div",
            { key: p.key, className: "lab-plan" },
            row(
              title(p.name),
              JSON.stringify(p.config) === JSON.stringify(snapshot.config)
                ? hint("当前配置")
                : action("应用", () => setProfileAction({ kind: "apply", profile: p }), false, saving),
            ),
            hint(describe(p.config)),
            fold(
              "查看变更",
              ...SIDES.map(({ key, label }) =>
                h(
                  "div",
                  { key },
                  title(label),
                  ...planSlots(p.config[key]).map(([id, v]) =>
                    h(
                      "div",
                      { key: id },
                      hint(
                        (SLOTS.find((i) => i.key === id)?.name || id) +
                          " · " +
                          (v.mode === "off" ? "关闭" : "替换"),
                      ),
                      v.text && h("pre", null, v.text),
                    ),
                  ),
                  p.config[key].append && h("pre", null, p.config[key].append),
                ),
              ),
              action("删除方案", () => setProfileAction({ kind: "delete", profile: p }), false, saving),
            ),
          ),
        ),
      );
    const sequence = React.useRef(0);
    async function inspect(id) {
      const seq = ++sequence.current;
      try {
        const next = await cmd(id);
        if (seq !== sequence.current) return;
        setSample(next);
        setLabError("");
        if (id === "clear") {
          setNotice("已清除本次采集，A/B 副本不受影响。");
        }
      } catch (e) {
        setLabError(e.message);
      }
    }
    const observing = sample.state === "armed" || sample.state === "recording";
    useEffect(() => {
      if (page !== "observe") return;
      void inspect("sample");
      if (!observing) return;
      const timer = setInterval(() => {
        if (!document.hidden) void inspect("sample");
      }, 1500);
      return () => clearInterval(timer);
    }, [page, observing]);
    useEffect(() => {
      if (!sample.until) return;
      const timer = setTimeout(() => setSample({ state: "idle" }), Math.max(0, sample.until - Date.now()));
      return () => clearTimeout(timer);
    }, [sample.until]);
    function pin(which) {
      setPair({ ...pair, [which]: { ...sample, issue: issueId || "编排器" } });
      setTexts({ ...texts, [which]: sample.system ?? "" });
      setRows([]);
      setNotice("已放入 " + which + " 组，切到 A/B 可编辑副本");
    }
    const observation =
      page === "observe" &&
      h(
        React.Fragment,
        null,
        box(
          row(
            title(issueId ? "当前线程" : "项目编排器"),
            hint(
              { idle: "未采集", armed: "等待下一回合", recording: "采集中", done: "已完成", failed: "回合失败" }[
                sample.state
              ],
            ),
          ),
          hint(
            "开启后在当前会话发送消息，仅采集下一回合。正文可能含私密信息。Bridge 保留 10 分钟；固定到 A/B 的副本在本页项目内保留，刷新页面清空。",
          ),
          row(
            action("清除采集", () => inspect("clear")),
            action(observing ? "刷新进度" : "采集下一回合", () => inspect(observing ? "sample" : "arm"), true),
          ),
        ),
        sample.requests > 0 &&
          box(
            title(sample.model),
            hint(sample.provider + " · " + sample.protocol),
            row("首个请求的系统提示", num(sample.bytes) + " B"),
            row("工具定义", num(sample.tools) + " 个 · " + num(sample.toolBytes) + " B"),
            row("模型请求 / 工具调用", sample.requests + " / " + sample.calls),
            row("输入 / 输出", num(sample.input) + " / " + num(sample.output)),
            row("总 Token / 缓存读取", num(sample.totalTokens) + " / " + num(sample.cacheRead)),
            sample.totalTokens === 0 && hint("未获得有效 Token 用量，不能按零消耗解读。"),
            row("回合耗时", seconds(sample.elapsed)),
            sample.changed && hint("回合内提示、模型或工具发生变化，正文仅展示首个请求。"),
            sample.system === null
              ? hint("正文超过 64 KiB，未保存全文。")
              : fold("查看系统提示", h("pre", null, sample.system || "未读取到系统提示")),
            sample.state === "done" &&
              sample.system !== null &&
              row(...["A", "B"].map((which) => action("作为 " + which + " 组", () => pin(which)))),
          ),
        (pair.A || pair.B) &&
          row(
            hint("已固定 " + Object.keys(pair).join("、") + " · 同一项目内切换线程可保留"),
            action("取消固定", () => {
              setPair({});
              setTexts({ A: "", B: "" });
              setRows([]);
            }),
          ),
        pair.A &&
          pair.B &&
          box(
            title("真实回合对照"),
            hint(
              pair.A.model !== pair.B.model || pair.A.provider !== pair.B.provider
                ? "模型不同，无法单独归因于提示词。"
                : "手动采样，请核对两次任务与上下文是否一致。",
            ),
            metrics([
              ["会话", pair.A.issue, pair.B.issue],
              ["模型", pair.A.model, pair.B.model],
              ...Object.entries({
                bytes: "提示字节",
                requests: "模型请求",
                calls: "工具调用",
                totalTokens: "总 Token",
                output: "输出",
                cacheRead: "缓存读取",
              }).map(([k, l]) => [l, num(pair.A[k]), num(pair.B[k])]),
              ["耗时", seconds(pair.A.elapsed), seconds(pair.B.elapsed)],
            ]),
          ),
      );
    function update(fn) {
      setReview(false);
      setRows([]);
      setNotice("");
      setLabError("");
      fn();
    }
    async function run() {
      if (!review || running) return;
      setRunning(true);
      stop.current = false;
      setRows([]);
      setReview(false);
      setLabError("");
      const results = [];
      try {
        for (let i = 0; i < repeats; i++) {
          for (const arm of i % 2 ? ["B", "A"] : ["A", "B"]) {
            if (stop.current || !alive.current) return;
            const result = await cmd("trial", { task, system: texts[arm], model });
            if (!alive.current) return;
            const item = {
              ...result,
              arm,
              round: i + 1,
              pass: result.stopReason === "stop" && result.text.trim() === expected.trim(),
            };
            results.push(item);
            setRows([...results]);
            if (result.stopReason !== "stop") throw new Error("请求未完整结束：" + result.stopReason);
          }
        }
      } catch (e) {
        setLabError("评测中断：" + e.message);
      } finally {
        if (alive.current) setRunning(false);
      }
    }
    function report() {
      const groups = ["A", "B"].map((arm) => rows.filter((r) => r.arm === arm));
      const stat = (name, fn) => [name, ...groups.map((g) => (g.length ? fn(g) : "—"))];
      const mean = (g, value) => g.reduce((n, r) => n + value(r), 0) / g.length;
      const percentile = (g, p) =>
        seconds(g.map((r) => r.elapsed).sort((a, b) => a - b)[Math.ceil(g.length * p) - 1]);
      const complete =
        rows.length === repeats * 2 &&
        rows.every((r) => r.stopReason === "stop" && r.model === rows[0].model && r.provider === rows[0].provider);
      return box(
        title(complete ? "对照结果" : "部分结果 · 不作结论"),
        metrics([
          stat("严格通过", (g) => g.filter((r) => r.pass).length + " / " + g.length),
          stat("平均耗时", (g) => seconds(mean(g, (r) => r.elapsed))),
          stat("P50", (g) => percentile(g, 0.5)),
          stat("P95", (g) => (g.length >= 5 ? percentile(g, 0.95) : "样本不足")),
          ...Object.entries({ input: "输入", output: "输出", cacheRead: "缓存读取", totalTokens: "总 Token" }).map(
            ([key, label]) =>
              stat("平均" + label, (g) =>
                g.every((r) => r.usage.totalTokens > 0) ? num(mean(g, (r) => r.usage[key])) : "—",
              ),
          ),
          stat("每次成功成本", (g) => {
            const sum = g.reduce((n, r) => n + r.usage.cost.total, 0);
            const passed = g.filter((r) => r.pass).length;
            return !sum || !passed ? "—" : "$" + (sum / passed).toFixed(5);
          }),
        ]),
        hint("按去除首尾空白后的完整文本判分。无定价时不显示成本。导出包含题目与回答，不含系统正文。"),
        ...rows.map((r) =>
          fold(
            r.arm + " · 第 " + r.round + " 轮　" + (r.pass ? "通过" : "未通过") + "　" + seconds(r.elapsed),
            hint(r.provider + " / " + r.model + " · " + num(r.usage.totalTokens) + " Token"),
            h("pre", null, r.text),
          ),
        ),
        action(
          "导出结果 JSON",
          () => {
            const report = {
              task,
              expected,
              repeats,
              model,
              complete,
              systemBytes: { A: byteLen(texts.A), B: byteLen(texts.B) },
              rows,
            };
            const a = document.createElement("a");
            a.href = URL.createObjectURL(
              new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
            );
            a.download = "prompt-lab-" + Date.now() + ".json";
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          },
          false,
          running,
        ),
      );
    }
    const experiment =
      page === "experiment" &&
      h(
        React.Fragment,
        null,
        row(
          title("快速对照"),
          action(
            "清空副本",
            () =>
              update(() => {
                setTexts({ A: "", B: "" });
                setPair({});
              }),
            false,
            running,
          ),
        ),
        hint(
          "每次只发送下方系统正文与同一道题，不带对话历史或工具。可从「实测」导入，也可直接粘贴。不会改动项目配置。",
        ),
        ...["A", "B"].map((arm) =>
          h(
            "div",
            { key: arm },
            row(
              title(arm === "A" ? "A · 基线" : "B · 候选"),
              arm === "B"
                ? action("复制 A", () => update(() => setTexts({ ...texts, B: texts.A })), false, running)
                : hint(num(byteLen(texts.A)) + " B"),
            ),
            area(arm + " 组系统提示", texts[arm], (v) => update(() => setTexts({ ...texts, [arm]: v })), {
              disabled: running,
            }),
          ),
        ),
        row("系统正文大小", num(byteLen(texts.A)) + " B → " + num(byteLen(texts.B)) + " B"),
        texts.A === texts.B && texts.A.trim() && hint("两组正文一致，本轮为 A/A 校准。"),
        row(
          title("测试题"),
          action(
            "切换到自定义题",
            () =>
              update(() => {
                setTask("");
                setExpected("");
              }),
            false,
            running,
          ),
        ),
        choices(
          presetTasks.map(([label]) => [label, label]),
          presetTasks.find((t) => t[1] === task)?.[0],
          (key) =>
            update(() => {
              const t = presetTasks.find((t) => t[0] === key);
              setTask(t[1]);
              setExpected(t[2]);
            }),
          running,
        ),
        area("测试问题", task, (v) => update(() => setTask(v)), { disabled: running }),
        field("预期完整回答", expected, (v) => update(() => setExpected(v)), { disabled: running }),
        h(
          "select",
          {
            "aria-label": "评测模型",
            className: "lab-field",
            disabled: running,
            value: modelIndex,
            onChange: (e) => update(() => setModelIndex(Number(e.target.value))),
          },
          ...modelOptions.map((m, i) => h("option", { value: i, key: i }, m.providerId + " / " + m.modelId)),
        ),
        row(
          "每组重复",
          choices(
            [1, 2, 3, 5].map((i) => [i, i + " 次"]),
            repeats,
            (i) => update(() => setRepeats(i)),
            running,
          ),
        ),
        !model && hint("当前没有可用模型，请检查模型配置。"),
        running
          ? row(
              "已完成 " + rows.length + " / " + repeats * 2,
              action("本次结束后停止", () => {
                stop.current = true;
                setNotice("将不再发出后续请求");
              }),
            )
          : review
            ? box(
                title("确认调用 " + model.modelId + "？"),
                hint(
                  "最多 " +
                    repeats * 2 +
                    " 次请求，每次最多输出 1,536 Token。两份正文会发送给所选服务商，可能产生费用。请先去除敏感内容。",
                ),
                row(
                  action("返回编辑", () => setReview(false)),
                  action("确认运行", run, true),
                ),
              )
            : action(
                "开始 A/B 评测",
                () => setReview(true),
                true,
                !model || !task.trim() || !expected.trim() || (!texts.A.trim() && !texts.B.trim()),
              ),
        rows.length > 0 && report(),
      );
    return h(
      "div",
      { className: "lab-root" },
      h("style", null, css),
      divHeader(projectName || projectId),
      choices(
        [
          ["edit", "编辑"],
          ["plans", "方案"],
          ["observe", "实测"],
          ["experiment", "A/B"],
        ],
        page,
        navigate,
        running,
      ),
      h("div", { hidden: page !== "edit" }, h(Panel, { projectId, projectName, scope, editor })),
      page !== "edit" &&
        h(
          "section",
          { className: "lab-body" },
          labError && h("div", { role: "alert", className: "pc-err" }, labError),
          notice && hint(notice),
          planList,
          observation,
          experiment,
        ),
    );
  }
  function divHeader(label) {
    return h("div", { className: "lab-head" }, title("Prompt Lab"), hint(label || "当前项目"));
  }
  return {
    tabViews: {
      "prompt-control": (props) => h(Lab, { ...props, key: JSON.stringify([props.projectId, props.scope]) }),
    },
    dispose: () => {
      pinned = {};
      subscribers.clear();
    },
  };
}
