const HIGH_RISK_PATTERNS = [
  /\brm\s+-[^\n]*r[^\n]*f\b/i,
  /\brm\s+-[^\n]*f[^\n]*r\b/i,
  /\bgit\s+push\s+[^\n]*(--force|-f)\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bchmod\s+-R?\s*777\b/i,
  /\bdd\s+if=/i,
  /\bmkfs\./i,
];

function isHighRiskCommand(command) {
  return HIGH_RISK_PATTERNS.some((pattern) => pattern.test(command));
}

export function register(on, $) {
  on("tool.call", async (e, next) => {
    if (e.tool !== "bash") return next(e);
    const command = String(e.arguments?.command ?? "");
    if (!isHighRiskCommand(command)) return next(e);

    const preview = command.length > 160 ? `${command.slice(0, 159)}…` : command;
    const answer = await $.ask({
      scope: e.scope,
      question: `检测到高危 Bash 命令，是否继续执行？\n${preview}`,
      options: ["继续", "拒绝"],
      signal: e.abortSignal,
    });

    if (answer !== "继续") {
      $.ui.toast({ scope: e.scope, level: "warn", text: "已拦截高危 Bash 命令。" });
      return { action: "deny", reason: "高危 Bash 命令未获用户确认，工具未执行。" };
    }
    return next(e);
  });
}
