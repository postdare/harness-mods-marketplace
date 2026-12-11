// GitHub and Gitee marks from Simple Icons (CC0), as bundled by react-icons/si.
const GITHUB_PATH = "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12";

const GITEE_PATH = "M11.984 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.016 0zm6.09 5.333c.328 0 .593.266.592.593v1.482a.594.594 0 0 1-.593.592H9.777c-.982 0-1.778.796-1.778 1.778v5.63c0 .327.266.592.593.592h5.63c.982 0 1.778-.796 1.778-1.778v-.296a.593.593 0 0 0-.592-.593h-4.15a.592.592 0 0 1-.592-.592v-1.482a.593.593 0 0 1 .593-.592h6.815c.327 0 .593.265.593.592v3.408a4 4 0 0 1-4 4H5.926a.593.593 0 0 1-.593-.593V9.778a4.444 4.444 0 0 1 4.445-4.444h8.296Z";

const CODEUP_ICON = "data:image/svg+xml," + encodeURIComponent('<svg width="240" height="240" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient x1="0%" y1="50%" x2="100.126%" y2="50%" id="a"><stop stop-color="#006ad4" stop-opacity=".5" offset="0%"/><stop stop-color="#006ad4" stop-opacity=".2" offset="100%"/></linearGradient><linearGradient x1="0%" y1="50%" x2="100%" y2="50%" id="b"><stop stop-color="#006ad4" offset="0%"/><stop stop-color="#006ad4" stop-opacity=".5" offset="100%"/></linearGradient></defs><g transform="translate(36 24)" fill="none"><path d="M94.84 148.36c-22.8 0-42.022-14.923-49.398-35.952-2.235-6.33-4.47-13.566-5.141-25.55-.224-5.427.223-10.628.223-10.628 6.93-19.898 27.717-31.656 51.633-32.56 20.34-1.13 38.445 9.723 47.833 26.23l36.657-22.16h.224C160.107 18.572 128.367-.874 92.38.03 42.76 1.16 2.079 42.087.068 92.284-1.944 147.004 41.195 192 95.063 192c29.951 0 56.774-14.019 74.208-35.952 1.565-2.035 1.341-4.974-.67-6.557l-27.046-21.255c-2.012-1.583-4.694-1.13-6.259.679-9.835 11.757-24.14 19.445-40.457 19.445Z" fill="url(#a)"/><path d="m168.6 149.49-27.045-21.254c-2.012-1.583-4.694-1.13-6.259.679-9.835 11.757-24.14 19.445-40.457 19.445-22.798 0-42.021-14.923-49.397-35.952-2.235-6.33-4.47-13.566-5.141-25.55-.224-5.427.223-10.628.223-10.628v-.452c3.8-40.7 37.775-72.13 78.679-72.582A95.87 95.87 0 0 0 92.381.03C42.76 1.16 2.079 42.087.068 92.284-1.944 147.004 41.195 192 95.063 192c29.951 0 56.774-14.019 74.208-35.952 1.565-2.035 1.341-4.974-.67-6.557Z" fill="url(#b)"/><ellipse fill="#006ad4" cx="158.542" cy="59.046" rx="21.458" ry="21.707"/></g></svg>');

const CSS = `
.git-capsule-strip {
  container-type: inline-size;
  display: flex; justify-content: flex-end; min-width: 0; padding: 3px 2px 4px;
  color: var(--text-primary); font: 500 calc(12px * var(--fs-scale, 1))/1.4 var(--font-sans, system-ui);
}
.git-capsule {
  box-sizing: border-box; display: flex; align-items: center; gap: 8px;
  height: 26px; min-width: 0; max-width: 100%; padding: 2px 8px;
  border: 1px solid var(--border); border-radius: 999px; background: var(--surface-1);
  box-shadow: var(--shadow-float);
}
.git-capsule-strip :is(svg, img) { flex: none; }
.git-capsule-strip :is(button, a) {
  box-sizing: border-box; display: inline-flex; align-items: center; gap: 8px; margin: 0;
  border: 0; background: transparent; color: inherit; font: inherit; text-decoration: none; cursor: pointer;
}
.git-capsule-strip :is(button, a):focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.git-capsule-strip :is(button, a):hover { color: var(--text-primary); }
.git-capsule-repository { min-width: 0; padding: 0 2px; border-radius: 4px; }
.git-capsule-repo { display: block; min-width: 0; max-width: 206px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.git-capsule-divider { flex: none; width: 1px; height: 14px; background: var(--border); }
.git-capsule .git-capsule-branch-item {
  display: inline-flex; align-items: center; gap: 8px; flex: 0 1 auto; min-width: 0; height: 20px; padding: 0 2px; border-radius: 4px;
}
.git-capsule-branch { display: block; min-width: 0; max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.git-capsule .git-capsule-diff { flex: none; gap: 6px; padding: 0 2px; border-radius: 4px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.git-capsule-plus { color: var(--status-ok); } .git-capsule-minus { color: var(--status-bad); }
.git-capsule-error { display: inline-flex; align-items: center; gap: 8px; max-width: 100%; color: var(--text-secondary); }
.git-capsule-error span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.git-capsule-error button { flex: none; padding: 2px 6px; border-radius: 4px; }
.git-capsule-error button:hover { background: var(--ghost-hover); }
@container (max-width: 480px) {
  .git-capsule-owner { display: none; }
  .git-capsule-repo { max-width: 110px; }
  .git-capsule-branch { max-width: 110px; }
  .git-capsule { gap: 6px; padding-inline: 8px; }
}
@container (max-width: 340px) {
  .git-capsule-repository { flex-shrink: 0; }
  .git-capsule-branch { max-width: 100px; }
  .git-capsule-repo { max-width: 94px; }
}
@container (max-width: 250px) {
  .git-capsule-repo, .git-capsule-divider { display: none; }
  .git-capsule-branch { max-width: 120px; }
}
`;

