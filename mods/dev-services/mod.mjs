const ID = "dev-services";
const TITLE = "开发服务";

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

// One local control socket per user, project and script. No PID files.
const controller = String.raw`
const net = require("node:net");
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const [mode, name] = process.argv.slice(1);
const dir = "/tmp/harness-services-" + process.getuid();
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const info = fs.lstatSync(dir);
if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) process.exit(2);
const socket = dir + "/" + require("node:crypto").createHash("sha256")
  .update(JSON.stringify([process.cwd(), name])).digest("hex").slice(0, 32);

function supervise(socket, name) {
  const net = require("node:net");
  let job, output = "", stopping = false;
  const started = Date.now();
  function stop() {
    if (stopping || !job?.pid || job.exitCode !== null || job.signalCode !== null) return;
    stopping = true;
    try { process.kill(-job.pid, "SIGTERM"); } catch {}
  }
  const server = net.createServer(client => {
    client.on("error", () => {});
    client.setTimeout(2000, () => client.destroy());
    client.once("data", data => {
      if (data.toString() === "stop") stop();
      client.end(JSON.stringify({ pid: job.pid, stopping, seconds: Math.floor((Date.now()-started)/1000), output }));
    });
  });
  server.on("error", () => process.exit(1));
  server.listen(socket, () => {
    job = require("node:child_process").spawn("npm", ["run", name], { detached: true });
    job.stdin.end();
    for (const stream of [job.stdout, job.stderr]) {
      stream.setEncoding("utf8");
      stream.on("data", chunk => output = (output + chunk).slice(-8000));
    }
    job.once("error", () => server.close(() => process.exit(1)));
    job.once("exit", () => server.close(() => process.exit()));
    process.on("SIGTERM", stop);
    process.send("ready");
    process.disconnect();
  });
}
function query(start) {
  const client = net.connect(socket);
  client.on("connect", () => client.write(mode));
  client.pipe(process.stdout);
  client.on("error", err => {
    if (err.code !== "ENOENT") process.exit(2);
    if (!start) return console.log("{}");
    const code = "(" + supervise.toString() + ")(...process.argv.slice(1))";
    const daemon = spawn(process.execPath, ["-e", code, "--", socket, name],
      { detached: true, stdio: ["ignore", "ignore", "ignore", "ipc"] });
    daemon.once("message", () => { daemon.unref(); query(false); });
    daemon.once("exit", code => { if (code) process.exitCode = 1; });
  });
}
query(mode === "start");
`;

export function register(on, $) {
  let revision = 0;
  async function update(scope, state, action, value) {
    if (/^(run|start|stop)(-|$)/.test(action)) {
      if (action !== state.confirm && action !== state.runConfirm) throw new Error("操作已过期，请重新预览");
      action = action.split("-")[0];
    }
    const previous = state.confirm;
    delete state.confirm;
    delete state.runConfirm;
    let scripts;
    try {
      scripts = scriptsFor(scope);
    } catch (error) {
      if (!state.name || action === "start" || action === "run") throw error;
      scripts = [];
    }
    const items = scripts.map(([name, body]) => ({ name, body: redact(body) }));
    if (action === "choose") {
      if (!scripts.some(([name]) => name === value)) throw new Error("脚本不存在，请刷新");
      if (state.name !== value) {
        state.running = false;
        delete state.pid;
      }
      state.name = value;
      delete state.pending;
    }
    if (!state.name) return { items };
    const name = state.name;
    if ((action === "start" || action === "run") && (!state.pending || state.pending !== scriptPreview(scripts, name).signature)) {
      throw new Error("脚本已变化，请重新预览");
    }
    delete state.pending;
    const request = ++revision;
    state.request = request;
    if (action === "run") {
      const result = await $.process.exec(scope, "node", ["-e", run, "--", name], { timeoutMs: 55000 });
      if (request !== state.request) throw new Error("操作已过期，请刷新");
      if (result.exitCode !== 0) throw new Error("任务执行器异常退出");
      const job = JSON.parse(result.stdout);
      return {
        items,
        name,
        status: job.expired ? "超时" : job.code === 0 ? "成功" : "失败",
        exit: job.code ?? job.signal,
        output: job.output.split("\n").map(redact).join("\n").slice(-6000),
      };
    }
    const mode = ["start", "stop"].includes(action) ? action : "status";
    const result = await $.process.exec(scope, "node", ["-e", controller, "--", mode, name]);
    if (request !== state.request) throw new Error("操作已过期，请刷新");
    if (result.exitCode !== 0) throw new Error("无法连接服务控制器，请检查 Node、npm 或本地套接字");
    const service = JSON.parse(result.stdout);
    if (service.pid) {
      state.running = true;
      if (!service.stopping) {
        state.confirm =
          action === "refresh" && state.pid === service.pid && previous?.startsWith("stop-")
            ? previous
            : "stop-" + ++revision;
      }
      state.pid = service.pid;
      return {
        items,
        name,
        pid: service.pid,
        seconds: service.seconds,
        confirm: state.confirm,
        status: service.stopping ? "正在停止" : "运行中",
        output: service.output.split("\n").map(redact).join("\n").slice(-5000),
      };
    }
    const stopped = state.running;
    state.running = false;
    if (!scripts.some(([key]) => key === name)) return { items, name, status: "已停止，脚本不可用" };
    const { signature, text } = scriptPreview(scripts, name);
    state.pending = signature;
    state.confirm = "start-" + ++revision;
    state.runConfirm = "run-" + ++revision;
    return {
      items,
      name,
      status: stopped ? "已停止" : "未运行",
      confirm: state.confirm,
      runConfirm: state.runConfirm,
      preview: text,
    };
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
      if (!states.has(key)) states.set(key, {});
      const output = await update(scope, states.get(key), action, value.trim());
      return { handled: true, output };
    } catch (error) {
      return { handled: true, error: error.message };
    }
  });
}
