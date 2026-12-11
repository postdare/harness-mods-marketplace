// Single-file apiVersion 3 Mod: Git Sidebar
// - Reads repository branch, dirty count, worktrees, and recent commits via `$.process.exec`
// - Reads current session working directory via `$.session.cwd`
// - Switches session cwd/worktree via `$.session.setCwd` from the interactive `pane` controls
// - Checks out local branches when the worktree is clean

function parsePorcelainStatus(stdout) {
  const lines = String(stdout || "").split(/\r?\n/).filter(Boolean);
  let branch = "(detached)";
  let ahead = 0;
  let behind = 0;
  let dirty = 0;
  for (const line of lines) {
    if (line.startsWith("## ")) {
      const header = line.slice(3).trim();
      const [branchPart] = header.split("...");
      if (branchPart) branch = branchPart.split(" ")[0] || branch;
      const aheadMatch = header.match(/ahead (\d+)/);
      const behindMatch = header.match(/behind (\d+)/);
      if (aheadMatch) ahead = Number(aheadMatch[1]);
      if (behindMatch) behind = Number(behindMatch[1]);
      continue;
    }
    dirty += 1;
  }
  return { branch, ahead, behind, dirty };
}

function parseWorktrees(stdout) {
  const blocks = String(stdout || "").trim().split(/\r?\n\r?\n/).filter(Boolean);
  const items = [];
  for (const block of blocks) {
    let path = "";
    let branch = "(detached)";
    let head = "";
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("worktree ")) path = line.slice(9).trim();
      else if (line.startsWith("branch refs/heads/")) branch = line.slice(18).trim();
      else if (line.startsWith("HEAD ")) head = line.slice(5, 12).trim();
    }
    if (path) items.push({ path, branch, head });
  }
  return items;
}

function parseCommits(stdout) {
  return String(stdout || "")
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(0, 10)
    .map((line) => {
      const idx = line.indexOf(" ");
      return idx > 0 ? [line.slice(0, idx), line.slice(idx + 1)] : [line, ""];
    });
}

function shortPath(fullPath) {
  const parts = String(fullPath || "").split("/").filter(Boolean);
  return parts.length <= 2 ? fullPath : `…/${parts.slice(-2).join("/")}`;
}

function toTableRow(values) {
  return { cells: values.map((value) => ({ value: String(value ?? "") })) };
}

function buildPaneSpec(info) {
  const wtRows = info.worktrees.map((wt) => toTableRow([
    wt.path === info.currentCwd ? `● ${wt.branch}` : wt.branch,
    wt.head || "-",
    shortPath(wt.path),
  ]));
  const commitRows = info.commits.map((pair) => toTableRow(pair));
  const elements = {
    root: { type: "column", props: { gap: 12 }, children: ["stats", "quick_bar", "wt_table", "log_table"] },
    stats: { type: "grid", props: { minItemWidth: 100, gap: 8 }, children: ["s_branch", "s_dirty", "s_wt"] },
    quick_bar: { type: "row", props: { gap: 8 }, children: ["btn_diff", "btn_copy_branch"] },
    btn_diff: {
      type: "button",
      props: {
        label: "查看未提交变更",
        action: { type: "mod_action", payload: { actionId: "open_changes" } },
      },
    },
    btn_copy_branch: {
      type: "button",
      props: {
        label: "复制分支名",
        action: { type: "mod_action", payload: { actionId: "copy_branch", value: info.status.branch } },
      },
    },
    s_branch: { type: "stat", props: { label: "当前分支", value: info.status.branch, appearance: "plain" } },
    s_dirty: {
      type: "stat",
      props: {
        label: "未提交变更",
        value: info.status.dirty === 0 ? "干净" : `${info.status.dirty} 个文件`,
        appearance: "plain",
      },
    },
    s_wt: { type: "stat", props: { label: "Worktrees", value: String(info.worktrees.length), appearance: "plain" } },
    wt_table: {
      type: "table",
      props: {
        columns: ["分支（●当前）", "提交", "路径"],
        rows: wtRows.length > 0 ? wtRows : [toTableRow(["-", "-", info.currentCwd || "-"])],
      },
    },
    log_table: {
      type: "table",
      props: {
        columns: ["提交", "说明"],
        rows: commitRows.length > 0 ? commitRows : [toTableRow(["-", "暂无提交记录"])],
      },
    },
  };
  return { root: "root", elements };
}

