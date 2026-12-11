# 重复工具调用提醒（`postdare/repeat-guard`）

从旧核心迁移而来的 `apiVersion: 3` Bridge 事件中间件：当 Agent 在同一回合连续以完全相同的参数重复调用同一工具（达到阈值 3 / 5 / 8 次）时，向工具结果追加升级提醒诊断（**只提醒不阻断**）。

- 豁免簿记与交付工具：`update_goal`、`update_todos`、`add_todo`、`complete_todo`、`update_todo`、`ask_user`、`render_ui`。
- 对 Code Mode 脚本内的嵌套调用（`e.nested === true`）保持透明。
- 回合结束后（`turn.settled`）自动清零计数。

## 启用方式

1. 复制本目录到 `~/.harness/mods/repeat-guard/`（或 `<repo>/.harness/mods/repeat-guard/`）。
2. 在 **设置 → 扩展** 点击 **重新发现并重载** → **检查并信任…** → **启用**。
