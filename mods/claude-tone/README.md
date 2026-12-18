# Claude 暖纸（`postdare/claude-tone`）

工作区全局背景色：Claude 风格的暖纸观感——浅色主题用 Claude 暖米白（ivory 系），深色主题用 Claude 暖深灰，明暗主题跟随。作为 `overlay.ambient` 槽的声明式 UI 挂在宿主工作区底层，只做装饰，不改动任何会话或项目数据。

- Slot：`overlay.ambient`
- 风险：**低**（纯声明式 UI，无权限）
- 权限：无（`permissions: []`）
- 交互：根元素不可交互（CSS `pointer-events: none`），宿主容器本身 `aria-hidden` + `inert`，Mod 不产生可聚焦元素、不拦截输入。

## 安装

```sh
harness mods install postdare/harness-mods-marketplace#mods/claude-tone
```

安装后按根 README 的流程在 **设置 → 扩展** 中「检查并信任」、确认权限与指纹，再点击「启用」。

## 实现说明

- `ui.js` 用声明式 CSS 覆盖宿主工作区背景，不改动任何宿主控件样式、文字颜色或会话/项目数据：
  - 浅色：Claude 暖米白 ivory 系（`#FAF9F5` 基色），带非常轻微的暖色高光与竖向渐变。
  - 深色：Claude 暖深灰（`#262624` 基色 → `#1F1E1D`），同样带极轻暖色渐变。
- 跟随宿主传入的 `theme`（`light`/`dark`），通过根元素 `data-theme` 切换两套配色。
- 根元素 `pointer-events: none`，无可聚焦元素，纯装饰层。
- 需要支持窗口背景分层的 Harness，面板透明度和输入框毛玻璃由宿主统一处理。
- `mod.json` 的 `id` 使用仓库约定的 `postdare/` 前缀，声明 `permissions: []`。

## 测试

```sh
cd mods/claude-tone && node --test
```

用 `node:test` + fake React（`createElement` 构建元素树，effect 为 no-op）断言：渲染器提供 `overlay.ambient`、`visible:false` 渲染 `null`、可见时返回含 `claude-tone` 类的 `div` 且包含 `<style>`、根 `pointer-events: none`、主题决定 `data-theme`（明暗两套）、CSS 同时声明浅色与深色两套配色、无可聚焦元素。
