# harness-mods-marketplace

Harness Mods 的官方示例仓库。收录 harness 主仓库 `examples/mods/` 里的 8 个 Mod，供 `harness mods install` 直接安装。

每个 Mod 是仓库里的一个独立目录，包含 `mod.json` 与入口文件。目录结构即安装单元：

```text
mods/<mod-name>/
├─ mod.json      # 清单：apiVersion、id、version、permissions、entry / uiEntry
├─ mod.mjs       # apiVersion 3 的 Bridge 中间件入口（单文件、零 import、零依赖）
├─ ui.js         # 可选的浏览器侧入口（混合包）
└─ README.md     # 该 Mod 的说明与权限审阅要点
```

## 安装

```sh
harness mods install postdare/harness-mods-marketplace#mods/<目录名>
```

例如 `...#mods/token-weather`。省略 `#<子目录>` 时要求仓库根目录本身就是一个 Mod，本仓库不是，所以必须带子路径。

- 可加 `@<分支|标签|commit>` 固定版本，例如 `...#mods/git-capsule@v1.0.0`。
- 安装固定到解析后的 commit，不会自动跟随分支更新；升级用 `harness mods update`。
- 安装只做下载与离线校验，**不授予信任、不启用、不执行仓库里的任何代码**。

安装完成后：

1. 打开 **设置 → 扩展**。
2. 找到该 Mod，点击 **检查并信任**，逐项确认权限与 SHA-256 指纹。
3. 点击 **启用**。

`uiEntry` 是同源页面代码，不是沙箱；`apiVersion: 3` 中间件在启用后能拦截工具调用、改写提示词并访问你授予的能力。授信前请读一遍 `mod.json` 与入口源码。

## 收录的 Mod

「风险」一列按 `mod.json` 声明的高危权限划分：**高** 表示能执行外部进程、发起网络请求或写入会话，**低** 表示只有只读观测与声明式 UI。

| 目录 | Mod ID | 类型 | 风险 | 说明 |
|---|---|---|---|---|
| [`mods/chat-bg-lines`](mods/chat-bg-lines) | `example/chat-bg-lines` | v2 | 低 | 聊天背景：纯 CSS 网格线加淡光晕，跟随主题 |
| [`mods/branch-chip`](mods/branch-chip) | `example/branch-chip` | v2 | 低 | 输入框上方显示当前分支，点击打开远端 |
| [`mods/tool-ask`](mods/tool-ask) | `example/tool-ask-before-bash` | v3 | 低 | 执行 bash 前弹窗确认，可拒绝 |
| [`mods/repeat-guard`](mods/repeat-guard) | `example/repeat-guard` | v3 | 低 | 连续重复工具调用时追加提醒 |
| [`mods/turn-statistics`](mods/turn-statistics) | `example/turn-statistics` | v3 | 低 | 回合统计，以状态条投影到输入框上方 |
| [`mods/token-weather`](mods/token-weather) | `example/token-weather` | v3 | 低 | 单步 token 与缓存用量，右侧栏交互面板 |
| [`mods/prompt-cache-control`](mods/prompt-cache-control) | `example/prompt-cache-control` | v3 | 低 | 缓存命中与过期提示 |
| [`mods/verify-before-stop`](mods/verify-before-stop) | `example/verify-before-stop` | v3 | 低 | 回合结束前强制验证的门禁 |
| [`mods/git-capsule`](mods/git-capsule) | `example/git-capsule` | v3 | **高**（`process`） | 输入框上方的仓库、分支与增删行数胶囊 |
| [`mods/git-sidebar`](mods/git-sidebar) | `example/git-sidebar` | v3 | **高**（`process`、`session.write`） | 右侧栏 Git 面板 |
| [`mods/advisor`](mods/advisor) | `advisor` | v3 | **高**（`session.write`、`model.complete`、`workspace.read`） | 回合结束前由第二个模型复核答案 |
| [`mods/open-artifacts-bridge`](mods/open-artifacts-bridge) | `open-artifacts/bridge` | v3 | **高**（`process`、`network`） | 本机 Open Artifacts 与会话的桥接，**装后需改一处路径** |

两个 v2 视觉 Mod 与 `git-capsule` 都占用 `composer.above` 或 `chat.background` 这类 Slot，同一 Slot 同时只能启用一个。

`git-sidebar` 与 `prompt-cache-control` 只有清单与入口，没有 README，权限以 `mod.json` 为准。

各 Mod 目录里的 README 是按 harness 主仓库内的路径写的（`examples/mods/<名称>`）；从本仓库安装时走上面的 `harness mods install` 即可，无需手动加载目录。

## 仓库约定

- 一个目录一个 Mod，`mod.json` 的 `id` 全局唯一。
- 不提交构建产物、不提交 `node_modules`；Mod 不需要构建即可安装。
- 仓库内不得包含任何凭据、令牌或私有地址。
