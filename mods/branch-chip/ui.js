// 分支与合并请求：渲染在"输入框上方"的区域里（composer.above 槽位），靠右对齐。
//
// 一行三段，主次只靠"有没有底色"区分：
//   - 胶囊（有底色，状态）：平台徽标 · 仓库 · 分支 · 增删行数。点开资源面板的「分支累计变更」。
//   - 外链（无底色，动作）：在新标签页打开该分支（平台没有已知分支页时打开仓库首页）。
//   - 提 MR/PR（无底色，动作）：在新标签页打开托管平台的新建页。
//
// 只读：不做任何 Git 写操作，不切分支；合并请求由平台页面创建。
//
// 平台用**字母徽标**而不是官方 logo：GitHub / 云效的图形商标有使用限制，16px 下
// 也认不出来；`GH` / `云` 两个字符在 16px 里还读得清。徽标放在胶囊里（这个分支
// 归属哪个平台），外链只留箭头——平台全名紧挨徽标会读成重复。未知平台不出徽标。
export default function createMod({ apiVersion, React, events }) {
  if (apiVersion !== 2) throw new Error("branch-chip requires Mod API v2");
  const h = React.createElement;
  const POLL_MS = 15000;
  const FORGES = {
    github: { label: "GitHub", mark: "GH", merge: "提 PR" },
    codeup: { label: "云效", mark: "云", merge: "提 MR" },
  };

  /** Only http(s) pages are ever opened: the URL comes from the repository's own remote. */
  function webTarget(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed : null;
    } catch { return null; }
  }

  /** A ref name as a URL path: every segment encoded, the slashes between them kept. */
  const refPath = (ref) => ref.split("/").map(encodeURIComponent).join("/");

  /** `owner/repo` as the forge shows it: the last two segments of the repository's web home. */
  function repoLabel(url) {
    const home = webTarget(url);
    if (!home) return null;
    const segments = home.pathname.split("/").filter(Boolean);
    return segments.length >= 2 ? segments.slice(-2).join("/") : segments[0] ?? null;
  }

  /**
   * The forge page that starts a merge request, or null when this build knows no
   * such page. `branch` is the head to propose (null on a detached HEAD) and
   * `base` the project's base branch when it names a real branch.
   *
   * Codeup's page takes no branch: it opens the new-merge-request form and the
   * branches are picked there. GitHub's compare URL needs both refs, so without
   * a base — or when the head is the base, where the comparison would be empty —
   * the form that picks the base on the page is used instead.
   */
  function mergeRequestPage(remote, branch, base) {
    const home = webTarget(remote?.webUrl);
    if (!home || !remote.provider) return null;
    const root = home.href.replace(/\/+$/, "");
    if (remote.provider === "codeup") return `${root}/changes/new`;
    if (remote.provider !== "github" || !branch) return null;
    if (!base || base === branch) return `${root}/pull/new/${refPath(branch)}`;
    return `${root}/compare/${refPath(base)}...${refPath(branch)}?expand=1`;
  }

  const branchIcon = () => h("svg", {
    width: 12, height: 12, viewBox: "0 0 16 16", fill: "none",
    "aria-hidden": "true", style: { flexShrink: 0, opacity: 0.7 },
  },
    h("circle", { cx: 4, cy: 3, r: 1.5, stroke: "currentColor", strokeWidth: 1.4 }),
    h("circle", { cx: 4, cy: 13, r: 1.5, stroke: "currentColor", strokeWidth: 1.4 }),
    h("circle", { cx: 12, cy: 3, r: 1.5, stroke: "currentColor", strokeWidth: 1.4 }),
    h("path", { d: "M4 4.5v7", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round" }),
    h("path", { d: "M5.5 3h3a2 2 0 0 1 2 2v1.5", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round" }),
  );

  const externalIcon = () => h("svg", {
    width: 10, height: 10, viewBox: "0 0 16 16", fill: "none",
    "aria-hidden": "true", style: { flexShrink: 0, opacity: 0.7 },
  },
    h("path", { d: "M6 3.5h6.5V10M12.5 3.5L4 12", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" }),
  );

  const base = {
    display: "inline-flex", alignItems: "center", gap: 6, height: 24, maxWidth: "100%",
    borderRadius: 9999, color: "var(--text-muted)", fontSize: "calc(11px * var(--fs-scale))",
    fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums",
    overflow: "hidden", whiteSpace: "nowrap",
  };
  /** 状态：有底色，悬停加深。 */
  const chipStyle = (hover) => ({
    ...base, padding: "0 8px", cursor: "pointer", border: "none",
    background: hover ? "var(--ghost-selected)" : "var(--ghost-hover)",
  });
  /** 动作：无底色，悬停才出底色。 */
  const linkStyle = (hover) => ({
    ...base, padding: "0 6px", flexShrink: 0, textDecoration: "none",
    background: hover ? "var(--ghost-hover)" : "transparent",
  });
  const markStyle = {
    display: "inline-flex", alignItems: "center", justifyContent: "center",
    width: 16, height: 16, borderRadius: 5, flexShrink: 0,
    background: "var(--ghost-selected)", color: "var(--text-muted)",
    fontFamily: "var(--font-sans)", fontSize: "calc(9px * var(--fs-scale))",
    fontWeight: 600, lineHeight: 1,
  };
  /** A label that gives way before the row does. */
  const ellipsis = { overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 };

  return {
    "composer.above": function BranchBar({ scope, projectId, host }) {
      const [summary, setSummary] = React.useState(null);
      // The project's base branch, read once per project: only GitHub's compare
      // URL needs it. `{ projectId, name }`, name null when it is not a branch.
      const [baseBranch, setBaseBranch] = React.useState(null);
      const [narrow, setNarrow] = React.useState(
        typeof window !== "undefined" && window.matchMedia?.("(max-width: 480px)").matches === true);
      const [hovered, setHovered] = React.useState(null);
      const lastJson = React.useRef("");
      const provider = summary?.remote?.provider ?? null;

      React.useEffect(() => {
        const mq = window.matchMedia?.("(max-width: 480px)");
        if (!mq) return;
        const onChange = () => setNarrow(mq.matches);
        mq.addEventListener?.("change", onChange);
        return () => mq.removeEventListener?.("change", onChange);
      }, []);

      React.useEffect(() => {
        if (provider !== "github" || !projectId) return;
        let alive = true;
        void fetch(`/projects/${encodeURIComponent(projectId)}/git-context`, { cache: "no-store" })
          .then((response) => (response.ok ? response.json() : null))
          .then((data) => {
            if (!alive) return;
            const name = data && typeof data.defaultBase === "string" && data.defaultBase !== "HEAD" ? data.defaultBase : null;
            setBaseBranch({ projectId, name });
          })
          .catch(() => { /* the form that picks the base on the page stays available */ });
        return () => { alive = false; };
      }, [provider, projectId]);

      React.useEffect(() => {
        if (!scope?.id) return;
        let alive = true;
        const load = async () => {
          try {
            const query = scope.kind === "project" && projectId ? `?project=${encodeURIComponent(projectId)}` : "";
            const r = await fetch(`/workspaces/${scope.kind}/${encodeURIComponent(scope.id)}/git-summary${query}`, { cache: "no-store" });
            if (!alive || !r.ok) return;
            const next = await r.json();
            const json = JSON.stringify(next);
            // A poll that finds the same summary must not repaint the strip.
            if (!alive || json === lastJson.current) return;
            lastJson.current = json;
            setSummary(next);
          } catch { /* bridge reconnecting */ }
        };
        void load();
        const timer = window.setInterval(load, POLL_MS);
        window.addEventListener("focus", load);
        // A settled turn is when the branch may have moved: refresh then instead of waiting out the poll.
        const off = events?.subscribe?.("turn.settled", () => { void load(); });
        return () => { alive = false; window.clearInterval(timer); window.removeEventListener("focus", load); off?.(); };
      }, [scope?.kind, scope?.id, projectId]);

      if (!summary || summary.vcs !== "git") return null;
      const detached = summary.branch == null;
      const label = detached ? (summary.head ? summary.head.slice(0, 7) : "(detached)") : summary.branch;
      const shown = narrow && label.length > 18 ? `${label.slice(0, 17)}…` : label;
      const dirty = summary.dirtyFiles ?? 0;
      const remote = summary.remote ?? null;
      const branchPage = webTarget(remote?.branchUrl);
      const repoPage = webTarget(remote?.webUrl);
      const target = branchPage ?? repoPage;
      const known = remote ? FORGES[remote.provider] : undefined;
      const forge = remote ? (known?.label ?? repoPage?.host ?? "仓库") : null;
      const mark = known?.mark ?? null;
      const repo = remote
        ? repoLabel(remote.webUrl)
        : summary.worktree?.split("/").filter(Boolean).pop() ?? null;
      const base = baseBranch?.projectId === projectId ? baseBranch.name : null;
      const mergePage = mergeRequestPage(remote, summary.branch, base);
      // Commits on HEAD that no remote-tracking ref has. Null when the read
      // could not answer (no commit yet, or Git failed): unknown, not "pushed".
      const unpushed = Number.isInteger(summary.unpushed) ? summary.unpushed : null;
      const lines = [
        detached ? `游离 HEAD：${label}` : `分支：${label}`,
        summary.worktree ?? "",
        `HEAD: ${summary.head ?? ""}`,
        ...(remote ? [`${remote.name}: ${remote.url}`] : []),
        summary.upstream ? `上游：${summary.upstream}（领先 ${summary.ahead ?? 0}，落后 ${summary.behind ?? 0}）` : "上游：未设置",
        unpushed === null ? "未推送：未知" : `未推送：${unpushed} 个提交`,
      ];

      return h("div", {
        style: { display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 6, padding: "0 4px 4px", minWidth: 0 },
      },
        h("button", {
          type: "button",
          // 点分支 = 打开资源面板的「分支累计变更」对比
          onClick: () => host?.openResource?.("changes", { mode: "branch" }),
          title: `${lines.filter(Boolean).join("\n")}\n\n点击查看该分支的累计变更`,
          onMouseEnter: () => setHovered("chip"),
          onMouseLeave: () => setHovered(null),
          style: chipStyle(hovered === "chip"),
        },
          mark && h("span", { style: markStyle, "aria-hidden": "true" }, mark),
          branchIcon(),
          repo && !narrow && h("span", { style: ellipsis }, repo),
          repo && !narrow && h("span", { style: { opacity: 0.5 }, "aria-hidden": "true" }, "·"),
          h("span", { style: ellipsis }, shown),
          !narrow && dirty > 0 && h("span", { style: { display: "inline-flex", gap: 4, flexShrink: 0 } },
            h("span", { style: { color: "var(--status-ok, #3a9d5d)" } }, `+${summary.additions ?? 0}`),
            h("span", { style: { color: "var(--status-bad, #d04040)" } }, `−${summary.deletions ?? 0}`),
          ),
        ),
        target && h("a", {
          href: target.href,
          target: "_blank",
          rel: "noopener noreferrer",
          title: `${branchPage ? `在 ${forge} 打开该分支` : `打开 ${forge} 仓库`}\n${target.href}`,
          "aria-label": branchPage ? `在 ${forge} 打开分支 ${label}` : `打开 ${forge} 仓库`,
          onMouseEnter: () => setHovered("link"),
          onMouseLeave: () => setHovered(null),
          style: linkStyle(hovered === "link"),
        }, externalIcon()),
        mergePage && h("a", {
          href: mergePage,
          target: "_blank",
          rel: "noopener noreferrer",
          title: [
            `在 ${forge} 新建${remote.provider === "github" ? "拉取请求" : "合并请求"}`,
            mergePage,
            unpushed > 0 ? `${unpushed} 个提交未推送，页面会缺最新提交` : "",
          ].filter(Boolean).join("\n"),
          "aria-label": `在 ${forge} 新建${remote.provider === "github" ? "拉取请求" : "合并请求"}`,
          onMouseEnter: () => setHovered("merge"),
          onMouseLeave: () => setHovered(null),
          style: linkStyle(hovered === "merge"),
        }, h("span", null, known.merge)),
      );
    },
  };
}
