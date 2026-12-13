const ID = "workspace-doctor";
const TITLE = "环境体检";

export function register(on, $) {
  async function update(scope) {
    const tools = [],
      checks = [];
    const exists = (path) => $.workspace.stat(scope, path).exists;
    const read = (path) => $.workspace.readFile(scope, path);
    const pkg = exists("package.json") ? JSON.parse(read("package.json")) : null;
    for (const tool of ["node", "npm", "git"]) {
      const result = await $.process.exec(scope, tool, ["--version"]).catch(() => null);
      const expected = pkg?.engines?.[tool];
      tools.push({
        name: tool,
        version: result?.exitCode === 0 ? result.stdout.trim().replace(/^git version /, "") : null,
        expected,
      });
    }
    if (pkg) {
      const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
      const missing = deps.filter(
        (name) => /^(@[\w.-]+\/)?[\w-][\w.-]*$/.test(name) && !exists("node_modules/" + name + "/package.json"),
      );
      checks.push({ name: "项目依赖", detail: deps.length + " 项直接依赖", missing });
    }
    if (exists(".env.example")) {
      const names = (path) =>
        new Set([...read(path).matchAll(/^\s*(?:export\s+)?([\w]+)\s*=/gm)].map((m) => m[1]));
      const local = exists(".env") ? names(".env") : new Set();
      const missing = [...names(".env.example")].filter((key) => !local.has(key));
      checks.push({ name: "环境变量", detail: ".env.example → .env", missing });
    }
    const git = await $.process.exec(scope, "git", ["status", "--short", "--branch"]).catch(() => null);
    if (git?.exitCode === 0) {
      const [branch, ...files] = git.stdout.trimEnd().split("\n");
      checks.push({ name: "Git 工作区", detail: branch.slice(3) + " · " + files.length + " 条变更", missing: [] });
    } else
      checks.push({
        name: "Git 工作区",
        detail: git?.stderr?.includes("not a git repository") ? "未初始化仓库" : "无法获取状态",
        unavailable: true,
        missing: [],
      });
    return { tools, checks };
  }

  on("command.invoke", async ({ scope, modId, commandId, argumentText }, next) => {
    if (modId !== "postdare/" + ID) return next();
    if (commandId === "open") {
      $.ui.toast({ scope, level: "info", text: "资源工作区 → 新标签页 → " + TITLE });
      return { handled: true };
    }
    if (commandId !== "view") return next();
    try {
      const cwd = await $.session.cwd(scope);
      const root = await $.process.exec(scope, "pwd", ["-P"]);
      if (!cwd || root.exitCode !== 0 || root.stdout.trimEnd() !== cwd) {
        throw new Error("请在项目根目录使用此面板，避免操作其他检出目录。");
      }
      const output = await update(scope);
      return { handled: true, output };
    } catch (error) {
      return { handled: true, error: error.message };
    }
  });
}
