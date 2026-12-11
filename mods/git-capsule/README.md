# 安装 Git 胶囊

Git 胶囊使用 `apiVersion: 3`，以 26px 高的紧凑胶囊在输入框上方靠右显示托管平台图标、仓库名、分支和绿色新增、红色删除行数。点击仓库或分支打开对应远端页面，点击增删统计打开 Diff。GitHub 和 Gitee 图标使用 [Simple Icons](https://simpleicons.org/) 的 CC0 SVG，云效图标使用用户提供的 SVG；图标随 Mod 内联，显示时不请求外站图片。增删统计与变更面板一致，包含未跟踪文本文件，但不会修改 Git 索引。

## 加载

1. 在仓库根目录运行校验。

   ```bash
   node --experimental-strip-types bin/mods-validate.mjs examples/mods/git-capsule
   ```

2. 打开 **设置 → 扩展**。
3. 在 **加载本地扩展目录** 中填写 `examples/mods/git-capsule` 的绝对路径。
4. 打开 **Git 胶囊 → 检查并信任**，检查 `process`、`session.read`、`command.invoke` 和 `ui` 权限。
5. 将 **输入框上方** 切换为 **Git 胶囊**。选择后扩展自动启用。
6. 确认胶囊显示正确后，在扩展列表停用旧的 **当前分支** Mod。无需删除旧 Mod。

`uiEntry` 是同源页面代码，不是沙箱。授信前请检查 `mod.json`、`mod.mjs` 和 `ui.js`，并只选择你审阅过的代码。

选择用户范围后，胶囊适用于各项目。选择项目范围后，胶囊仅替换该项目的输入框上方区域。原有扩展目录无需删除。

## 使用

- 点击仓库图标或名称，打开远端仓库首页。`github.com` 显示 GitHub 图标，`codeup.aliyun.com` 显示云效图标，`gitee.com` 显示 Gitee 图标，其他仓库显示通用图标。云效仅显示仓库名，省略组织 ID 和分组前缀；链接仍使用完整地址。
- 点击分支名，打开远端分支页面。未知托管平台、云效和 Gitee 打开仓库首页。没有远端或处于 Detached HEAD 时，分支仅显示为文字。
- 点击红绿增删统计，打开当前会话的未提交 Diff。没有增删行时显示 `+0 −0`。
- 悬停分支可查看完整分支名、工作目录及 Git 状态；悬停增删统计可查看变更文件数、上游和统计范围。

未跟踪文本文件的新增行也计入统计，效果等同于查看 `git add -N .` 后的 Diff，但 Mod 不会执行 `git add -N`，也不会修改用户索引。未跟踪二进制文件、二进制改动、超大文件和符号链接不计入行数。读取上游状态不执行 `git fetch`。

打开会话、切换项目或线程、回合结束、写文件工具完成、重新连接，以及回到浏览器窗口时，胶囊刷新状态。刷新采用事件触发，没有周期轮询。短时间内的连续事件合并为一次刷新。

线程数据通过 `$.session.cwd(scope)` 定位。Git 命令使用 `git -C <会话工作目录>`，读取该线程实际使用的目录。Bridge 中同一作用域的并发读取共用一次请求。

## 统计范围

增删行数来自 `git diff --no-ext-diff --no-textconv --numstat -z HEAD --`，包含已暂存和未暂存的受跟踪文件，不重复累计。尚无提交时，胶囊改为统计暂存区。未跟踪文件计入变更文件数，其行数不计入增删统计。二进制文件也不计入增删行数。

远端优先使用当前分支跟踪的远端，其次使用 `origin`。浏览器只收到不含凭据的 HTTPS 或 HTTP 页面地址。

首次检测完成前隐藏胶囊，确认是 Git 仓库后再显示。非 Git 目录和全局编排器隐藏胶囊。读取失败时清除旧数据并显示重试入口。胶囊按所在容器的宽度缩短仓库名，长分支名截断显示，完整信息保留在悬停提示中。

## 验证

服务端测试使用真实临时 Git 仓库。

```bash
bash scripts/run-isolated-tests.sh node --experimental-strip-types --test test/mods-git-capsule.test.mjs
```

浏览器测试将这个 Mod 的 `ui.js` 交给真实加载器，在真实 Composer 上检查主题、窄屏、Diff、切换作用域、重试、停用和安全模式。

```bash
cd ui
node --experimental-strip-types --test --test-concurrency=1 test/git-capsule.test.mjs
```

如需在隔离 HOME 下运行浏览器测试，在调用隔离脚本前将 `PLAYWRIGHT_BROWSERS_PATH` 指向已安装的浏览器目录。
