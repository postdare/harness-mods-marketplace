# 变更条（postdare/changes-bar）

复刻 Cursor 输入框上方的变更条：一条细长圆角条，左侧显示「N file changed  +X  −Y  ›」
（+绿 −红），右侧一个「Review」按钮。有未提交变更时出现，无变更或非 git 项目时不占位。

## 用法

- 左侧 **「N file changed +X −Y ›」**：点击打开宿主自带的**变更**面板（`uncommitted` 模式），
  直接看 diff。
- 右侧 **「Review」**：点击创建一个**独立评审线程**，并向其发送一条评审提示词
  （含当前变更统计、分支与工作区）。评审在线程里独立进行，**不弄脏主上下文**；
  主线程不会收到评审内容。

## 权限

| 权限 | 用途 |
|---|---|
| `workspace.git` | 浏览器侧读取当前 scope（线程 worktree / 项目仓库）的变更统计 |
| `command.invoke` | Bridge 处理 `review` 命令 |
| `session.write` | `$.session.fork` 从当前线程分叉评审线程 |
| `threads.write` | `$.threads.send` 向评审线程投递提示词 |

## 扩展点

`composer.status`（`statusViews["changes-bar"]`，固定 33px 常驻行，全宽）。

选它的原因：目标形态是一条**全宽**的细长圆角条，位于输入框上方，左右分列内容与按钮。
`composer.status` 是唯一的全宽常驻行贡献点（`composer.action` 是输入框行内的小胶囊
chip，无法承载全宽条；`composer.panels` 默认折叠、需点击展开，不适合常驻条）。

**注意**：宿主在启用任何 `composer.status` 扩展时都会保留这条 33px 行（与
`git-capsule` 一致）。本 Mod 在无仓库或无改动时渲染 `null`（不画内容），但该行的
33px 高度由宿主按「是否声明了 composer.status 条目」决定，无法由 Mod 收起。

## 数据与口径

- 数据源：`state.use("workspace.git", scope)`，scope 取宿主传入的当前线程 worktree
  或项目仓库；编排器作用域（orchestrator）没有工作区，不渲染。
- 显示条件：`vcs === "git"` 且 `dirtyFiles > 0`；否则返回 `null` 不占位。
- `dirtyFiles` 按 Git 口径统计（含未跟踪文件）；增删行数（`+X` / `−Y`）**不含**二进制、
  超大文件与符号链接（与 git-capsule 一致）。若需要未跟踪文件的行数，可另行在 Bridge
  里用 `$.workspace.gitSummary(scope, { includeUntracked: true })` 获取。
- 数据变化（回合结束、切线程/项目）由 `state.use` 订阅自动刷新，无需手动轮询。

## 限制

- 非 git 项目：不渲染（不占位）。
- 无未提交变更：不渲染（不占位）。
- `Review` 需要 Bridge 权限与当前线程可分叉：当前线程无会话历史、线程忙、或宿主未
  挂载分叉控制器时，`$.session.fork` 会失败，此时仅弹出错误提示，不影响主上下文。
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
