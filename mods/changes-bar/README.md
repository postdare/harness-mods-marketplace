# 变更条（postdare/changes-bar）

挂在每条助手消息结尾的变更卡片：显示**该回合净增**的未提交文件数与增删行数。
头部是差异图标、「已编辑 N 个文件」和 `+X −Y`（+绿 −红），右侧「查看变更」按钮；下方逐行列出
文件（暗色目录 + 亮色文件名，右对齐增删）。回合无净变更时不显示，不占位。

## 用法

- 头部标题 **「已编辑 N 个文件」**：点击收起或展开文件列表（默认展开）。
- 右侧 **「查看变更」**：打开宿主自带的**变更**面板（`uncommitted` 模式）看 diff。
- 文件列表：行内显示相对路径，悬停显示绝对路径；超过 8 个文件时折叠其余，可点击显示全部。

## 权限

| 权限 | 用途 |
|---|---|
| `workspace.git` | Bridge 读取回合起止的 Git 概览 |
| `process` | Bridge 在当前工作区内执行受控 Git 状态与 numstat 快照 |
| `storage` | Bridge 把回合增量和文件明细按 `turn:<turnId>` 写入 `$.storage`；浏览器侧订阅读取 |
| `turn.start` / `turn.settled` / `turn.failed` | Bridge 监听回合事件，计算增量 |

## 扩展点

`chat.message.footer`（`messageFooterViews["changes-bar"]`）：每条助手消息（有 turnId 且
已 settled）末尾渲染一个**全宽**变更条，顶栏与文件明细分层展示。

> v1.0 用 `composer.status`（输入框上方全宽常驻条）；v1.1 改为消息页脚；v1.2 改为卡片式头部（图标 + 已编辑 N 个文件 + 增删）与逐文件明细。

## 数据与口径

- **增量 = 回合起止的净聚合差**：`turn.start` 记基线
  （`$.workspace.gitSummary(scope, { includeUntracked: true })`），`turn.settled` /
  `turn.failed` 再取一次，按 `dirtyFiles / additions / deletions` 做差。
- **显示条件**：`delta.dirtyFiles > 0` **或** `delta.additions > 0` **或**
  `delta.deletions > 0`；增量全 0 或无基线（非 git / 读取失败）不写入 `$.storage`，
  footer 不显示。
- **「N file changed」** 取 `delta.dirtyFiles`；当仅行数净增删而未新增文件时按**至少 1
  个文件**近似。`+X` / `−Y` 为回合起止增删行数净差（各 clamp 到非负）。
- 数据来源是 `storage.subscribe("turn:"+turnId, …)`：Bridge 按回合写入聚合统计、工作区根路径和 `fileDetails`，页脚订阅读取。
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
- 文件级明细由宿主提供时展示，缺少明细时展示聚合统计。

```sh
harness mods install postdare/harness-mods-marketplace#mods/changes-bar
```

安装后到 **设置 → 扩展** 找到「变更条」，检查并信任权限，再点击启用。

## 开发

```sh
node --test mods/changes-bar/test/mod.test.mjs
node ~/Postdare/harness/bin/harness.mjs mods validate mods/changes-bar
```
