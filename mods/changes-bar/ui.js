// 变更条 UI（v1.1）：消息页脚版本。
//
// 每条助手消息（turnId 存在且已 settled）末尾渲染一个行内变更条：
//   左侧「N files changed +X −Y ›」——点击打开宿主变更面板（未提交 diff）。
//   右侧「Review」——仅线程作用域可用，点击走 Bridge `review` 命令分叉独立评审线程。
// 数据来自 Bridge 按 turnId 写入的 $.storage（键 `turn:<turnId>`），
// 用 storage.subscribe 订阅：回合未产生净变更时 Bridge 不写，本组件不渲染。
//
// 作用域：`conversationId` 实为宿主作用域键（`thread:<issueId>` 或
// `orchestrator:<project>`），因此可从中解析出 issueId 决定 Review 是否可用。

function threadIssueIdFromScopeKey(scopeKey) {
  if (typeof scopeKey !== "string" || !scopeKey.startsWith("thread:")) return null;
  try {
    const decoded = decodeURIComponent(scopeKey.slice("thread:".length));
    return decoded || null;
  } catch {
    return null;
  }
}

function pluralFiles(count) {
  return `${count} ${count === 1 ? "file" : "files"} changed`;
}

export default function createMod({ React, storage, invokeCommand }) {
  const h = React.createElement;
  const { useState, useEffect } = React;

  const styles = {
    bar: {
      display: "inline-flex",
      alignItems: "center",
      gap: "2px",
      height: "26px",
      padding: "2px 4px 2px 8px",
      border: "1px solid var(--border)",
      borderRadius: "8px",
      background: "var(--surface-1)",
      color: "var(--text-primary)",
      maxWidth: "100%",
    },
    side: {
      display: "inline-flex",
      alignItems: "center",
      gap: "6px",
      border: "none",
      background: "transparent",
      color: "var(--text-primary)",
      padding: "0",
      cursor: "pointer",
      font: "500 calc(12px * var(--fs-scale, 1))/1.4 var(--font-sans, system-ui)",
      whiteSpace: "nowrap",
    },
    add: { color: "var(--success)", font: "600 calc(12px * var(--fs-scale, 1))/1.4 var(--font-sans, system-ui)" },
    del: { color: "var(--bad)", font: "600 calc(12px * var(--fs-scale, 1))/1.4 var(--font-sans, system-ui)" },
    chevron: { color: "var(--text-faint)", fontSize: "calc(13px * var(--fs-scale, 1))", lineHeight: 1 },
    divider: { width: "1px", height: "14px", background: "var(--border)", margin: "0 4px" },
    review: {
      display: "inline-flex",
      alignItems: "center",
      height: "20px",
      padding: "0 6px",
      borderRadius: "5px",
      border: "1px solid var(--border)",
      background: "var(--surface-2)",
      color: "var(--text-primary)",
      cursor: "pointer",
      font: "500 calc(11px * var(--fs-scale, 1))/1 var(--font-sans, system-ui)",
    },
  };

  function Footer({ conversationId, turnId, status, host }) {
    const [record, setRecord] = useState(null);
    useEffect(() => {
      if (!turnId) return undefined;
      const off = storage.subscribe(`turn:${turnId}`, (entry) => {
        setRecord(entry && entry.found ? entry.value : null);
      }, { emitInitial: true });
      return off;
    }, [turnId]);

    // 只在回合 settled 后展示；running/queued/waiting/cancelled 不显示。
    if (status !== "completed" && status !== "failed") return null;
    const view = record && typeof record.files === "number" && record.files > 0 ? record : null;
    if (!view) return null;

    const issueId = threadIssueIdFromScopeKey(conversationId);
    const additions = typeof view.additions === "number" ? Math.max(0, view.additions) : 0;
    const deletions = typeof view.deletions === "number" ? Math.max(0, view.deletions) : 0;

    return h("div", { "data-mod-changes-bar": turnId, style: styles.bar },
      h("button", {
        type: "button",
        style: styles.side,
        onClick: () => host?.openResource?.("changes", { mode: "uncommitted" }),
        title: "查看未提交变更",
      },
        h("span", null, pluralFiles(view.files)),
        h("span", { style: styles.add }, `+${additions}`),
        h("span", { style: styles.del }, `−${deletions}`),
        h("span", { style: styles.chevron, "aria-hidden": true }, "›"),
      ),
      issueId && h("span", { style: styles.divider }),
      issueId && h("button", {
        type: "button",
        style: styles.review,
        onClick: () => {
          invokeCommand("review", "", { issueId }).catch(() => {});
        },
        title: "为当前变更创建独立评审线程",
      }, "Review"),
    );
  }

  return { messageFooterViews: { "changes-bar": Footer } };
}
