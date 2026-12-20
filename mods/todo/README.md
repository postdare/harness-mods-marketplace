# Todo 待办

每个项目一份清单，同一项目的编排器和各个线程共享。Todo 通过 ⌘K 命令面板提供操作，不占用资源侧边栏。

## 快速使用

1. 在「设置 → 扩展」加载本目录，审阅、信任并启用。选择一个项目。
2. 按 ⌘K 或 Ctrl+K，选择「成果」右边的「待办」。在顶部输入标题，选中「新建」后回车。已存在的同名项可直接切换完成状态。点击待办或用 ↑↓ 选择后回车完成或恢复，点击行尾垃圾桶删除。需要支持 `command.palette.tab` 的宿主。

命令只在搜索时出现。讨论串、项目或成果同名时，用方向键选中对应动作再回车。

## 模型访问

可以问「用 Todo 工具看看这个项目还有哪些待办」或「列出项目待办，包含已完成的」。模型可调用 `list_project_todos` 读取清单，也可调用 `create_todo`、`complete_todo` 和 `delete_todo` 修改清单。每次新增、完成或删除前都会弹出确认框，选择取消或等待超时都会放弃操作。完成和删除要求标题完全匹配，重复标题会要求先在 Todo 面板中处理。它与会话内的 `todo_write` 执行计划相互独立。

- `tools` 注册查询和写入工具。不会每轮自动发送清单。调用后标题和完成状态会进入对话上下文，可能发送给模型提供商。请勿记录密钥等敏感内容。
- `ask` 在 Bridge 进程中通过宿主确认通道询问用户，默认拒绝并支持取消信号。
- `storage` 读写当前项目的 `items`。单条标题最多 240 个 UTF-16 代码单元，整份清单受宿主单值 32 KiB 限制。写入带版本检查，冲突时保留输入并返回错误，请核对后重试。

## 验证

在本仓库根目录运行，需要相邻的 Harness 源码、已构建 UI 和 Playwright Chromium。

```sh
PLAYWRIGHT_BROWSERS_PATH="$HOME/Library/Caches/ms-playwright" bash ../harness/scripts/run-isolated-tests.sh node --test --test-concurrency=1 test/todo.browser.mjs
```
