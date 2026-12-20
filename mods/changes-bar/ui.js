// 变更条（composer.status）
//
// 复刻 Cursor 输入框上方的变更条：一条细长圆角条，左侧「N file changed  +X  −Y  ›」
// （+绿 −红），右侧「Review」按钮。数据来自 `state.use("workspace.git", scope)`，
// 无仓库或没有未提交改动时返回 null（不占位）。点击左侧文本打开宿主「变更」面板看
// uncommitted diff；点击 Review 通过 `invokeCommand("review")` 让 Bridge 创建独立
// 评审线程并发送评审提示词（不弄脏主上下文）。
//
// 样式只使用宿主 token，明暗主题自动跟随；不改宿主 DOM/全局类，不拦截输入。

/** 数字千分位。 */
const numberFormat = new Intl.NumberFormat("zh-CN");

/** 加号用普通「+」，减号用数学减号「−」（与 git-capsule 一致）。 */
export function formatDelta(n) {
  const value = typeof n === "number" && Number.isFinite(n) ? n : 0;
  return value >= 0 ? `+${numberFormat.format(value)}` : `−${numberFormat.format(Math.abs(value))}`;
}

/**
 * 由 git 快照归纳出变更条的显示模型（纯函数，便于测试）。
 * 返回 null 表示没有可显示的变更（非 git、无数据、或 dirtyFiles <= 0），调用方
 * 应返回 null 以不占位。dirtyFiles 按 Git 口径统计（含未跟踪文件），增删行数不含
 * 二进制、超大文件与符号链接。
 */
export function barViewModel(data) {
  if (!data || data.vcs !== "git") return null;
  if (typeof data.dirtyFiles !== "number" || data.dirtyFiles <= 0) return null;
  const files = data.dirtyFiles;
  return {
    files,
    label: files === 1 ? "1 file changed" : `${numberFormat.format(files)} files changed`,
    additions: typeof data.additions === "number" ? data.additions : 0,
    deletions: typeof data.deletions === "number" ? data.deletions : 0,
  };
}

const CSS = `
.cb-strip {
  container-type: inline-size; width: 100%;
  display: flex; min-width: 0; padding: 3px 2px 4px;
  color: var(--text-primary);
  font: 500 calc(12px * var(--fs-scale, 1))/1.4 var(--font-sans, system-ui);
}
.cb-bar {
  box-sizing: border-box; display: flex; align-items: center; justify-content: space-between;
  width: 100%; min-width: 0; min-height: 26px; padding: 1px 3px 1px 8px; gap: 8px;
  border: 1px solid var(--border); border-radius: 9px; background: var(--surface-1);
}
.cb-bar :is(button) {
  box-sizing: border-box; display: inline-flex; align-items: center; margin: 0;
  border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer;
  white-space: nowrap;
}
.cb-bar :is(button):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.cb-bar :is(button):disabled { opacity: 0.55; cursor: default; }
.cb-left {
  flex: 0 1 auto; min-width: 0; gap: 7px; padding: 2px 6px 2px 2px; border-radius: 6px;
}
.cb-left:hover { background: var(--ghost-hover); }
.cb-label { color: var(--text-primary); }
.cb-plus { color: var(--status-ok); font-variant-numeric: tabular-nums; }
.cb-minus { color: var(--status-bad); font-variant-numeric: tabular-nums; }
.cb-chevron { color: var(--text-secondary); font-size: calc(11px * var(--fs-scale, 1)); }
.cb-review {
  flex: none; gap: 6px; padding: 3px 10px; border-radius: 7px;
  border: 1px solid var(--border) !important; background: var(--surface-2) !important;
  color: var(--text-primary);
}
.cb-review:hover { background: var(--ghost-hover) !important; }
.cb-review svg { flex: none; }
@container (max-width: 320px) {
  .cb-bar { padding-left: 6px; }
  .cb-review { padding: 3px 8px; }
}
`;

export default function createMod({ React, state, invokeCommand }) {
  const h = React.createElement;
  const { useState } = React;

  /** Review 图标：一页带对勾的评审单（16px，stroke 用 currentColor）。 */
  function ReviewIcon() {
    return h("svg", {
      width: 15, height: 15, viewBox: "0 0 16 16", fill: "none",
      stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round",
      strokeLinejoin: "round", "aria-hidden": "true",
    },
      h("path", { d: "M3.5 2.5h6l3 3v8a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1z" }),
      h("path", { d: "M9.5 2.5v3h3" }),
      h("path", { d: "M5 9.2l1.3 1.3 2.4-2.6" }),
      h("path", { d: "M5 12h5.5" }),
    );
  }

  /** 变更条主体。scope 为宿主传入的当前作用域，host 为导航动作。 */
  function ChangesBar({ scope, host }) {
    const dataHook = state.use("workspace.git", scope, { trackBusy: true });
    const view = barViewModel(dataHook.data);
    const [busy, setBusy] = useState(false);
    if (!view) return null;

    // Review 用 $.session.fork 从**线程**分叉；编排器/项目作用域没有线程可分叉。
    const canReview = scope && scope.kind === "thread" && typeof invokeCommand === "function";

    const openChanges = () => host?.openResource?.("changes", { mode: "uncommitted" });
    const runReview = async () => {
      if (busy || !canReview) return;
      setBusy(true);
      try {
        await invokeCommand("review", "", { issueId: scope.id });
      } finally {
        setBusy(false);
      }
    };

    const leftLabel = `查看未提交变更：${view.label}，新增 ${numberFormat.format(view.additions)} 行，删除 ${numberFormat.format(view.deletions)} 行`;
    const reviewLabel = canReview ? "创建独立评审线程并评审未提交变更" : "评审仅在线程作用域可用";

    return h("div", { className: "cb-strip", "data-changes-bar": true },
      h("style", null, CSS),
      h("div", { className: "cb-bar" },
        h("button", {
          type: "button", className: "cb-left", onClick: openChanges,
          disabled: !host?.openResource, "aria-label": leftLabel, title: leftLabel,
        },
          h("span", { className: "cb-label" }, view.label),
          h("span", { className: "cb-plus" }, formatDelta(view.additions)),
          h("span", { className: "cb-minus" }, formatDelta(-view.deletions)),
          h("span", { className: "cb-chevron", "aria-hidden": "true" }, "›"),
        ),
        h("button", {
          type: "button", className: "cb-review", onClick: runReview,
          disabled: busy || !canReview,
          "aria-label": reviewLabel, title: reviewLabel,
        },
          h(ReviewIcon, null),
          h("span", null, busy ? "…" : "Review"),
        ),
      ),
    );
  }

  return {
    statusViews: {
      "changes-bar"(props) {
        const scope = props && props.scope;
        if (!props || !props.visible || !scope || !["project", "thread"].includes(scope.kind)) return null;
        return h(ChangesBar, {
          key: `${props.projectId}:${scope.kind}:${scope.id}`,
          scope,
          host: props.host,
        });
      },
    },
  };
}
