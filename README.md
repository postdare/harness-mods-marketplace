# harness-mods-marketplace

Harness Mods 的官方示例仓库。收录独立的 Mod 示例，供 `harness mods install` 直接安装。

每个 Mod 是仓库里的一个独立目录，包含 `mod.json` 与入口文件。目录结构即安装单元：

```text
mods/<mod-name>/
├─ mod.json      # 清单包含 id、name、version 和 bridge、ui 入口
├─ mod.mjs       # Bridge 中间件入口（单文件、零 import、零依赖）
├─ ui.js         # 可选的浏览器侧入口
└─ README.md     # 该 Mod 的说明与权限审阅要点
```

## 安装

```sh
harness mods install postdare/harness-mods-marketplace#mods/<目录名>
```

例如 `...#mods/git-capsule`。省略 `#<子目录>` 时要求仓库根目录本身就是一个 Mod，本仓库不是，所以必须带子路径。

- 可加 `@<分支|标签|commit>` 固定版本，例如 `...#mods/git-capsule@v1.0.0`。
- 安装固定到解析后的 commit，不会自动跟随分支更新；升级用 `harness mods update`。
- 安装只做下载与离线校验，**不授予信任、不启用、不执行仓库里的任何代码**。

安装完成后：

1. 打开 **设置 → 扩展**。
2. 找到该 Mod，点击 **检查并信任**，逐项确认权限与 SHA-256 指纹。
3. 点击 **启用**。

`ui` 是同源页面代码，不是沙箱；Bridge 中间件在启用后能拦截工具调用、改写提示词并访问你授予的能力。授信前请读一遍 `mod.json` 与入口源码。

## 收录的 Mod

「风险」一列按 `mod.json` 声明的高危权限划分：**高** 表示能执行外部进程、发起网络请求或写入会话，**低** 表示只有只读观测与声明式 UI。

| 目录 | Mod ID | 类型 | 风险 | 说明 |
|---|---|---|---|---|
| [`mods/answer`](mods/answer) | `postdare/answer` | Bridge | **高**（`model.complete`、`threads.write`、`ask`） | `/postdare/answer:answer` 抽取上一条助手回复中的问题，逐条作答后发回会话。 |
| [`mods/todo`](mods/todo) | `postdare/todo` | Bridge + UI | 中 | ⌘K「待办」分类内查看、新建、完成和恢复待办，模型可按需只读查询当前项目的清单。 |
| [`mods/token-saver`](mods/token-saver) | `postdare/token-saver` | Bridge + UI | 中 | 精简请求中的工具文本，保留历史原文，资源面板显示压缩统计与策略。需要支持 tool.context 的 Harness。 |
| [`mods/context-usage`](mods/context-usage) | `postdare/context-usage` | UI | 低 | 输入框右下角的上下文用量**纯圆环**触发器：hover / 键盘 focus 打开面板（点击也可打开），展示 System/Tools/Messages 三段堆叠条与明细、Total/上限（k 单位）；超过 85% 变红；harness token 样式融入；支持 thread 与 orchestrator（project 作用域也映射编排器端点）作用域 |
| [`mods/mist-lake`](mods/mist-lake) | `postdare/mist-lake` | UI | 低 | 工作区背景：canvas 绘制的雾湖全景，明暗主题跟随 |
| [`mods/claude-tone`](mods/claude-tone) | `postdare/claude-tone` | UI | 低 | 工作区 Claude 风格配色：白色主区、浅灰侧栏与淡蜜桃消息，深色暖炭灰；明暗主题跟随，不拦截输入 |
| [`mods/verify-before-stop`](mods/verify-before-stop) | `postdare/verify-before-stop` | Bridge | 低 | 回合结束前强制验证的门禁 |
| [`mods/swarm-board`](mods/swarm-board) | `postdare/swarm-board` | Bridge + UI | 低 | 顶栏按钮 + 依赖图看板，只读观测：侧录 workflow 工具返回成镜像，点开看成员依赖、状态着色与流动、等待验收关卡 |
| [`mods/git-capsule`](mods/git-capsule) | `postdare/git-capsule` | UI | 低（`workspace.git`） | 输入框上方的仓库、分支与增删行数胶囊 |
| [`mods/changes-bar`](mods/changes-bar) | `postdare/changes-bar` | Bridge + UI | **高**（`session.write`、`threads.write`、`command.invoke`） | 复刻 Cursor 的变更条，挂在每条助手消息结尾：显示该回合净增的未提交文件数与增删行数，左侧点开 uncommitted diff，右侧 Review 创建独立评审线程并发送评审提示词（仅线程作用域） |
| [`mods/advisor`](mods/advisor) | `postdare/advisor` | Bridge + UI | **高**（`session.write`、`model.complete`、`workspace.read`） | 本地重复调用提醒，可开启第二模型复核 |
| [`mods/open-artifacts-bridge`](mods/open-artifacts-bridge) | `postdare/open-artifacts-bridge` | Bridge + UI | **高**（`process`、`network`） | 作品卡片、右侧实时预览与批注回传 |
| [`mods/dev-services`](mods/dev-services) | `postdare/dev-services` | Bridge + UI | **高**（`process`） | 预览 npm 脚本，执行一次或启动常驻服务 |
| [`mods/workspace-doctor`](mods/workspace-doctor) | `postdare/workspace-doctor` | Bridge + UI | **高**（`process`） | 检查 Node、依赖、Git 和环境变量缺项 |
| [`mods/log-lens`](mods/log-lens) | `postdare/log-lens` | Bridge + UI | **高**（`process`） | 按级别和关键词筛选项目日志 |
| [`mods/prompt-control`](mods/prompt-control) | `postdare/prompt-control` | Bridge + UI | **高**（`prompt.core`、`prompt.empty`、`model.complete`） | Prompt Lab · 项目方案、真实回合采集与文本 A/B 对照 |

多数 Mod 目录里的 README 仍按 harness 主仓库内的路径写（`examples/mods/<名称>`）；从本仓库安装时走上面的 `harness mods install` 即可，无需手动加载目录。`mods/swarm-board` 的 README 已按本仓库的安装方式写。

## 开发工具验收

启用后，在资源工作区的新标签页选择开发服务、环境体检或日志查看。三个入口独立安装，使用当前项目根目录。只在可信项目运行 npm 脚本。

从 Marketplace 根目录运行，要求同级 Harness 已安装依赖并构建 UI，且已安装 Playwright Chromium。

```sh
PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/Library/Caches/ms-playwright}" \
  bash ../harness/scripts/run-isolated-tests.sh node --test --test-concurrency=1 test/*.test.mjs
```

## 仓库约定

- 一个目录一个 Mod，`mod.json` 的 `id` 全局唯一。
- 不提交构建产物、不提交 `node_modules`；Mod 不需要构建即可安装。
- 仓库内不得包含任何凭据、令牌或私有地址。
