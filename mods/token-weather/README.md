# Token 气象台（`example/token-weather`）

演示 **纯单文件 `apiVersion: 3` 交互式侧栏 Mod**（无需编写任何前端 `ui.js`，也不申请同源浏览器 `"ui"` 权限）：

- **`model.response`**：观察每一步模型的 `input` / `output` / `cacheRead` / `cost`，持久化至 `$.storage`。
- **`$.ui.status("toolbar.status", ...)`**：在顶栏实时展示缓存命中率与累计消耗徽标。
- **`$.ui.panel("weather", { site: "pane", spec, actions })`**：直接以 Harness 原生 `ui-spec`（`stat` 统计卡 + `table` 明细表）在右侧资源工作区生成交互标签页「Token 气象台」，附带「清空统计」按钮。
- **`ui.action` & `command.invoke`**：点击右侧栏按钮或执行 `/example/token-weather:reset` 均直接在同一个 `mod.mjs` 内清空统计并刷新视图。

## 启用方式

1. 复制目录到 `~/.harness/mods/token-weather`（全局）或项目 `.harness/mods/token-weather`（项目级）。
2. 静态校验：
   ```bash
   node --experimental-strip-types bin/mods-validate.mjs examples/mods/token-weather
   ```
3. 在前端 **设置 → 扩展** 点击「重新发现并重载」→ 授信并启用后，发送任意消息即可在顶栏和右侧资源工作区看到实时气象台。
