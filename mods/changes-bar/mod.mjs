// 变更条 Bridge 中间件：处理 `review` 命令，创建独立评审线程并发送评审提示词。
//
// 设计说明：Review 按钮在浏览器侧通过 `host.invokeCommand("review")` 触发这里
// 的 `command.invoke` 处理器。它不直接在主线程序里发起评审（那样会弄脏主上下
// 文），而是用 `$.session.fork` 从当前线程分叉一个干净评审线程，再通过
// `$.threads.send` 以 queue 模式投递一条评审提示词，让评审在线程里独立进行。
// 权限：`command.invoke`（处理命令）、`session.write`（fork）、`threads.write`
// （threads.send）。任何一步失败都只提示，不改写工具结果。

/**
 * 由 git 摘要构造评审提示词（纯函数，便于测试）。
 * summary 为 `$.workspace.gitSummary` 的返回（可能为 `{ vcs: null }` 或 null）。
 */
export function buildReviewPrompt(summary, scope) {
  const lines = [];
  lines.push("请评审当前工作区的未提交变更。");
  if (summary && summary.vcs === "git") {
    const files = typeof summary.dirtyFiles === "number" ? summary.dirtyFiles : 0;
    const additions = typeof summary.additions === "number" ? summary.additions : 0;
    const deletions = typeof summary.deletions === "number" ? summary.deletions : 0;
    lines.push(`变更统计：${files} 个文件，+${additions} −${deletions}（行数不含二进制、超大文件与符号链接；未跟踪文件按 Git 口径计入文件数）。`);
    if (summary.branch) lines.push(`当前分支：${summary.branch}`);
    if (summary.worktree) lines.push(`工作区：${summary.worktree}`);
  }
  lines.push("请检查代码质量、潜在缺陷、边界条件与风格问题，按严重程度（阻断/主要/次要/建议）分级输出结构化评审意见，并引用具体文件与行号。");
  return lines.join("\n");
}

function errorMessage(err) {
  return err instanceof Error ? err.message : String(err);
}

export function register(on, $) {
  on("command.invoke", async (event, next) => {
    if (event.modId !== "postdare/changes-bar" || event.commandId !== "review") return next();
    try {
      const scope = event.scope;
      let summary = null;
      try {
        summary = await $.workspace.gitSummary(scope, { includeUntracked: true });
      } catch {
        summary = null; // 拿不到摘要也不阻塞评审，提示词里少一段统计即可。
      }
      const title = "评审未提交变更";
      const forked = await $.session.fork(scope, { title });
      const prompt = buildReviewPrompt(summary, scope);
      await $.threads.send(scope, { issueId: forked.issueId, text: prompt, mode: "queue" });
      $.ui.toast({
        scope,
        level: "info",
        text: `已创建评审线程「${title}」并发送评审提示词。`,
      });
      return { handled: true, output: { issueId: forked.issueId } };
    } catch (err) {
      $.ui.toast({
        scope: event.scope,
        level: "error",
        text: `发起评审失败：${errorMessage(err)}`,
      });
      return { handled: true, output: null };
    }
  });
}
