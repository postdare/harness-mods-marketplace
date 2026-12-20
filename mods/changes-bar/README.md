# 变更条（postdare/changes-bar）

复刻 Cursor 的变更条，挂在每条助手消息结尾：显示**该回合净增**的未提交文件数与增删
行数。左侧「N file changed  +X  −Y  ›」（+绿 −红），右侧「Review」按钮。回合无净变更
时不显示，不占位。

## 用法

- 左侧 **「N file changed +X −Y ›」**：点击打开宿主自带的**变更**面板（`uncommitted`
  模式），直接看 diff。
- 右侧 **「Review」**：仅**线程作用域**可用（编排器/项目作用域不渲染该按钮）。点击
  创建一个**独立评审线程**，并向其发送一条评审提示词（含当前变更统计、分支与工作区）。
  评审在线程里独立进行，**不弄脏主上下文**；主线程不会收到评审内容。

## 权限

| 权限 | 用途 |
|---|---|
| `workspace.git` | Bridge 读取回合起止的变更统计（`$.workspace.gitSummary`） |
| `command.invoke` | Bridge 处理 `review` 命令 |
| `session.write` | `$.session.fork` 从当前线程分叉评审线程 |
| `threads.write` | `$.threads.send` 向评审线程投递提示词 |
| `storage` | Bridge 把回合增量按 `turn:<turnId>` 写入 `$.storage`；浏览器侧订阅读取 |
| `turn.start` / `turn.settled` / `turn.failed` | Bridge 监听回合事件，计算增量 |

## 扩展点

`chat.message.footer`（`messageFooterViews["changes-bar"]`）：每条助手消息（有 turnId 且
已 settled）末尾渲染一个**行内**变更条（自适应内容宽度，非全宽）。

> v1.0 用 `composer.status`（输入框上方全宽常驻条）；v1.1 按需求改为消息页脚行内条。

## 数据与口径

- **增量 = 回合起止的净聚合差**：`turn.start` 记基线
  （`$.workspace.gitSummary(scope, { includeUntracked: true })`），`turn.settled` /
  `turn.failed` 再取一次，按 `dirtyFiles / additions / deletions` 做差。
- **显示条件**：`delta.dirtyFiles > 0` **或** `delta.additions > 0` **或**
  `delta.deletions > 0`；增量全 0 或无基线（非 git / 读取失败）不写入 `$.storage`，
  footer 不显示。
- **「N file changed」** 取 `delta.dirtyFiles`；当仅行数净增删而未新增文件时按**至少 1
  个文件**近似。`+X` / `−Y` 为回合起止增删行数净差（各 clamp 到非负）。
- 数据来源是 `storage.subscribe("turn:"+turnId, …)`：Bridge 按回合写入、页脚订阅读取。
  命名空间与 Bridge `$.storage` 一致（`ref × project`），推送只带 revision、重读仍走同一
  校验。回合未产生净变更时 Bridge 不写，页脚保持不渲染。

### 口径限制（重要）

- 聚合差**无法区分「本回合改了哪些文件」**，只能给出净增量。若回合只修改了**本回合
  之前就已 dirty** 的文件（未新增文件），则 `delta.dirtyFiles = 0`，footer 不显示——那些
  文件的改动归因于首次使其 dirty 的回合。若需要按文件粒度统计（区分新改与续改），需
  改用 `$.process.exec` 逐文件快照（`git status --porcelain` + `git diff --numstat`），
  当前版本未采用（避免 `process` 高危权限）。
- 增删行数不含二进制、超大文件与符号链接（与 git-capsule 一致）。
- 多 run 的回合：基线只取**首次** `turn.start`，页脚取**最后一次** settle 的增量
  （覆盖写），即回合最终状态相对起点的净变化。

## 限制

- 非 git 项目 / 无净变更：不渲染（不占位）。
- `Review` 仅线程作用域可用（`conversationId` 以 `thread:` 开头才渲染按钮）；编排器/
  项目作用域只显示变更摘要。当前线程无会话历史、线程忙、或宿主未挂载分叉控制器时
  `$.session.fork` 会失败，此时仅弹错误提示，不影响主上下文。
- 评审线程继承当前线程截至分叉点的历史，不是完全空白的新线程（fork 语义决定）；
  「干净」指的是评审内容不写入主线程。

## 安装启用

```sh
harness mods install postdare/harness-mods-marketplace#mods/changes-bar
```

安装后到 **设置 → 扩展** 找到「变更条」，检查并信任权限，再点击启用。

## 开发

```sh
node --test mods/changes-bar/test/mod.test.mjs
node ~/Postdare/harness/bin/harness.mjs mods validate mods/changes-bar
```
