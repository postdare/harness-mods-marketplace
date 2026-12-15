# 上下文用量（`postdare/context-usage`）

输入框右下角的「上下文用量」指示器：一个**圆环进度圈按钮**（无文字；圆环已用比例由 `usedTokens / maxTokens` 计算，悬停/聚焦 `title` 显示 `182k / 200k`），点击在按钮旁弹出面板，复刻 Claude 样式的上下文构成：顶部进度条，下面 `System / Tools / Messages` 三行分项，分隔线 + `Total 182k / 200k`。

作为 `composer.action` 贡献点挂在输入框右下角（模型选择后、发送按钮之前），以只读状态 chip 渲染，点击弹出浮层，不改动任何会话或项目数据。

- 贡献点：`composer.action`（`contributes` 声明，`kind: "status"`）
- 风险：**低**（纯声明式 UI，无权限）
- 权限：无（`permissions: []`）
- 数据来源：宿主只读端点，与内置 ThreadPanel 同源；Mod 不调用任何写接口。
  - `thread` 作用域：`GET /thread/:id/context` → `{ contextUsage }`
  - `orchestrator` 作用域：`GET /orchestrator/context?project=<projectId>` → `{ contextUsage: ContextUsage | null }`（`chip` 契约 `projectId` 带 `project` 参数；无编排器会话时返回 `null`，按钮只显圆环、面板显 `—`）
  - `project` / 其他作用域：渲染 `null`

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

- 数据契约：`thread` 作用域读线程级 `/thread/:id/context`；`orchestrator` 作用域读 `/orchestrator/context?project=<projectId>`（`chip` 契约 `projectId`，无则省略参数）；`project` / 其他作用域渲染 `null`。编排器无会话时返回 `{ contextUsage: null }`，按钮只显圆环（0%），面板显 `—`。
- 按钮形态：**圆环进度圈**（SVG `viewBox 0 0 16 16`，`r=6`，背景环 `var(--border-strong)` + 进度环 `var(--accent)`，`strokeDasharray/offset` 由 `ringGeometry(percent)` 计算），无文字；数字放入 `aria-label` / `title`（如 `182k / 200k`）便于识别与无障碍。
- 任意背景可见：按钮用不透明 `var(--surface-1)` 背景 + `var(--border-strong)` 边框 + 轻投影，避免在雾湖（mist-lake）等半透明 / 浅色 composer 背景下背景透出、降低对比；明暗主题均读。
- 分组归纳（纯函数 `groupCategories`）：`System` = `System prompt`；`Tools` = `Tool definitions` + `Tool calls` + `Tool results`；`Messages` = `User messages` + `Assistant messages` + `Assistant thinking`。`free` / `buffer` / `deferred` 行不计入三行。categories 为空时三行显示 `—`，面板退化为只显 `Total`。
- 数字格式化（纯函数 `formatTokens`）：`<1000` 原样、`≥1000` 用 `k`（如 `12k`）、`≥1M` 用 `M`（如 `1M`），保留一位小数。
- 刷新策略：**不做高频轮询**。挂载时取一次让按钮显示真实数字；每次点击打开再取一次（重开再取）。失败 / 无数据时按钮只显圆环（无进度），面板显示 `—`。
- 弹层交互：`position: fixed` 浮层，锚定按钮 `getBoundingClientRect`，点击按钮打开，点击面板外部或滚动 / 缩放时关闭（监听 `pointerdown` / `scroll` / `resize`，参考内置 `Usage.tsx` 的 `MetricsSummary` popover 模式）。
- 样式：纯 CSS（内联 `style`），颜色全部取主题 token（`var(--accent)`、`var(--surface-*)`、`var(--border-*)`、`var(--text-primary)`、`var(--shadow-popover)`），明暗主题自动跟随，不依赖外部资源、不引入网络。
- `mod.json` 的 `id` 使用仓库约定的 `postdare/` 前缀（见 `mods/chat-bg-lines/mod.json`），声明 `contributes.composer.action`、`permissions: []`。

## 测试

```sh
cd mods/context-usage && node --test
```

用 `node:test` + fake React（`createElement` 构建元素树，effect 为 no-op，`usage` 通过可选 prop 注入；`render` 展开函数组件以断言 svg 圆环）断言：渲染器提供 `chips["ctx-usage"]`、非可渲染作用域（`project` / 其他 / 无 scope）渲染 `null`、`orchestrator` 作用域渲染圆环按钮、`contextEndpoint` 端点选择正确、thread 作用域渲染只含 svg 圆环（无文字）的按钮、`ringGeometry` 进度计算正确、`groupCategories` 分组正确、`formatTokens` 边界正确。
