# 快捷操作

从「资源工作区 → 新标签页 → 快捷操作」进入。斜杠命令 `/postdare/quick-actions:open` 提示入口位置。预览并运行项目 npm 脚本。

session.read、workspace.read 和 process 用于核对项目根目录、读取 package.json、通过 Node 调用 npm run。选择脚本后核对 pre/post 钩子，再点击执行。只在可信项目使用，脚本拥有当前用户权限。适合 macOS/Linux 上 45 秒内完成的前台任务，超时终止任务进程组。输出仅保留尾部，常见凭据字段整行隐藏，仍可能包含敏感信息。
