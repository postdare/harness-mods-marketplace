# Workflow 运行看板（`postdare/swarm-board`，原型）

顶栏的一个**追加**入口：`contributes["toolbar.action"]` 里带 `view` 的条目，由浏览器入口
`chips.boardTrigger` 自己画一个 32px 图标按钮（内置「工作区概览」保持原样，两个按钮并排）。
按钮点开是原生 Popover 面板，里面是成员的 SVG 依赖图（节点 = 成员 + 角色 + 状态 + 尝试 /
重派次数，边 = `dependsOn`），按状态着色，运行中/等待验收有脉冲与流动虚线，等待验收的关卡
（`decide_workflow`）单独画成会脉冲的节点。

## 入口与可见性

- 入口是**追加点**，不替换任何 Slot：`slots` 为空，`contributes["toolbar.action"]` 一条
  `{ id: "board", label: "Workflow 看板", view: "boardTrigger" }`，`createMod` 返回
  `{ chips: { boardTrigger: BoardTrigger } }`。宿主负责位置、`order`、模块加载与 `ModBoundary`
  错误隔离；按钮的尺寸、图标、hover/打开态、`aria-*` 归本组件。
- **可见性与几何**（宿主目前没有「可隐藏的追加点」能力，评估文档 §3.2 的已知取舍）：
  按钮组件挂载期间常驻订阅一次 `mirror` 存储（`emitInitial` 初值 + revision 推送）。镜像还
  没读到、或没有任何 workflow 条目时，组件渲染一个**同尺寸的不可见占位**（32×32、
  `visibility: hidden`、`pointer-events: none`、`aria-hidden`）——视觉上没有这个按钮，但
  顶栏几何不变，内置「工作区概览」不会被推来推去。有 workflow 时换成真按钮、清空时回到占位，
  来回替换的宽度严格一致（32px，与宿主 `MOD_POINT_PLACEHOLDER_SIZE` 相同）。
- 为什么选「保留占位」而不是空镜像就移除：移除会让顶栏在镜像更新（推送）时重新排版、把左
  边的内置按钮推一格；保留占位则只在面板整块重挂时变一次（而且那是 Mod 清单到达的时刻，
  与本组件无关）。代价是空镜像时顶栏右侧仍有一个 32px 的不可见空位。
- 代价（相对「关着不订阅」）：按钮在数据到达前会挂载并订阅一次 storage，之后每次镜像更新
  会触发一次推送重读；宿主对同一 `(ref, project, key)` 的多个订阅者共享一次读取。
  **看板内容仍然只在 popover 打开时挂载**，关闭即卸载。
- 之前那一版是 `slots: ["workspace.overview"]`（替换内置「工作区概览」）；现在内置按钮回来了，
  本 Mod 的按钮排在它右侧。

## 模块结构

| 文件 | 作用 |
| --- | --- |
| `mod.json` | `bridge` + `ui`、`contributes["toolbar.action"]`、权限 3 项；没有 `slots` |
| `mod.mjs` | Bridge 入口：只做观测镜像。`tool.result` 侧录四个 workflow 工具的返回 → 归一 → 归并进 `$.storage`（key `mirror`） |
| `ui.js` | 浏览器入口：`createMod({ React, storage })` → `{ chips: { boardTrigger } }`。按钮 + popover + 看板（订阅、归类、布局、SVG） |
| `test/swarm-board.test.mjs` | 39 个用例：解析、归并、预算、Bridge 接线、订阅、归类、自适应布局、追加点按钮与 popover 开关、定位计算 |

## 数据流

```
编排器调用 spawn_workflow / get_workflow / decide_workflow / cancel_workflow
        │  tool.result（outputText 是 JSON）
        ▼
mod.mjs  parseWorkflowObservation → mergeObservation（状态、attempt、retryLog、threads）
        │  $.host.introspect 取成员线程 state（5 秒节流，只存成员线程）
        ▼
$.storage（ref × 项目 桶，key "mirror"，≤24 KiB）── mod-storage 推送（只带 revision）
        │
        ▼
ui.js    按钮组件订阅一次：(1) 有没有 workflow 决定按钮显示；(2) 点开时把镜像直接喂给看板
         → 按 revision 重读 → 归类 → 布局 → SVG
```

- Bridge `$.storage` 与浏览器 `host.storage` 是同一个桶（ref = `id@sha256(目录)前 24 位`，与内容
  指纹无关；两边都按项目隔离）。