export function register(on, $) {
  const refresh = async (scope) => {
    if (!scope || !scope.projectId) return null;
    const [statusRes, wtRes, branchRes, logRes, currentCwd] = await Promise.all([
      $.process.exec(scope, "git", ["status", "--porcelain=v1", "-b"]),
      $.process.exec(scope, "git", ["worktree", "list", "--porcelain"]),
      $.process.exec(scope, "git", ["branch", "--format=%(refname:short)"]),
      $.process.exec(scope, "git", ["log", "-n", "10", "--oneline"]),
      $.session.cwd(scope),
    ]);
    if (statusRes.exitCode !== 0) return null;

    const status = parsePorcelainStatus(statusRes.stdout);
    const worktrees = wtRes.exitCode === 0 ? parseWorktrees(wtRes.stdout) : [];
    const branches = branchRes.exitCode === 0
      ? String(branchRes.stdout || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      : [];
    const commits = logRes.exitCode === 0 ? parseCommits(logRes.stdout) : [];

    const syncTag = status.ahead || status.behind ? ` ↑${status.ahead}↓${status.behind}` : "";
    const dirtyTag = status.dirty > 0 ? ` · ${status.dirty} 变更` : "";
    $.ui.status("toolbar.status", {
      scope,
      key: "git",
      text: `🌿 ${status.branch}${dirtyTag}${syncTag}`,
      tone: status.dirty > 0 ? "warn" : "neutral",
    });

    const actions = [
      { id: "refresh", label: "刷新", kind: "button", tone: "secondary" },
    ];
    if (worktrees.length > 1) {
      actions.push({
        id: "switch_worktree",
        label: "切换工作区",
        kind: "select",
        options: worktrees.map((wt) => wt.path),
        value: currentCwd && worktrees.some((wt) => wt.path === currentCwd) ? currentCwd : worktrees[0].path,
      });
    }
    if (branches.length > 1) {
      actions.push({
        id: "checkout",
        label: "切换分支",
        kind: "select",
        options: branches,
        value: branches.includes(status.branch) ? status.branch : branches[0],
      });
    }

    $.ui.panel("git", {
      scope,
      site: "pane",
      title: "Git 侧栏",
      icon: "git-branch",
      spec: buildPaneSpec({ status, worktrees, commits, currentCwd }),
      text: currentCwd ? `当前会话目录：${currentCwd}` : undefined,
      actions,
    });
    return { status, worktrees, branches, currentCwd };
  };

  on("turn.start", async (event, next) => {
    const res = await next(event);
    try { await refresh(event.scope); } catch { /* ignore non-git repos */ }
    return res;
  });

  on("turn.settled", async (event, next) => {
    const res = await next(event);
    try { await refresh(event.scope); } catch { /* ignore non-git repos */ }
    return res;
  });

  on("ui.action", { panel: "git" }, async (event) => {
    if (event.actionId === "open_changes") {
      return {
        handled: true,
        hostAction: { kind: "openResource", resource: "changes", options: { mode: "uncommitted" } },
      };
    }
    if (event.actionId === "copy_branch" && typeof event.value === "string" && event.value.trim()) {
      $.ui.toast({ scope: event.scope, level: "info", text: `已复制分支名：${event.value.trim()}` });
      return {
        handled: true,
        hostAction: { kind: "copyText", text: event.value.trim() },
      };
    }
    if (event.actionId === "refresh") {
      await refresh(event.scope);
      $.ui.toast({ scope: event.scope, level: "info", text: "Git 侧栏已刷新。" });
      return { handled: true };
    }
    if (event.actionId === "switch_worktree" && typeof event.value === "string" && event.value.trim()) {
      try {
        const switched = await $.session.setCwd(event.scope, event.value.trim());
        await refresh(event.scope);
        $.ui.toast({ scope: event.scope, level: "info", text: `会话工作目录已切换至 ${shortPath(switched.cwd)}` });
        return { handled: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        $.ui.toast({ scope: event.scope, level: "error", text: `切换工作区失败：${msg}` });
        return { handled: false, error: msg };
      }
    }
    if (event.actionId === "checkout" && typeof event.value === "string" && event.value.trim()) {
      const targetBranch = event.value.trim();
      const statusRes = await $.process.exec(event.scope, "git", ["status", "--porcelain=v1"]);
      if (statusRes.exitCode === 0 && statusRes.stdout.trim().length > 0) {
        const msg = "工作区有未提交变更，已跳过 git checkout。";
        $.ui.toast({ scope: event.scope, level: "warn", text: msg });
        return { handled: false, error: msg };
      }
      const res = await $.process.exec(event.scope, "git", ["checkout", targetBranch]);
      if (res.exitCode !== 0) {
        const msg = (res.stderr || res.stdout || "checkout 失败").trim();
        $.ui.toast({ scope: event.scope, level: "error", text: msg });
        return { handled: false, error: msg };
      }
      await refresh(event.scope);
      $.ui.toast({ scope: event.scope, level: "info", text: `已切换到分支 ${targetBranch}` });
      return { handled: true };
    }
    return { handled: false, error: `未知操作：${event.actionId}` };
  });

  on("command.invoke", { command: "refresh" }, async (event) => {
    const info = await refresh(event.scope);
    if (!info) return { handled: true, output: { ok: false, message: "当前目录不是 Git 仓库或未绑定项目。" } };
    $.ui.toast({ scope: event.scope, level: "info", text: `Git 分支：${info.status.branch}（${info.status.dirty} 变更）` });
    return { handled: true, output: { ok: true, branch: info.status.branch, dirty: info.status.dirty } };
  });
}
