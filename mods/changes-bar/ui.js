// 变更条 UI：消息页脚版本。
// Review 与摘要入口都打开宿主的未提交 diff。摘要默认收起，点击箭头可展开详情。

function pluralFiles(count) {
  return `已编辑 ${count} 个文件`;
}

export default function createMod({ React, storage }) {
  const h = React.createElement;
  const { useState, useEffect } = React;

  const styles = {
    wrap: { display: "inline-flex", flexDirection: "column", gap: "0", maxWidth: "100%", border: "1px solid var(--border)", borderRadius: "10px", background: "var(--surface-1)", color: "var(--text-primary)", overflow: "hidden" },
    bar: { display: "flex", alignItems: "center", gap: "8px", minHeight: "38px", padding: "5px 10px 5px 12px" },
    summary: { display: "inline-flex", alignItems: "center", gap: "7px", border: "none", background: "transparent", color: "var(--text-primary)", padding: "0", cursor: "pointer", font: "500 calc(14px * var(--fs-scale, 1))/1.3 var(--font-sans, system-ui)", whiteSpace: "nowrap" },
    add: { color: "var(--success)", fontWeight: 600 },
    del: { color: "var(--bad)", fontWeight: 600 },
    chevron: { color: "var(--text-secondary)", fontSize: "16px", lineHeight: 1, marginLeft: "2px" },
    review: { display: "inline-flex", alignItems: "center", gap: "6px", height: "30px", padding: "0 12px", borderRadius: "8px", border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text-primary)", cursor: "pointer", font: "500 calc(13px * var(--fs-scale, 1))/1 var(--font-sans, system-ui)", whiteSpace: "nowrap" },
    details: { width: "100%", boxSizing: "border-box", borderTop: "1px solid var(--border)", padding: "8px 12px 10px", display: "flex", flexDirection: "column", gap: "6px", font: "400 calc(12px * var(--fs-scale, 1))/1.35 var(--font-sans, system-ui)" },
    file: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px", minHeight: "30px", color: "var(--text-secondary)" },
    fileName: { display: "flex", alignItems: "center", gap: "10px", minWidth: 0 },
    fileIcon: { color: "var(--accent)", fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: "15px", flexShrink: 0 },
    filePath: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    stats: { color: "var(--text-secondary)" },
  };

  function Footer({ turnId, status, host }) {
    const [record, setRecord] = useState(null);
    const [expanded, setExpanded] = useState(true);
    useEffect(() => {
      if (!turnId) return undefined;
      return storage.subscribe(`turn:${turnId}`, (entry) => setRecord(entry && entry.found ? entry.value : null), { emitInitial: true });
    }, [turnId]);
    if (status !== "completed" && status !== "failed") return null;
    const view = record && typeof record.files === "number" && record.files > 0 ? record : null;
    if (!view) return null;
    const additions = typeof view.additions === "number" ? Math.max(0, view.additions) : 0;
    const deletions = typeof view.deletions === "number" ? Math.max(0, view.deletions) : 0;
    const openDiff = () => host?.openResource?.("changes", { mode: "uncommitted" });
    const files = Array.isArray(view.fileDetails) ? view.fileDetails : [];
    return h("div", { "data-mod-changes-bar": turnId, style: styles.wrap },
      h("div", { style: styles.bar },
        h("button", { type: "button", style: styles.summary, onClick: openDiff, title: "打开未提交变更 diff" },
          h("span", null, pluralFiles(view.files)), h("span", { style: styles.add }, `+${additions}`), h("span", { style: styles.del }, `−${deletions}`)),
        h("button", { type: "button", style: { ...styles.summary, padding: "0 2px" }, onClick: () => setExpanded((v) => !v), "aria-expanded": expanded, title: expanded ? "收起变更详情" : "展开变更详情" }, h("span", { style: styles.chevron, "aria-hidden": true }, expanded ? "⌄" : "›")),
        h("button", { type: "button", style: styles.review, onClick: openDiff, title: "打开未提交变更 diff" }, "查看变更")),
      expanded && h("div", { style: styles.details }, files.length > 0 ? files.map((file, index) => h("div", { key: index, style: styles.file }, h("span", { style: styles.fileName }, h("span", { style: styles.fileIcon, "aria-hidden": true }, "{}"), h("span", { style: styles.filePath }, file.path || file.name || "未命名文件")), h("span", null, h("span", { style: styles.add }, `+${file.additions ?? 0}`), " ", h("span", { style: styles.del }, `−${file.deletions ?? 0}`)))) : h("div", { style: styles.stats }, `${view.files} 个文件，+${additions} −${deletions}。点击“查看变更”打开完整 diff。`)));
  }
  return { messageFooterViews: { "changes-bar": Footer } };
}