- 只接受更高 revision 的条目：重连重放、重复推送、旧 GET 都不会把界面拉回旧状态。
- 多 workflow：镜像最多跟 6 个；>1 个时面板里有切换条（`shortId · 状态`，活跃在前、最近观测在前）。
- 过期：`STALE_WINDOW_MS` 90 秒 → 新鲜度标签转 warn + 说明「镜像已 X 未更新（最后来源 tool · callId）」；
  `TOOL_ERROR_TTL_MS` 10 分钟显示最近一次 workflow 工具报错。
- 只读：不派发、不验收、不重派、不取消、不向线程发消息。

## 触发按钮与 popover

- 按钮：`aria-label="Workflow 看板"`、`title`、`aria-haspopup="dialog"`、`aria-expanded`、
  `aria-controls`、`popoverTarget`（原生 invoker）。32px 方形、圆角 6px，图标 16px 画布 / 1.3 笔画
  （与内置「工作区概览」同一条线宽），画成迷你依赖图（两个上游汇到一个下游）；hover 用
  `--ghost-hover`，打开态用 `--ghost-selected`。
- 面板：`popover="auto"` 的原生 Popover，位于浏览器顶层，不受祖先 `overflow` / `transform` 影响
  （没有 `createPortal`，宿主也不提供 ReactDOM）。`role="dialog"`、`tabIndex=-1`，打开后焦点移入；
  面板内 Escape `preventDefault + stopPropagation` 只关自己并把焦点还给按钮（不冒泡去触发宿主的
  「返回列表」）；点外部/再点按钮交给原生 light-dismiss，`onToggle` 同步 `open`。
- 定位 `placeOverlay(anchorRect, viewportW, viewportH, measuredHeight)`（纯函数）：宽度
  `min(460, 视口宽 - 16)`，左右 clamp，默认贴按钮下方 6px，下方放不下就上移，高度上限
  `视口高 - 16` 且面板内部滚动；窗口 `resize`、祖先滚动（capture）与面板 `ResizeObserver`
  都会重新定位，卸载时清理。

## 面板上有什么（精简后）

扫一眼就能读完，不再铺段落：

| 位置 | 内容 |
| --- | --- |
| 头部一行 | 标题「Workflow 运行看板」+ 状态徽章（运行中 / 等待验收 / 阻塞 / 已完成 / 已取消）+ 右侧极简新鲜度（`46 秒前`，超过 90 秒才变成 `…前 · 陈旧` 并转 warn）。来源工具与 callId **只在 `title`** 悬停提示里 |
| 目标一行 | `目标：<截断到 46 字>`；wf id、kind、完整目标只在 `title` 里 |
| 依赖图 | 节点两行 + 状态行（`已完成` / `运行中 3 分 2 秒` / `等 probe` / `重派 1`），状态着色、脉冲/流动虚线、验收关卡 |
| 图例 | 一行小字，**只列当前流程出现过的状态**；少于两种就不画 |
| 要点 | 只留要人动手的：失败原因、久无活动、等待验收停滞、阻塞、线程与镜像不一致、重派、镜像陈旧、工具报错、未观测到成员计划。每条**一行**（太长省略），全文在 `title` 里；没有就整块不显示 |
| 多 workflow | 超过一个时才有切换条（`shortId · 状态`） |

不再出现：`最近变更：…` 整段、`修订 rN`、`并发上限 / 成员超时`、`本次来源 tool · callId`、
`镜像更新 … · 来源 …` 常驻文案、`wf-… · swarm · <整段 objective>`、六种状态的全量图例。

## 状态与阈值

| 成员状态 | 图上表现 |
| --- | --- |
| `pending` 且依赖未全 done | 「等依赖」虚线灰框，第三行写等谁 |
| `pending` 且依赖已 done | 「待派发」 |
| `running` / `dispatching` | `--accent` 描边 + 脉冲光晕，边流动；第三行写已运行时长 |
| `done` | `--status-ok` |
| `failed` | `--status-bad`，要点里带 `error` 原文 |
| `effectiveStatus` cancelling/cancelled | 虚线灰框「取消中 / 已取消」 |
| 验收关卡 `awaiting-decision` | `--status-warn` + 脉冲，「已等待 X」；超过 2 分钟变「已停滞 X」 |
| 验收关卡 `blocked` / `completed` / `cancelled` | bad / ok / 灰 |

