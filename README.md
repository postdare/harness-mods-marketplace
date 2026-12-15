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
| [`mods/chat-bg-lines`](mods/chat-bg-lines) | `postdare/chat-bg-lines` | UI | 低 | 全局装饰：纯 CSS 网格线加淡光晕，跟随主题 |
| [`mods/context-usage`](mods/context-usage) | `postdare/context-usage` | UI | 低 | 输入框右下角的上下文用量**纯圆环**触发器：hover / 键盘 focus 打开面板（点击也可打开），展示 System/Tools/Messages 三段堆叠条与明细、Total/上限（k 单位）；超过 85% 变红；harness token 样式融入；支持 thread 与 orchestrator（project 作用域也映射编排器端点）作用域 |
| [`mods/mist-lake`](mods/mist-lake) | `postdare/mist-lake` | UI | 低 | 工作区背景：canvas 绘制的雾湖全景，明暗主题跟随 |
| [`mods/repeat-guard`](mods/repeat-guard) | `postdare/repeat-guard` | Bridge | 低 | 连续重复工具调用时追加提醒 |
| [`mods/turn-statistics`](mods/turn-statistics) | `postdare/turn-statistics` | Bridge | 低 | 回合统计，以状态条投影到输入框上方 |
| [`mods/verify-before-stop`](mods/verify-before-stop) | `postdare/verify-before-stop` | Bridge | 低 | 回合结束前强制验证的门禁 |
| [`mods/git-capsule`](mods/git-capsule) | `postdare/git-capsule` | Bridge + UI | **高**（`process`） | 输入框上方的仓库、分支与增删行数胶囊 |
| [`mods/advisor`](mods/advisor) | `postdare/advisor` | Bridge + UI | **高**（`session.write`、`model.complete`、`workspace.read`） | 回合结束前由第二个模型复核答案 |
| [`mods/open-artifacts-bridge`](mods/open-artifacts-bridge) | `postdare/open-artifacts-bridge` | Bridge + UI | **高**（`process`、`network`） | 作品卡片、右侧实时预览与批注回传 |
| [`mods/dev-services`](mods/dev-services) | `postdare/dev-services` | Bridge + UI | **高**（`process`） | 管理 npm 常驻服务，查看状态和最近输出 |
| [`mods/quick-actions`](mods/quick-actions) | `postdare/quick-actions` | Bridge + UI | **高**（`process`） | 预览并运行项目 npm 脚本 |
| [`mods/workspace-doctor`](mods/workspace-doctor) | `postdare/workspace-doctor` | Bridge + UI | **高**（`process`） | 检查 Node、依赖、Git 和环境变量缺项 |
| [`mods/log-lens`](mods/log-lens) | `postdare/log-lens` | Bridge + UI | **高**（`process`） | 按级别和关键词筛选项目日志 |
| [`mods/prompt-control`](mods/prompt-control) | `postdare/prompt-control` | Bridge + UI | **高**（`prompt.core`、`prompt.empty`、`model.complete`） | Prompt Lab · 项目方案、真实回合采集与文本 A/B 对照 |

各 Mod 目录里的 README 是按 harness 主仓库内的路径写的（`examples/mods/<名称>`）；从本仓库安装时走上面的 `harness mods install` 即可，无需手动加载目录。

## 开发工具验收

启用后，在资源工作区的新标签页选择开发服务、快捷操作、环境体检或日志查看。四个入口独立安装，使用当前项目根目录。只在可信项目运行 npm 脚本。

从 Marketplace 根目录运行，要求同级 Harness 已安装依赖并构建 UI，且已安装 Playwright Chromium。

```sh
PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/Library/Caches/ms-playwright}" \
  bash ../harness/scripts/run-isolated-tests.sh node --test --test-concurrency=1 test/*.test.mjs
```

## 仓库约定

- 一个目录一个 Mod，`mod.json` 的 `id` 全局唯一。
- 不提交构建产物、不提交 `node_modules`；Mod 不需要构建即可安装。
- 仓库内不得包含任何凭据、令牌或私有地址。
