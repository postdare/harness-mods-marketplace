# 上下文用量（`postdare/context-usage`）

输入框右下角的「上下文用量」指示器：一个「用量」按钮（环形图标 + 已用/上限，如 `182k / 200k`），点击在按钮旁弹出面板，复刻 Claude 样式的上下文构成：顶部进度条，下面 `System / Tools / Messages` 三行分项，分隔线 + `Total 182k / 200k`。

作为 `composer.action` 贡献点挂在输入框右下角（模型选择后、发送按钮之前），以只读状态 chip 渲染，点击弹出浮层，不改动任何会话或项目数据。

- 贡献点：`composer.action`（`contributes` 声明，`kind: "status"`）
- 风险：**低**（纯声明式 UI，无权限）
- 权限：无（`permissions: []`）
- 数据来源：宿主只读端点 `GET /thread/:id/context`（`{ contextUsage }`），与内置 ThreadPanel 同源；Mod 不调用任何写接口。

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

- 数据契约：仅 `scope.kind === "thread"` 时有线程级 `/thread/:id/context` 端点；`project` / `orchestrator` scope 渲染 `null`。
- 分组归纳（纯函数 `groupCategories`）：`System` = `System prompt`；`Tools` = `Tool definitions` + `Tool calls` + `Tool results`；`Messages` = `User messages` + `Assistant messages` + `Assistant thinking`。`free` / `buffer` / `deferred` 行不计入三行。categories 为空时三行显示 `—`，面板退化为只显 `Total`。
- 数字格式化（纯函数 `formatTokens`）：`<1000` 原样、`≥1000` 用 `k`（如 `12k`）、`≥1M` 用 `M`（如 `1M`），保留一位小数。
- 刷新策略：**不做高频轮询**。挂载时取一次让按钮立即显示真实数字；每次点击打开再取一次（重开再取）。失败/无数据时按钮保持「用量」，面板显示 `—`。
- 弹层交互：`position: fixed` 浮层，锚定按钮 `getBoundingClientRect`，点击按钮打开，点击面板外部或滚动/缩放时关闭（监听 `pointerdown` / `scroll` / `resize`，参考内置 `Usage.tsx` 的 `MetricsSummary` popover 模式）。
- 样式：纯 CSS（内联 `style`），颜色全部取主题 token（`var(--accent)`、`var(--surface-*)`、`var(--border)`、`var(--text-primary)`、`var(--shadow-popover)`），明暗主题自动跟随，不依赖外部资源、不引入网络。
- `mod.json` 的 `id` 使用仓库约定的 `postdare/` 前缀（见 `mods/chat-bg-lines/mod.json`），声明 `contributes.composer.action`、`permissions: []`。

## 测试

```sh
cd mods/context-usage && node --test
```

用 `node:test` + fake React（`createElement` 构建元素树，effect 为 no-op，`usage` 通过可选 prop 注入）断言：渲染器提供 `chips["ctx-usage"]`、非 thread scope 渲染 `null`、thread scope 渲染含已用/上限文本的按钮、`groupCategories` 分组正确、`formatTokens` 边界正确。
