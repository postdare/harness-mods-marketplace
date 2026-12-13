const ID = "quick-actions";
const TITLE = "快捷操作";

// Bound the whole foreground job, including npm's shell and its children.
const run = String.raw`
const job = require("node:child_process").spawn("npm", ["run", process.argv[1]], { detached: true });
job.stdin.end();
let output = "", expired = false;
for (const stream of [job.stdout, job.stderr]) {
  stream.setEncoding("utf8");
  stream.on("data", chunk => output = (output + chunk).slice(-12000));
}
const timer = setTimeout(() => {
  expired = true;
  try { process.kill(-job.pid, "SIGKILL"); } catch {}
}, 45000);
job.on("exit", (code, signal) => {
  clearTimeout(timer);
  process.stdout.write(JSON.stringify({ code, signal, expired, output }), () => process.exit());
});
`;

export function register(on, $) {
  let revision = 0;
  async function update(scope, state, action, value) {
    if (/^(run|start|stop)(-|$)/.test(action)) {
      if (action !== state.confirm) throw new Error("操作已过期，请重新预览");
      action = action.split("-")[0];
    }
    delete state.confirm;
    const scripts = scriptsFor(scope);
    const items = scripts.map(([name, body]) => ({ name, body: redact(body) }));
    if (action === "choose") {
      const { signature, text } = scriptPreview(scripts, value);
      state.pending = { name: value, signature };
      state.confirm = "run-" + ++revision;
      return { items, name: value, preview: text, confirm: state.confirm };
    }
    if (action === "run") {
      const pending = state.pending;
      delete state.pending;
      if (!pending || scriptPreview(scripts, pending.name).signature !== pending.signature)
        throw new Error("脚本已变化，请重新预览");
      const result = await $.process.exec(scope, "node", ["-e", run, "--", pending.name], { timeoutMs: 55000 });
      if (result.exitCode !== 0) throw new Error("任务执行器异常退出");
      const job = JSON.parse(result.stdout);
      return {
        items,
        name: pending.name,
        status: job.expired ? "超时" : job.code === 0 ? "成功" : "失败",
        exit: job.code ?? job.signal,
        output: job.output.split("\n").map(redact).join("\n").slice(-6000),
      };
    }
    return { items };
  }

  function scriptsFor(scope) {
    if (!$.workspace.stat(scope, "package.json").exists) return [];
    const pkg = JSON.parse($.workspace.readFile(scope, "package.json"));
    return Object.entries(pkg.scripts || {}).filter(
      ([name, body]) => /^[a-zA-Z0-9][\w:.-]*$/.test(name) && typeof body === "string",
    );
  }

  function scriptPreview(scripts, name) {
    const commands = new Map(scripts);
    if (!commands.has(name)) throw new Error("脚本不存在，请重新选择");
    const entries = ["pre" + name, name, "post" + name]
      .filter((id) => commands.has(id))
      .map((id) => [id, commands.get(id)]);
    // A script may contain newlines that look like the next lifecycle hook.
    return {
      signature: JSON.stringify(entries),
      text: entries
        .map(([id, body]) => id + " → " + body)
        .join("\n")
        .split("\n")
        .map(redact)
        .join("\n"),
    };
  }

  function redact(line) {
    return /authorization|bearer\s|password|passwd|secret|token|api[-_]?key|cookie|private key|:\/\/[^\s/]+@/i.test(
      line,
    )
      ? "[已隐藏可能含凭据的行]"
      : line;
  }

  const states = new Map();
  on("command.invoke", async ({ scope, modId, commandId, argumentText }, next) => {
    if (modId !== "postdare/" + ID) return next();
    if (commandId === "open") {
      $.ui.toast({ scope, level: "info", text: "资源工作区 → 新标签页 → " + TITLE });
      return { handled: true };
    }
    if (commandId !== "view") return next();
    try {
      const { action, value = "" } = JSON.parse(argumentText);
      const cwd = await $.session.cwd(scope);
      const root = await $.process.exec(scope, "pwd", ["-P"]);
      if (!cwd || root.exitCode !== 0 || root.stdout.trimEnd() !== cwd) {
        throw new Error("请在项目根目录使用此面板，避免操作其他检出目录。");
      }
      const key = JSON.stringify([scope.projectId, scope.conversationId]);
      if (action === "open" || !states.has(key)) states.set(key, {});
      const output = await update(scope, states.get(key), action, value.trim());
      return { handled: true, output };
    } catch (error) {
      return { handled: true, error: error.message };
    }
  });
}