`STALE_WINDOW_MS` 90 秒、`AWAITING_DECISION_WARN_MS` 2 分钟、`INACTIVE_WARN_MS` 10 分钟
（久无活动，文案写明「不等于回合已停止」）、`TOOL_ERROR_TTL_MS` 10 分钟。

## 自适应布局（窄 popover 不裁切）

popover 宽度最多 460，所以图默认走**纵向分层**：同一层横排、按可用宽决定每行几列、装不下换行，
整张图始终落在容器宽度内（`layoutGraph` 按 `containerWidth` 选方向；横向分层只在 `容器宽 ≥ 自然宽`，
例如只有两层的图在 436px 里仍横排）。节点宽度守住可读下限（≥104px，极窄 72），文字按节点宽度
截断。`ResizeObserver` 监听卡片宽度，窗口/面板尺寸一变就重排，不需要重新打开。

## 装载

从 marketplace 安装（推荐）：

```sh
harness mods install postdare/harness-mods-marketplace#mods/swarm-board
```

安装只做下载与离线校验；装完在 **设置 → 扩展** 里点「检查并信任」（权限只有 `tool.result`、`host.read`、`storage`），再启用。不需要选槽位：追加点启用即生效，有 workflow 观测后顶栏内置「工作区概览」右侧出现看板按钮。

本地开发时也可以指目录：「设置 → 扩展 → 第三方扩展 → 添加扩展 → 本地目录」选本目录（marketplace 仓库里的 `mods/swarm-board`），改完文件重新信任即可；不需要先装到 `~/.harness/mods`。

## 验证

用同级的 harness 主仓库 CLI 校验本目录（默认 `../harness`，可覆盖 `HARNESS`）：

```bash
MOD=mods/swarm-board
HARNESS=${HARNESS:-../harness}
node "$HARNESS/bin/harness.mjs" mods validate "$MOD"
node "$HARNESS/bin/harness.mjs" mods permissions "$MOD"
node "$HARNESS/bin/harness.mjs" mods test "$MOD"
```

真实浏览器验证（临时探针，隔离 HOME/state + 真实 Bridge + 重新构建的 `ui/dist` + Playwright
Chromium）：信任/启用/重载（不选槽位，`effective["workspace.overview"]` 仍是内置）→ 打开
`#/threads?project=…` → 顶栏**同时**出现内置「工作区概览」（32×32）与看板按钮（32×32，同一行、
右侧紧邻），镜像为空时看板按钮不出现；`PUT` 镜像后按钮出现（不刷新）；点开 popover（460）→ 图纵向
分层、4 个节点全在面板内；再 `PUT` blocked → 5 个节点（含验收关卡）+ 红框 + 失败原因；再 `PUT`
awaiting-decision → 关卡「已等待 X」+「重派 1」+ 2 处动效；430px 视口 popover 收到 414（左 8、右 422）、
图 376、无裁切；Escape 关闭；清空镜像后按钮消失、内置概览始终在；控制台 0 error。截图见
`~/.harness/artifacts/harness/swarm-board-{topbar,running,blocked,awaiting,narrow}.png`。

## 原型未解决项

- 中途装载（`spawn_workflow` 发生在启用之前）拿不到 `input.members`：「角色未观测」、无依赖边。
- Bridge 重启后镜像仍在 storage，但要有一次 workflow 工具调用才有新观测；界面会如实显示
  「镜像已 X 未更新」。
- 「久无活动」是镜像视角的近似（没有真实活动流水）。
- 按钮的「没有 workflow 就不显示」靠组件常驻订阅 + 同尺寸占位实现；若要「宿主层面不生成条目 /
  可诊断」，需要评估文档 §3.2 的 `ui.contribution` 可见性能力（这次没做）。
- 刷新时顶栏仍会有**一次**位置变化：Mod 清单（`/mods?project=`）到达、顶栏第一次知道多了一个
  条目那一刻，追加点从 0 宽变成 32px，左边的内置按钮随之左移一格（约 38px）。这与本 Mod 无关，
  任何 `toolbar.action` 条目都会如此；要彻底消除需要在首屏前就拿到清单（阻塞首屏或缓存清单），
  属于另一个决定。清单到达之后：模块加载、镜像读取、空镜像切换都不再位移。
- 追加点的按钮在宿主里只有 `projectId / scope / theme / host` 四个 prop，不区分「哪个顶栏」；
  讨论串页头的 `workspace.overview` Slot 用的是另一套机制，本 Mod 不会出现在那里。
