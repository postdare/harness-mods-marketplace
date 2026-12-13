# 作品 · Open Artifacts

在讨论串里生成作品后，当前线程的右侧资源工作区会自动展开。点击回答下方的作品卡片可重新打开，或从「资源工作区 → 新标签页 → 作品」进入。使用支持 `openTab` 的 Harness UI，较早的宿主只能手动进入。

- 作品保留 Open Artifacts 的原生编辑、分享和批注工具。底部可切换作品、刷新或在系统浏览器中打开。更多菜单可复制链接、返回讨论串或全局暂停批注转发。
- 菜单显示当前项目中未关闭线程的绑定。旧绑定没有回合 ID 时仍可在菜单查看。只嵌入本机 CLI 返回且与作品 ID 一致的回环地址，不嵌入云端或任意工具输出中的 URL。
- 已有绑定优先。库列表不会被当作新作品。批注按作品地址投递，无地址、多地址或无法投递的消息保存在 Mod 存储中等待处理。暂停不会清空它们。切换作品时若 Shell 报告未保存修改会先询问。

## 环境和权限

本机需要 Node.js 及 Open Artifacts。自动查找 `~/.agents/skills/open-artifacts/scripts/open-artifacts.mjs` 和对应的 `~/.codex/skills` 路径。自定义安装可在 Bridge 环境配置绝对路径 `OPEN_ARTIFACTS_CLI`。使用当前 Bridge 的 `HARNESS_PORT`，默认 9722。浏览器和 Bridge 需在同一台机器，工具和监听端需使用同一 Open Artifacts 会话。避免同时启动多个消费同一会话的 wait 进程。

Bridge 通过 turn.start、tool.result 和 command.invoke 建立回合关联并响应资源页。需要支持 ui.signal 的 Bridge 和 UI。新绑定通过 published 信号交付，仅缺少回合 ID 时才在本地匹配 tool.finished 事件，普通工具完成无需额外查询。回合 ID 延迟出现时，按相同调用记录卡片归属。prompt.section 告知模型使用原生预览。tool.call 仅对本回合新绑定的本机作品精确匹配 browser.open 和 navigate，并仅抑制紧随其后的一次无标签页等待。原生浏览器 read 正常执行。session.read 在匹配地址时读取最近会话条目，识别明确的浏览器操作请求。普通网址和明确的浏览器验收请求仍走浏览器。host.read 用于按项目和线程过滤。process 运行本机 Node、artifact list 与 wait，network 访问 Bridge 的 inbound 接口。clock 调度监听，storage 保存轮询范围、暂停状态和待转发消息，ui.toast 提示投递结果。UI 与 Harness 同源，启用前请审阅两个入口。升级后需重新核对指纹和权限。

## 验收

在 Marketplace 根目录执行。需要同级 Harness 构建 UI、Chromium 和本机技能。测试在隔离目录使用临时端口、真实守护进程和模拟模型，包含自动打开、内容热更新、发送修改请求、切换和重新打开。

```sh
OPEN_ARTIFACTS_CLI="$HOME/.agents/skills/open-artifacts/scripts/open-artifacts.mjs" \
PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/Library/Caches/ms-playwright}" \
bash ../harness/scripts/run-isolated-tests.sh node --test --test-concurrency=1 test/open-artifacts*.mjs
```
