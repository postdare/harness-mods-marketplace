const MOD_ID = "postdare/git-capsule";

function readStatus(raw) {
  const state = { branch: null, head: null, upstream: null, ahead: null, behind: null, dirtyFiles: 0, untrackedPaths: [] };
  const records = raw.split("\0");
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    if (!record) continue;
    if (record.startsWith("# branch.head ")) {
      const branch = record.slice(14);
      state.branch = branch === "(detached)" ? null : branch;
    } else if (record.startsWith("# branch.oid ")) {
      const head = record.slice(13);
      state.head = head === "(initial)" ? null : head;
    } else if (record.startsWith("# branch.upstream ")) {
      state.upstream = record.slice(18);
    } else if (record.startsWith("# branch.ab ")) {
      const counts = /^# branch\.ab \+(\d+) -(\d+)$/.exec(record);
      if (counts) { state.ahead = Number(counts[1]); state.behind = Number(counts[2]); }
    } else if (record.startsWith("? ")) {
      state.dirtyFiles++;
      state.untrackedPaths.push(record.slice(2));
    } else if (!record.startsWith("# ")) {
      state.dirtyFiles++;
      if (record.startsWith("2 ")) index++;
    }
  }
  return state;
}

function readDelta(raw) {
  let additions = 0;
  let deletions = 0;
  const records = raw.split("\0");
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    const match = /^(\d+|-)\t(\d+|-)\t/.exec(record);
    if (!match) continue;
    if (match[1] !== "-" && match[2] !== "-") {
      additions += Number(match[1]);
      deletions += Number(match[2]);
    }
  }
  return { additions, deletions };
}

async function readUntrackedDelta(git, paths) {
  let additions = 0;
  let deletions = 0;
  for (const path of paths) {
    const result = await git(["diff", "--no-index", "--no-ext-diff", "--no-textconv", "--numstat", "-z", "/dev/null", path]);
    if (result.exitCode !== 0 && result.exitCode !== 1) throw new Error("无法统计未跟踪文件，请刷新重试。");
    const delta = readDelta(result.stdout);
    additions += delta.additions;
    deletions += delta.deletions;
  }
  return { additions, deletions };
}

function remoteTarget(raw, branch) {
  let parsed;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
      parsed = new URL(raw);
      if (!["http:", "https:", "ssh:", "git:", "git+ssh:", "ssh+git:"].includes(parsed.protocol)) return null;
    } else {
      const match = /^(?:[^@/:]+@)?([^@/:]+):(.+)$/.exec(raw);
      if (!match || !(match[1].includes(".") || match[1] === "localhost")) return null;
      parsed = new URL(`https://${match[1]}/${match[2]}`);
    }
  } catch { return null; }
  const path = parsed.pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  if (!path || /[\s?#\\]/.test(path) || path.split("/").some((part) => !part || part === "." || part === "..")) return null;
  const webTransport = parsed.protocol === "http:" || parsed.protocol === "https:";
  const webUrl = `${parsed.protocol === "http:" ? "http" : "https"}://${webTransport ? parsed.host : parsed.hostname}/${path}`;
  const github = parsed.hostname.toLowerCase() === "github.com";
  return {
    label: path,
    webUrl,
    branchUrl: github && branch ? `${webUrl}/tree/${branch.split("/").map(encodeURIComponent).join("/")}` : webUrl,
  };
}

function readRemote(raw, upstream, branch) {
  const remotes = new Map();
  for (const line of raw.split(/\r?\n/)) {
    const match = /^(\S+)\t(.+) \(fetch\)$/.exec(line);
    if (match) remotes.set(match[1], match[2]);
  }
  const tracked = [...remotes.keys()].filter((name) => upstream?.startsWith(`${name}/`))
    .sort((left, right) => right.length - left.length)[0];
  const rank = (name) => name === tracked ? 0 : name === "origin" ? 1 : 2;
  for (const [name, url] of [...remotes].sort((left, right) => rank(left[0]) - rank(right[0]))) {
    const target = remoteTarget(url, branch);
    if (target) return target;
  }
  return null;
}

export function register(on, $) {
  const pending = new Map();

  const read = async (scope) => {
    if (!scope.projectId) return { vcs: null };
    const cwd = await $.session.cwd(scope);
    if (!cwd) throw new Error("当前会话没有可用的工作目录。");
    const git = (args) => $.process.exec(scope, "git", ["-C", cwd, "--no-optional-locks", ...args], {
      timeoutMs: 8000,
      maxOutputBytes: 262144,
    });
    const [status, root, remotes] = await Promise.all([
      git(["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=normal"]),
      git(["rev-parse", "--show-toplevel"]),
      git(["remote", "-v"]),
    ]);
    if (status.exitCode !== 0) {
      if (/not a git repository/i.test(status.stderr)) return { vcs: null };
      throw new Error("无法读取 Git 状态，请检查当前工作目录后重试。");
    }
    if (root.exitCode !== 0 || remotes.exitCode !== 0) throw new Error("无法读取 Git 仓库信息。");
    if (status.stdout && !status.stdout.endsWith("\0")) throw new Error("变更文件过多，Git 状态超过读取上限。");
    const state = readStatus(status.stdout);
    const untrackedPaths = state.untrackedPaths;
    delete state.untrackedPaths;
    const delta = await git(["diff", "--no-ext-diff", "--no-textconv", "--numstat", "-z", ...(state.head ? [state.head] : ["--cached"]), "--"]);
    if (delta.exitCode !== 0) throw new Error("无法统计 Git 变更，请刷新重试。");
    if (delta.stdout && !delta.stdout.endsWith("\0")) throw new Error("变更文件过多，增删统计超过读取上限。");
    const trackedDelta = readDelta(delta.stdout);
    const untrackedDelta = state.head ? await readUntrackedDelta(git, untrackedPaths) : { additions: 0, deletions: 0 };
    const worktree = root.stdout.trim();
    return {
      vcs: "git",
      worktree,
      name: worktree.split(/[\\/]/).filter(Boolean).pop() || "仓库",
      ...state,
      additions: trackedDelta.additions + untrackedDelta.additions,
      deletions: trackedDelta.deletions + untrackedDelta.deletions,
      remote: readRemote(remotes.stdout, state.upstream, state.head ? state.branch : null),
    };
  };

  on("command.invoke", async (event, next) => {
    if (event.modId !== MOD_ID || event.commandId !== "refresh") return next();
    const key = JSON.stringify([event.scope.projectId, event.scope.kind, event.scope.issueId]);
    let request = pending.get(key);
    if (!request) {
      request = read(event.scope);
      pending.set(key, request);
      void request.finally(() => { if (pending.get(key) === request) pending.delete(key); }).catch(() => {});
    }
    try { return { handled: true, output: await request }; }
    catch (error) { return { handled: true, error: error instanceof Error ? error.message : "无法读取 Git 状态。" }; }
  });
}
