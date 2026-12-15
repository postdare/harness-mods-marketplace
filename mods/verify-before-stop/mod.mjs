// Bridge-side v3 middleware Mod:
// Tracks edited code files in each conversation; if the agent tries to finish
// without running a passing test/typecheck/build/lint command afterwards,
// `turn.beforeStop` forces a follow-up turn to verify the changes.

const EDIT_TOOLS = new Set(["write", "edit", "edit_file", "write_file", "apply_patch"]);
const VERIFY_CMD = /\b(test|typecheck|tsc|vitest|jest|pytest|cargo\s+test|go\s+test|lint|build|check)\b/i;

function extractFilePath(args) {
  if (!args || typeof args !== "object") return null;
  for (const key of ["path", "file_path", "filePath", "Path", "target"]) {
    const value = args[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

export function register(on, $) {
  // Per-conversation state: { dirtyFiles: Set<string>, lastVerify: string | null }
  const states = new Map();

  function getState(conversationId) {
    let state = states.get(conversationId);
    if (!state) {
      state = { dirtyFiles: new Set(), lastVerify: null };
      states.set(conversationId, state);
    }
    return state;
  }

  function syncUi(scope, state) {
    const count = state.dirtyFiles.size;
    if (count > 0) {
      const files = [...state.dirtyFiles];
      $.ui.status("toolbar.status", {
        scope,
        key: "verify",
        text: `待验证：${count} 个改动文件`,
        tone: "warn",
      });
      $.ui.panel("verify-checklist", {
        scope,
        title: `待验证改动（${count} 个文件）`,
        text: files.map((file) => `• ${file}`).join("\n")
          + (state.lastVerify ? `\n\n上次验证：${state.lastVerify}` : "\n\n尚未执行通过的测试/类型检查命令。"),
      });
    } else if (state.lastVerify) {
      $.ui.status("toolbar.status", {
        scope,
        key: "verify",
        text: "改动已验证",
        tone: "info",
      });
      $.ui.panel("verify-checklist", { scope, text: null });
    } else {
      $.ui.status("toolbar.status", { scope, key: "verify", text: null });
      $.ui.panel("verify-checklist", { scope, text: null });
    }
  }

  on("tool.result", async (e, next) => {
    const state = getState(e.scope.conversationId);
    if (!e.isError && EDIT_TOOLS.has(e.tool)) {
      const file = extractFilePath(e.arguments) ?? `(未知文件:${e.tool})`;
      state.dirtyFiles.add(file);
      syncUi(e.scope, state);
    } else if (!e.isError && e.tool === "bash") {
      const cmd = String(e.arguments?.command ?? e.arguments?.cmd ?? "").trim();
      if (VERIFY_CMD.test(cmd)) {
        state.dirtyFiles.clear();
        state.lastVerify = cmd.slice(0, 120);
        syncUi(e.scope, state);
      }
    }
    return next();
  });

  on("turn.beforeStop", async (e, next) => {
    const state = states.get(e.scope.conversationId);
    if (!state || state.dirtyFiles.size === 0) return next();
    // 同一次收尾只请求一次续跑，优先保留其他门禁给出的具体失败原因。
    const decision = await next();
    if (decision.action !== "stop") return decision;

    const files = [...state.dirtyFiles].slice(0, 8);
    $.ui.toast({
      scope: e.scope,
      level: "warn",
      text: `检测到 ${state.dirtyFiles.size} 个改动文件尚未验证，已要求 Agent 先运行检查。`,
    });
    return {
      action: "continue",
      continueWith: `你修改了以下文件但尚未运行验证命令：${files.join("、")}。请先运行相关测试或类型检查确认通过，再结束本回合。`,
    };
  });

  on("turn.settled", async (e, next) => {
    const state = states.get(e.scope.conversationId);
    if (state) syncUi(e.scope, state);
    return next();
  });

  on("command.invoke", async (e, next) => {
    if (e.modId !== "postdare/verify-before-stop" || e.commandId !== "reset") return next();
    const state = getState(e.scope.conversationId);
    state.dirtyFiles.clear();
    state.lastVerify = null;
    syncUi(e.scope, state);
    $.ui.toast({
      scope: e.scope,
      level: "info",
      text: "已清空当前会话的待验证文件列表。",
    });
    return { handled: true, output: "cleared" };
  });

  return () => {
    states.clear();
  };
}
