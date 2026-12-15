# 改后必验门禁（`postdare/verify-before-stop`）

Bridge 侧事件中间件示例：只要 Agent 在会话中修改了代码文件，就必须运行通过一次测试 / 类型检查 / lint / build 命令才能结束回合。

## 演示的能力

- `tool.result`：追踪成功的文件写入/编辑调用，并在 `bash` 成功运行验证命令后清空待验证集合。
- `turn.beforeStop`（原生 `GenerationTask.onYield`）：若 Agent 改完代码没做验证就想收尾，自动打回续跑并点名未验证文件。
- `$.ui.status("toolbar.status", ...)`：在顶栏显示实时状态（`待验证：N 个改动文件` → `改动已验证`）。
- `$.ui.panel("verify-checklist", ...)`：在输入框上方展示可折叠的待验证文件清单，验证通过后自动收起。
- `$.ui.toast(...)`：在打回续跑或手动重置时向页面推送提示。
- `command.invoke`：注册 `/postdare/verify-before-stop:reset` 斜杠命令手动清空状态。

## 启用方式

1. 复制本目录到 `~/.harness/mods/verify-before-stop/`（或项目的 `.harness/mods/verify-before-stop/`）。
2. 可选本地校验：`harness mods validate ~/.harness/mods/verify-before-stop`。
3. 打开 **设置 → 扩展** → 点击 **重新加载** → **检查并信任…** → **启用**。

## 和其他门禁一起使用

改后必验跟踪写入之后有没有通过检查。内置「交付前核验」跟踪本回合失败的验证命令有没有重新通过。两者同时命中时，同一次收尾只会返回一条续跑请求。顾问只给建议。