function repositoryDetail(data) {
  if (!data) return "正在读取当前工作目录";
  const divergence = data.upstream ? `相对 ${data.upstream}：领先 ${data.ahead ?? 0}，落后 ${data.behind ?? 0}` : "未设置上游分支";
  if (data.dirtyFiles > 0) return `${data.dirtyFiles} 个文件有未提交改动。${divergence}`;
  if (data.ahead > 0 || data.behind > 0) return divergence;
  if (!data.head) return "仓库还没有提交记录";
  if (!data.branch) return "当前检出的是提交，没有绑定分支";
  if (!data.upstream) return divergence;
  return `工作目录干净，与 ${data.upstream} 的本地记录一致`;
}

export default function createMod({ apiVersion, React, events, invokeCommand }) {
  if (apiVersion !== 3) throw new Error("Git 胶囊需要 Mod API v3。");
  const h = React.createElement;
  const { useEffect, useRef, useState } = React;

  function Icon({ kind, size = 14, ...props }) {
    if (kind === "github" || kind === "gitee") return h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: kind === "gitee" ? "#c71d23" : "currentColor", "aria-hidden": true, "data-git-provider": kind, ...props }, h("path", { d: kind === "gitee" ? GITEE_PATH : GITHUB_PATH }));
    if (kind === "codeup") return h("img", { src: CODEUP_ICON, width: size, height: size, alt: "", "aria-hidden": true, "data-git-provider": "codeup", ...props });
    const paths = {
      branch: ["M6 3v12", "M18 6v2a4 4 0 0 1-4 4H6"],
      repository: ["M4 4a2 2 0 0 1 2-2h14v20H6a2 2 0 0 1-2-2V4Z", "M4 17a2 2 0 0 1 2-2h14", "M8 6h7"],
    };
    return h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, ...props },
      ...paths[kind].map((d, index) => h("path", { key: index, d })),
      ...(kind === "branch" ? [[6, 3], [6, 18], [18, 5]] : [])
        .map(([cx, cy], index) => h("circle", { key: `c${index}`, cx, cy, r: 2, fill: "var(--surface-1)" })),
    );
  }

  function Capsule({ projectId, scope, host }) {
    const [state, setState] = useState({ data: null, error: null, busy: true });
    const refreshRef = useRef(null);
    useEffect(() => {
      let active = true;
      let pending = false;
      let queued = false;
      let timer;
      const identity = scope.kind === "thread" ? { issueId: scope.id } : {};
      const matches = (event) => event?.scope?.kind === scope.kind && event.scope.id === scope.id;
      const refresh = async () => {
        if (!active) return;
        if (pending) { queued = true; return; }
        pending = true;
        setState((current) => ({ ...current, busy: true }));
        try {
          const result = await invokeCommand("refresh", "", identity);
          if (!result.handled || result.error) throw new Error(result.error || "Git 扩展尚未启用。");
          if (!result.output || (result.output.vcs !== "git" && result.output.vcs !== null)) throw new Error("Git 状态返回格式无效。");
          if (active) setState({ data: result.output, error: null, busy: false });
        } catch (error) {
          if (active) setState({ data: null, error: error instanceof Error ? error.message : "Git 状态读取失败。", busy: false });
        } finally {
          pending = false;
          if (active && queued) { queued = false; schedule(); }
        }
      };
      const schedule = () => { clearTimeout(timer); timer = setTimeout(refresh, 250); };
      refreshRef.current = refresh;
      const off = [
        events.subscribe("turn.settled", (event) => { if (matches(event)) schedule(); }),
        events.subscribe("tool.finished", (event) => {
          if (matches(event) && ["bash", "write", "edit", "apply_patch"].includes(event.toolName)) schedule();
        }),
        events.subscribe("host.connection", (event) => { if (event?.connected) schedule(); }),
      ];
      const onFocus = () => { if (!document.hidden) schedule(); };
      window.addEventListener("focus", onFocus);
      document.addEventListener("visibilitychange", onFocus);
      void refresh();
      return () => {
        active = false;
        clearTimeout(timer);
        refreshRef.current = null;
        off.forEach((unsubscribe) => unsubscribe());
        window.removeEventListener("focus", onFocus);
        document.removeEventListener("visibilitychange", onFocus);
      };
    }, [projectId, scope.kind, scope.id]);

    if (!state.data && !state.error) return null;
    if (state.data?.vcs === null) return null;
    const data = state.data;
    const branch = data ? data.branch || `HEAD ${data.head?.slice(0, 7) || "未提交"}` : "读取分支…";
    const detail = repositoryDetail(data);
    const remoteHost = data?.remote ? new URL(data.remote.webUrl).hostname : null;
    const providerIcon = remoteHost === "github.com" ? "github" : remoteHost === "gitee.com" ? "gitee" : remoteHost === "codeup.aliyun.com" ? "codeup" : "repository";
    const repositoryPath = data?.remote?.label || data?.name || "Git";
    const repository = providerIcon === "codeup" ? repositoryPath.slice(repositoryPath.lastIndexOf("/") + 1) : repositoryPath;
    const slash = repository.lastIndexOf("/");
    const repoIcon = h(Icon, { kind: providerIcon, size: providerIcon === "codeup" ? 20 : 16 });
    const repoName = h("span", { className: "git-capsule-repo" },
      slash >= 0 && h("span", { className: "git-capsule-owner" }, repository.slice(0, slash + 1)), repository.slice(slash + 1));
    return h("div", { className: "git-capsule-strip", "data-git-capsule": true, "aria-busy": state.busy },
      h("style", null, CSS),
      state.error ? h("div", { className: "git-capsule git-capsule-error" },
        h(Icon, { kind: "repository", size: 18 }),
        h("span", { role: "status", title: state.error }, state.error),
        h("button", { type: "button", "aria-label": "刷新 Git 状态", onClick: () => { void refreshRef.current?.(); } }, "重试")) :
        h("div", { className: "git-capsule" },
          data?.remote ? h("a", { className: "git-capsule-repository", href: data.remote.webUrl, target: "_blank", rel: "noopener noreferrer", title: `打开远端仓库 ${repository}`, "aria-label": `打开远端仓库 ${repository}` }, repoIcon, repoName)
            : h("span", { className: "git-capsule-repository", style: { display: "inline-flex", alignItems: "center", gap: 8 }, title: data?.worktree }, repoIcon, repoName),
          h("span", { className: "git-capsule-divider", "aria-hidden": true }),
          h(data?.remote && data.branch ? "a" : "span", { className: "git-capsule-branch-item",
            ...(data?.remote && data.branch ? { href: data.remote.branchUrl, target: "_blank", rel: "noopener noreferrer", "aria-label": `打开远端分支 ${branch}` } : {}),
            title: data ? `${branch} · ${detail} · ${data.worktree}` : branch },
            h(Icon, { kind: "branch", size: 14 }), h("span", { className: "git-capsule-branch" }, branch)),
          data && h("button", { type: "button", className: "git-capsule-diff", onClick: () => host.openResource?.("changes", { mode: "uncommitted" }), disabled: !host.openResource,
            "aria-label": `查看未提交变更：新增 ${data.additions} 行，删除 ${data.deletions} 行，${data.dirtyFiles} 个文件`,
            title: `${detail}；行数不含二进制、超大文件和符号链接` },
            h("span", { className: "git-capsule-plus" }, `+${data.additions}`), h("span", { className: "git-capsule-minus" }, `−${data.deletions}`)),
        ),
    );
  }

  return {
    "composer.above": function GitCapsule(props) {
      if (!props.visible || !props.projectId || !props.scope || !["project", "thread"].includes(props.scope.kind)) return null;
      return h(Capsule, { ...props, key: `${props.projectId}:${props.scope.kind}:${props.scope.id}` });
    },
  };
}
