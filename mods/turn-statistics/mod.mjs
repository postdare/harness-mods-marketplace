export function register(on, $) {
  const byConversation = new Map();

  function stateOf(conversationId) {
    let record = byConversation.get(conversationId);
    if (!record) {
      record = { activeTools: 0, activeErrors: 0, settledTurns: 0, lastTurnTools: 0 };
      byConversation.set(conversationId, record);
    }
    return record;
  }

  function renderText(record) {
    const errPart = record.activeErrors > 0 ? `（失败 ${record.activeErrors}）` : "";
    return `当前回合工具调用：${record.activeTools}${errPart} · 已完成回合：${record.settledTurns}（上轮 ${record.lastTurnTools} 次工具）`;
  }

  on("tool.result", async (e, next) => {
    const result = await next(e);
    if (!e.nested) {
      const record = stateOf(e.scope.conversationId);
      record.activeTools += 1;
      if (result.isError) record.activeErrors += 1;
      $.ui.status("composer.above", {
        scope: e.scope,
        key: "turn-stats",
        text: renderText(record),
        tone: record.activeErrors > 0 ? "warn" : "neutral",
      });
    }
    return result;
  });

  on("turn.settled", async (e, next) => {
    const record = stateOf(e.scope.conversationId);
    record.settledTurns += 1;
    record.lastTurnTools = record.activeTools;
    record.activeTools = 0;
    record.activeErrors = 0;
    $.ui.status("composer.above", {
      scope: e.scope,
      key: "turn-stats",
      text: renderText(record),
      tone: "neutral",
    });
    return next(e);
  });

  return () => {
    byConversation.clear();
  };
}
