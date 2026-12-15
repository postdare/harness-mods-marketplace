# 上下文用量（`postdare/context-usage`）

输入框右下角的「上下文用量」指示器，按 assistant-ui `ComposerContext` 的结构与行为实现，但视觉用 harness token 融入 harness UI：

- **触发器是一个纯圆环**（无按钮背景/边框/投影）：外圈 track（`var(--border-strong)`）+ 前景 arc（`var(--accent)`），`stroke-dashoffset` 随 `(System + Tools + Messages) / maxTokens` 填充；**悬停无任何底色**（纯圆环，无灰底），键盘聚焦仅用极细中性环（`--border-strong`）提示，无 accent 蓝环——点击/悬停后圆环周围无灰底、无蓝底。
- **面板在 hover / 键盘 focus 时打开**（点击也可打开，不冲突），内容：header「上下文用量」+ 大百分比 → System/Tools/Messages 三段堆叠条（固定 `--panel-accent` 递增透明度，宽度按各段占总窗口比例）→ 分段明细（圆点 + 标签 + k 数值）→ 分隔线 → Total 行（`Total 74k / 200k`）。
- **超过 85%**（含）进入告警态：ring arc、header 百分比、Total 数字变红（`--panel-bad`）。
- 数值以 **k** 显示（`12k` / `8k` / `54k` / `74k` / `200k`；`<1k` 原样）。

作为 `composer.action` 贡献点挂在输入框右下角（模型选择后、发送按钮之前），以只读状态 chip 渲染，不改动任何会话或项目数据。

- 贡献点：`composer.action`（`contributes` 声明，`kind: "status"`）
- 风险：**低**（纯声明式 UI，无权限）
- 权限：无（`permissions: []`）
- 数据来源：宿主只读端点，与内置 ThreadPanel 同源；Mod 不调用任何写接口。
  - `thread` 作用域：`GET /thread/:id/context` → `{ contextUsage }`
  - `project` / `orchestrator` 作用域：`GET /orchestrator/context?project=<projectId>` → `{ contextUsage: ContextUsage | null }`（`chip` 契约 `projectId` 带 `project` 参数；无编排器会话时返回 `null`，按钮只显圆环、面板显 `—`）。宿主把编排器作用域（无活动线程）呈现为 `{kind:"project"}`，故 `project` 作用域也映射到编排器端点
  - 无 `scope` / 其他作用域：渲染 `null`

## 安装

```sh
harness mods install postdare/harness-mods-marketplace#mods/context-usage
```

安装后按根 README 的流程在 **设置 → 扩展** 中「检查并信任」、确认权限与指纹，再点击「启用」。

## 权限审阅要点

- `mod.json` 的 `permissions` 为 `[]`：不拦截工具、不访问存储、不执行进程、不发网络请求。
- `contributes` 只声明 `composer.action` 状态 chip（`kind: "status"`），无 `action` 处理器，因此**不需要 bridge 入口**；`ui.js` 是同源页面代码（非沙箱），直接 `fetch("/thread/<id>/context")` 读本线程上下文，路径由宿主提供，无外部网络、无凭据、无私有地址。
- 与内置「上下文用量」行（`ContextMeter`）并存是预期行为：内置行仍在。若不想重复，可在 **上下文用量** 设置里关闭内置行；本 Mod 不负责隐藏内置。

## 实现说明

