# 雾湖 · 全景（`postdare/mist-lake`）

canvas 绘制的雾湖全景工作区背景：天空渐变、远山树影、湖面反光、太阳/月亮与雾气漂移动画，明暗主题跟随。作为 `overlay.ambient` 槽的声明式 UI 挂在宿主工作区底层，只做装饰，不改动任何会话或项目数据。

- Slot：`overlay.ambient`
- 风险：**低**（纯声明式 UI，无权限）
- 权限：无（`permissions: []`）
- 交互：根元素不可交互（CSS `pointer-events: none`），宿主容器本身 `aria-hidden` + `inert`，Mod 不产生可聚焦元素、不拦截输入。

## 安装

```sh
harness mods install postdare/harness-mods-marketplace#mods/mist-lake
```

安装后按根 README 的流程在 **设置 → 扩展** 中「检查并信任」、确认权限与指纹，再点击「启用」。

## 实现说明

- `ui.js` 用 canvas 绘制全景：天空渐变、远山树影（带随机树木）、湖面反光与涟漪、太阳/月亮光晕、雾气漂移动画。
- 使用宿主传入的主题和背景容器。由于宿主设置面板的 `useTheme()` 状态与 App 的主题状态可能暂时不同步，Mod 会以 `document.documentElement.dataset.mode` 为准，并用 `MutationObserver` 监听 `data-mode`，在切换时立即重绘 canvas；缺少该属性时回退到槽位传入的 `theme`。需要支持窗口背景分层的 Harness，面板透明度和输入框毛玻璃由宿主统一处理。
- `mod.json` 的 `id` 使用仓库约定的 `postdare/` 前缀，声明 `permissions: []`。

## 测试

```sh
cd mods/mist-lake && node --test
```

用 `node:test` + fake React（`createElement` 构建元素树，effect 为 no-op）断言：渲染器提供 `overlay.ambient`、`visible:false` 渲染 `null`、可见时返回含 `mist-lake` 类的 `div` 且包含 `<style>` 与 `<canvas>`、结构不随主题变化；MutationObserver stub 验证 `data-mode` 从浅色切到深色后主题读取跟随，并在卸载时断开监听。
