// 变更条 UI：消息页脚版本。
// 头部保持单行简洁样式：「已编辑 N 个文件 +X −Y ›/⌄」+ 右侧「查看变更」打开宿主未提交 diff；
// 展开后在下方展示逐文件增删明细。

const FILE_PREVIEW_LIMIT = 8;

function splitPath(value) {
  const path = String(value ?? "").replace(/\\/g, "/");
  const slash = path.lastIndexOf("/");
  return {
    name: slash >= 0 ? path.slice(slash + 1) : path,
    directory: slash >= 0 ? path.slice(0, slash + 1) : "",
  };
}

function absolutePath(worktree, path) {
  if (/^(?:[A-Za-z]:[\\/]|\/)/.test(path) || !worktree) return path;
  return `${String(worktree).replace(/[\\/]$/, "")}/${path}`;
}

function count(value) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0;
}

export default function createMod({ React, storage }) {
  const h = React.createElement;
  const { useState, useEffect } = React;
  const sans = "var(--font-sans, system-ui)";

  const styles = {
    wrap: { display: "flex", flexDirection: "column", width: "100%", maxWidth: "100%", boxSizing: "border-box", border: "1px solid var(--border)", borderRadius: "6px", background: "var(--surface-1)", color: "var(--text-primary)", overflow: "hidden" },
    bar: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", minHeight: "32px", padding: "4px 8px 4px 10px", background: "var(--surface-1)" },
    toggle: { display: "inline-flex", alignItems: "center", gap: "6px", minWidth: 0, flex: "1 1 auto", border: "none", background: "transparent", color: "inherit", padding: 0, cursor: "pointer", textAlign: "left" },
    title: { font: `500 calc(12px * var(--fs-scale, 1))/1.5 ${sans}`, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
    chevron: { display: "inline-flex", color: "var(--text-muted)", flexShrink: 0 },
    totals: { display: "inline-flex", gap: "4px", font: `500 calc(12px * var(--fs-scale, 1))/1.5 ${sans}`, fontVariantNumeric: "tabular-nums" },
    add: { color: "var(--status-ok)" },
    del: { color: "var(--status-bad)" },
    review: { display: "inline-flex", alignItems: "center", flexShrink: 0, height: "24px", padding: "0 9px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text-primary)", cursor: "pointer", font: `500 calc(11.5px * var(--fs-scale, 1))/1 ${sans}`, whiteSpace: "nowrap" },
    list: { display: "flex", flexDirection: "column", borderTop: "1px solid var(--border)", padding: "4px 0" },
    row: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", width: "100%", minHeight: "28px", padding: "0 10px", border: "none", background: "transparent", color: "inherit", cursor: "pointer", textAlign: "left", font: `400 calc(12px * var(--fs-scale, 1))/1.5 ${sans}` },
    fileLeft: { display: "flex", alignItems: "center", gap: "6px", minWidth: 0, overflow: "hidden" },
    fileIcon: { display: "inline-flex", alignItems: "center", justifyContent: "center", width: "14px", height: "14px", flexShrink: 0, color: "var(--text-muted)", font: `700 9.5px/1 ${sans}`, letterSpacing: "-0.03em" },
    path: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", direction: "ltr" },
    dir: { color: "var(--text-muted)" },
    name: { color: "var(--text-primary)" },
    rowStats: { display: "inline-flex", gap: "4px", flexShrink: 0, fontVariantNumeric: "tabular-nums" },
    more: { alignSelf: "flex-start", margin: "2px 10px 4px", padding: 0, border: "none", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", font: `400 calc(11.5px * var(--fs-scale, 1))/1.6 ${sans}` },
  };

  function chevronIcon(expanded) {
    return h("svg", { width: 12, height: 12, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true }, h("path", { d: expanded ? "m6 9 6 6 6-6" : "m9 6 6 6-6 6" }));
  }

  function fileIcon(name) {
    const ext = name.toLowerCase().slice(name.lastIndexOf(".") + 1);
    if (ext === "tsx" || ext === "jsx") {
      return h("span", { style: { ...styles.fileIcon, color: "var(--accent)" }, "aria-hidden": true },
        h("svg", { width: 12, height: 12, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" },
          h("circle", { cx: 12, cy: 12, r: 1.4, fill: "currentColor", stroke: "none" }),
          h("ellipse", { cx: 12, cy: 12, rx: 9.5, ry: 3.8 }),
          h("ellipse", { cx: 12, cy: 12, rx: 9.5, ry: 3.8, transform: "rotate(60 12 12)" }),
          h("ellipse", { cx: 12, cy: 12, rx: 9.5, ry: 3.8, transform: "rotate(120 12 12)" })));
    }
    if (ext === "ts" || ext === "mts" || ext === "cts") return h("span", { style: { ...styles.fileIcon, color: "var(--accent)" }, "aria-hidden": true }, "TS");
    if (ext === "js" || ext === "mjs" || ext === "cjs") return h("span", { style: { ...styles.fileIcon, color: "var(--status-warn)" }, "aria-hidden": true }, "JS");
    if (ext === "json") return h("span", { style: styles.fileIcon, "aria-hidden": true }, "{}");
    if (ext === "css" || ext === "scss" || ext === "less") return h("span", { style: { ...styles.fileIcon, color: "var(--accent)" }, "aria-hidden": true }, "#");
    if (ext === "md") return h("span", { style: styles.fileIcon, "aria-hidden": true }, "M↓");
    return h("span", { style: styles.fileIcon, "aria-hidden": true },
      h("svg", { width: 12, height: 12, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" },
        h("path", { d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" }),
        h("path", { d: "M14 2v6h6" })));
  }

  function stats(additions, deletions, style) {
    return h("span", { style }, h("span", { style: styles.add }, `+${additions}`), h("span", { style: styles.del }, `−${deletions}`));
  }

  function Footer({ turnId, status, host }) {
    const [record, setRecord] = useState(null);
    const [expanded, setExpanded] = useState(true);
    const [showAll, setShowAll] = useState(false);
    useEffect(() => {
      if (!turnId) return undefined;
      return storage.subscribe(`turn:${turnId}`, (entry) => setRecord(entry && entry.found ? entry.value : null), { emitInitial: true });
    }, [turnId]);
    if (status !== "completed" && status !== "failed") return null;
    const files = record && Array.isArray(record.fileDetails) ? record.fileDetails : [];
    if (files.length === 0) return null;

    const additions = count(record.additions);
    const deletions = count(record.deletions);
    const openDiff = () => host?.openResource?.("changes", { mode: "uncommitted" });
    const worktree = typeof record.worktree === "string" ? record.worktree : "";
    const visible = showAll ? files : files.slice(0, FILE_PREVIEW_LIMIT);
    const hidden = files.length - visible.length;

    return h("div", { "data-mod-changes-bar": turnId, style: styles.wrap },
      h("div", { style: styles.bar },
        h("button", { type: "button", style: styles.toggle, onClick: () => setExpanded((v) => !v), "aria-expanded": expanded, title: expanded ? "收起文件列表" : "展开文件列表" },
          h("span", { style: styles.title }, `已编辑 ${files.length} 个文件`),
          stats(additions, deletions, styles.totals),
          h("span", { style: styles.chevron }, chevronIcon(expanded))),
        h("button", { type: "button", style: styles.review, onClick: openDiff, title: "打开未提交变更 diff" }, "查看变更")),
      expanded && h("div", { style: styles.list },
        visible.map((file, index) => {
          const raw = String(file.path || file.name || "未命名文件");
          const parts = splitPath(raw);
          return h("button", { key: `${raw}:${index}`, type: "button", style: styles.row, title: `${absolutePath(worktree, raw)} · 点击跳转 diff`, onClick: () => host?.openResource?.("changes", { mode: "uncommitted", path: raw }) },
            h("span", { style: styles.fileLeft },
              fileIcon(parts.name),
              h("span", { style: styles.path }, parts.directory && h("span", { style: styles.dir }, parts.directory), h("span", { style: styles.name }, parts.name))),
            stats(count(file.additions), count(file.deletions), styles.rowStats));
        }),
        hidden > 0 && h("button", { type: "button", style: styles.more, onClick: () => setShowAll(true) }, `显示其余 ${hidden} 个文件`)));
  }
  return { messageFooterViews: { "changes-bar": Footer } };
}
