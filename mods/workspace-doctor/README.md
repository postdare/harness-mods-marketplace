# 环境体检

从「资源工作区 → 新标签页 → 环境体检」进入。斜杠命令 `/postdare/workspace-doctor:open` 提示入口位置。检查 Node、依赖、Git 和环境变量缺项。

通过 session.read 核对根目录，process 运行 pwd、版本查询和 git status。workspace.read 读取清单和 .env.example、.env，只展示缺失键名。版本并排显示供核对。依赖检查按根目录 node_modules 布局，不解析 PnP、提升依赖或版本范围。
