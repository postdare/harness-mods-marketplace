// 变更条 UI：消息页脚版本。
// 头部：差异图标 +「已编辑 N 个文件」+ 增删统计，右侧「查看变更」打开宿主未提交 diff。
// 明细：每行「暗色目录/亮色文件名」+ 右对齐增删；默认展开，点击头部标题可收起。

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
    wrap: { display: "flex", flexDirection: "column", width: "100%", maxWidth: "100%", boxSizing: "border-box", border: "1px solid var(--border)", borderRadius: "12px", background: "var(--surface-1)", color: "var(--text-primary)", overflow: "hidden" },
    header: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", padding: "10px 12px", background: "var(--surface-2)" },
    toggle: { display: "flex", alignItems: "center", gap: "12px", minWidth: 0, flex: "1 1 auto", border: "none", background: "transparent", color: "inherit", padding: 0, cursor: "pointer", textAlign: "left" },
    iconBox: { display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0, width: "36px", height: "36px", borderRadius: "9px", background: "var(--surface-0)", border: "1px solid var(--border)", color: "var(--text-primary)" },
    titleCol: { display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 },
    titleRow: { display: "inline-flex", alignItems: "center", gap: "4px", minWidth: 0 },
    title: { font: `500 calc(14px * var(--fs-scale, 1))/1.35 ${sans}`, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
    chevron: { display: "inline-flex", color: "var(--text-muted)", flexShrink: 0 },
    totals: { display: "inline-flex", gap: "6px", font: `500 calc(13px * var(--fs-scale, 1))/1.3 ${sans}`, fontVariantNumeric: "tabular-nums" },
    add: { color: "var(--success)" },
    del: { color: "var(--bad)" },
    review: { display: "inline-flex", alignItems: "center", flexShrink: 0, height: "30px", padding: "0 12px", borderRadius: "8px", border: "1px solid var(--border)", background: "var(--surface-1)", color: "var(--text-primary)", cursor: "pointer", font: `500 calc(13px * var(--fs-scale, 1))/1 ${sans}`, whiteSpace: "nowrap" },
    list: { display: "flex", flexDirection: "column", borderTop: "1px solid var(--border)", padding: "4px 0" },
    row: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px", minHeight: "32px", padding: "0 14px", font: `400 calc(13px * var(--fs-scale, 1))/1.35 ${sans}` },
    path: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", direction: "ltr" },
    dir: { color: "var(--text-muted)" },
    name: { color: "var(--text-primary)" },
    rowStats: { display: "inline-flex", gap: "6px", flexShrink: 0, fontVariantNumeric: "tabular-nums" },
    more: { alignSelf: "flex-start", margin: "2px 14px 4px", padding: 0, border: "none", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", font: `400 calc(12px * var(--fs-scale, 1))/1.6 ${sans}` },
    empty: { padding: "8px 14px", color: "var(--text-secondary)", font: `400 calc(12px * var(--fs-scale, 1))/1.5 ${sans}` },
  };

  function diffIcon() {
    return h("svg", { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true },
      h("rect", { x: 4, y: 3, width: 16, height: 18, rx: 3 }), h("path", { d: "M12 7.5v5M9.5 10h5M9.5 16h5" }));
  }

  function chevronIcon(expanded) {
    return h("svg", { width: 14, height: 14, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true }, h("path", { d: expanded ? "m6 9 6 6 6-6" : "m9 6 6 6-6 6" }));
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
    const view = record && typeof record.files === "number" && record.files > 0 ? record : null;
    if (!view) return null;
    const additions = count(view.additions);
    const deletions = count(view.deletions);
    const openDiff = () => host?.openResource?.("changes", { mode: "uncommitted" });
    const files = Array.isArray(view.fileDetails) ? view.fileDetails : [];
    const worktree = typeof view.worktree === "string" ? view.worktree : "";
    const fileCount = files.length > 0 ? files.length : view.files;
    const visible = showAll ? files : files.slice(0, FILE_PREVIEW_LIMIT);
    const hidden = files.length - visible.length;

    return h("div", { "data-mod-changes-bar": turnId, style: styles.wrap },
      h("div", { style: styles.header },
        h("button", { type: "button", style: styles.toggle, onClick: () => setExpanded((v) => !v), "aria-expanded": expanded, title: expanded ? "收起文件列表" : "展开文件列表" },
          h("span", { style: styles.iconBox }, diffIcon()),
          h("span", { style: styles.titleCol },
            h("span", { style: styles.titleRow }, h("span", { style: styles.title }, `已编辑 ${fileCount} 个文件`), h("span", { style: styles.chevron }, chevronIcon(expanded))),
            stats(additions, deletions, styles.totals))),
        h("button", { type: "button", style: styles.review, onClick: openDiff, title: "打开未提交变更 diff" }, "查看变更")),
      expanded && (files.length > 0
        ? h("div", { style: styles.list },
          visible.map((file, index) => {
            const raw = file.path || file.name || "未命名文件";
            const parts = splitPath(raw);
            return h("div", { key: `${raw}:${index}`, style: styles.row, title: absolutePath(worktree, String(raw)) },
              h("span", { style: styles.path }, parts.directory && h("span", { style: styles.dir }, parts.directory), h("span", { style: styles.name }, parts.name)),
              stats(count(file.additions), count(file.deletions), styles.rowStats));
          }),
          hidden > 0 && h("button", { type: "button", style: styles.more, onClick: () => setShowAll(true) }, `显示其余 ${hidden} 个文件`))
        : h("div", { style: styles.empty }, `${view.files} 个文件，+${additions} −${deletions}。点击「查看变更」打开完整 diff。`)));
  }
  return { messageFooterViews: { "changes-bar": Footer } };
}