- 数据契约：`thread` 作用域读线程级 `/thread/:id/context`；`project` / `orchestrator` 作用域读 `/orchestrator/context?project=<projectId>`（`chip` 契约 `projectId`，无则省略参数）；无 `scope` / 其他作用域渲染 `null`。编排器无会话时返回 `{ contextUsage: null }`，按钮只显圆环（0%），面板显 `—`。
- 触发器形态：**纯正圆环**（SVG `viewBox 0 0 16 16`，`r=6`，背景环 `var(--border-strong)` + 进度环 `var(--accent)`，`strokeDasharray/offset` 由 `ringGeometry(percent)` 计算），无文字、无按钮背景/边框/投影；按钮宽高一致（22px）+ `borderRadius: 50%` 保证正圆、`appearance: none` 去掉原生按钮 chrome——任何状态下**无方形或圆形底色**；数字放入 `aria-label` / `title`（如 `182k / 200k`）便于识别与无障碍。**hover/focus 均不应用任何底色**（无 `--ghost-hover` 灰底），仅键盘聚焦用中性细环（`--border-strong`，圆形跟随，不用 accent 蓝环）。
- 打开方式：**hover / 键盘 focus**（wrapper `onMouseEnter/onMouseLeave` + 按钮 `onFocus/onBlur`，移出用 140ms 延迟便于指针移到面板；点击也可打开）。面板打开期间点外部 / 滚动 / 缩放关闭（`pointerdown` / `scroll` / `resize`）。
- 面板定位：**打开时定位一次 + 布局变化轻量重算，无逐帧跟踪**。打开瞬间按按钮 `getBoundingClientRect()` 计算锚点（`bottom` 对齐按钮 `top`、向上 8px 间隙、水平按按钮左缘并 clamp 到视口 `8..innerWidth-width-8`）；此后**不用 `requestAnimationFrame` 逐帧重读按钮矩形**——雾湖的 canvas 动画 / `backdrop-filter` 重绘会让按钮矩形出现亚像素抖动，逐帧 `setAnchor` 会让 React 每帧重渲染、composer（含昂贵 `backdrop-filter`）反复重绘，导致视觉抖动、主线程被占用、点击被吞（"点击无法响应"）。改为 `ResizeObserver` 观察按钮及其有限深度祖先容器（composer 布局）：只在尺寸**实际变化**时触发（不随 paint 逐帧），回调节流到一次 rAF，且重算结果与当前锚点差 **< 2px 不更新**——亚像素抖动不触发重渲染，雾湖下不抖动、点击正常；编排器作用域数据加载导致 composer 高度变化时，观察的祖先尺寸变化 → 触发重算，`position:fixed` 面板仍贴住圆环；关闭 / 卸载时断开观察者、取消节流 rAF，无泄漏。线程作用域布局稳定，面板本就正常。
- 面板样式：harness popover——`var(--surface-popover)` 背景、`1px var(--border)` 边框、`var(--radius-panel)` 圆角、`var(--shadow-popover)` 投影、`var(--cds-fs-caption)` 字号、`tabular-nums` 数字；明暗主题自动跟随（token 双套）。
- 三段归纳（纯函数 `groupCategories`）：`System` = `System prompt`；`Tools` = `Tool definitions` + `Tool calls` + `Tool results`；`Messages` = `User messages` + `Assistant messages` + `Assistant thinking`。`free` / `buffer` / `deferred` 行不计入。categories 为空时三段显示 `—`，面板退化为只显 `Total`。
- 读数模型（纯函数 `usageView`）：圆环/堆叠条/Total 的「已用」取三段合计（与 assistant-ui 一致），无分类数据时回退宿主 `usedTokens`；percent = `sum / maxTokens`（无窗口 → 0）；`critical` = `percent ≥ 85`。
- 数字格式化（纯函数 `formatTokens`）：`<1000` 原样、`≥1000` 用 `k`（如 `12k`）、`≥1M` 用 `M`（如 `1M`），保留一位小数。
- 刷新策略：**不做高频轮询**。挂载时取一次让按钮显示真实数字；每次打开面板（hover / focus / 点击）再取一次。失败 / 无数据时按钮只显圆环（无进度），面板显示 `—`。
- 雾湖（mist-lake）可见性：纯圆环 `arc=--accent` / `track=--border-strong` 在雾湖浅色上保持可见；面板自身用不透明 `--surface-popover`；hover/focus 不出现任何底色（纯圆环），不遮挡雾湖，也未回退成实色卡片。
- 样式：纯 CSS（内联 `style`），颜色全部取主题 token（`var(--accent)`、`var(--panel-accent)`、`var(--panel-bad)`、`var(--surface-popover)`、`var(--surface-*)`、`var(--border-*)`、`var(--text-*)`、`var(--radius-panel)`、`var(--shadow-popover)`、`var(--cds-fs-caption/footnote)`），明暗主题自动跟随，不依赖外部资源、不引入网络。触发器不再使用 `--ghost-hover`。
- `mod.json` 的 `id` 使用仓库约定的 `postdare/` 前缀（见 `mods/chat-bg-lines/mod.json`），声明 `contributes.composer.action`、`permissions: []`。

## 测试

```sh
cd mods/context-usage && node --test
```

用 `node:test` + fake React（`createElement` 构建元素树；一个**有状态 mini renderer** 驱动 hover / focus 事件以断言面板打开；`usage` 通过可选 prop 注入）断言：渲染器提供 `chips["ctx-usage"]`、非可渲染作用域（无 `scope` / 其他）渲染 `null`、`project` / `orchestrator` 作用域渲染圆环按钮、`contextEndpoint` 端点选择正确、触发器为**纯圆环**（无背景/边框/投影）、hover / focus 打开面板且面板含 header「上下文用量」、三段堆叠条（`--panel-accent` 递增透明度、宽度按比例）与三段明细（k 显示）、Total 行（`182k / 200k`）、**85% 阈值变红**（ring / 百分比 / Total）、**锚定机制**（打开时定位一次、无逐帧 RAF 循环、`ResizeObserver` 观察按钮及容器、布局变化超阈值才重算、亚像素抖动不触发重渲染、关闭时断开观察者）、`ringGeometry` / `groupCategories` / `formatTokens` / `isCritical` / `usageView` / `SEGMENT_TINTS` 边界正确。
