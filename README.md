# harness-mods-marketplace

Harness Mods 的示例仓库，用来验证「从 GitHub 安装 Mod」的完整链路。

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
harness mods install postdare/harness-mods-marketplace#mods/git-capsule
```

- `#<子目录>` 指定仓库里的 Mod 目录；省略时要求仓库根目录本身就是一个 Mod。
- 可加 `@<分支|标签|commit>` 固定版本，例如 `...#mods/git-capsule@v1.0.0`。
- 安装固定到解析后的 commit，不会自动跟随分支更新；升级用 `harness mods update`。
- 安装只做下载与离线校验，**不授予信任、不启用、不执行仓库里的任何代码**。

安装完成后：

1. 打开 **设置 → 扩展**。
2. 找到该 Mod，点击 **检查并信任**，逐项确认权限与 SHA-256 指纹。
3. 点击 **启用**。

`uiEntry` 是同源页面代码，不是沙箱；`apiVersion: 3` 中间件在启用后能拦截工具调用、改写提示词并访问你授予的能力。授信前请读一遍 `mod.json` 与入口源码。

## 收录的 Mod

| 目录 | Mod ID | 说明 |
|---|---|---|
| [`mods/git-capsule`](mods/git-capsule) | `example/git-capsule` | 在输入框上方以紧凑胶囊显示仓库、分支与增删行数 |

`mods/git-capsule/README.md` 里的「加载」一节是按 harness 主仓库内的路径写的（`examples/mods/git-capsule`）；从本仓库安装时走上面的 `harness mods install` 即可，无需手动加载目录。

## 仓库约定

- 一个目录一个 Mod，`mod.json` 的 `id` 全局唯一。
- 不提交构建产物、不提交 `node_modules`；Mod 不需要构建即可安装。
- 仓库内不得包含任何凭据、令牌或私有地址。
