const ID = "log-lens";
const TITLE = "日志查看";

// Read only a bounded tail. Do not pass a project path through a shell.
const tail = String.raw`
const fs = require("node:fs");
const path = require("node:path");
const file = process.argv[1];
if (fs.realpathSync(file) !== path.resolve(file)) process.exit(2);
const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
const stat = fs.fstatSync(fd);
if (!stat.isFile()) process.exit(2);
const buf = Buffer.alloc(65536);
const start = Math.max(0, stat.size - buf.length);
const n = fs.readSync(fd, buf, 0, buf.length, start);
const lines = buf.toString("utf8", 0, n).split(/\r?\n/);
if (start) lines.shift();
process.stdout.write(lines.join("\n"));
`;

export function register(on, $) {
  async function update(scope, action, value) {
    if (action === "open") {
      const files = [];
      for (const dir of ["", "logs", "log"]) {
        if (dir && $.workspace.stat(scope, dir).kind !== "dir") continue;
        for (const file of $.workspace.listDir(scope, dir)) {
          if (file.kind === "file" && /^[\w-][\w.-]*\.log$/.test(file.name)) {
            files.push(dir ? dir + "/" + file.name : file.name);
          }
        }
      }
      return { files };
    }
    if (!/^[\w.-]+(?:\/[\w.-]+)*\.log$/.test(value) || value.split("/").some((part) => part.startsWith(".")))
      throw new Error("请输入项目内的 .log 相对路径");
    const result = await $.process.exec(scope, "node", ["-e", tail, "--", value]);
    if (result.exitCode !== 0) throw new Error("读取失败，请检查文件是否存在且不含符号链接");
    const groups = [];
    for (const line of result.stdout.split("\n")) {
      if (!line.trim()) continue;
      const level = /\b(error|fatal)\b/i.test(line) ? "error" : /\b(warn|warning)\b/i.test(line) ? "warn" : "info";
      const text = redact(line);
      const previous = groups.at(-1);
      if (previous?.text === text && previous.level === level) previous.count++;
      else groups.push({ text, count: 1, level });
    }
    return { file: value, groups: groups.slice(-500) };
  }

  function redact(line) {
    return /authorization|bearer\s|password|passwd|secret|token|api[-_]?key|cookie|private key|:\/\/[^\s/]+@/i.test(
      line,
    )
      ? "[已隐藏可能含凭据的行]"
      : line;
  }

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
      const output = await update(scope, action, value.trim());
      return { handled: true, output };
    } catch (error) {
      return { handled: true, error: error.message };
    }
  });
}
