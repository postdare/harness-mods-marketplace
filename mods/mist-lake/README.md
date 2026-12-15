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
- 主题跟随：优先读取 `documentElement.dataset.mode`，缺省回退到传入的 `theme` 参数；`MutationObserver` 监听 `data-mode`、`ResizeObserver` 监听尺寸变化时重绘。
- CSS 通过 `.app-shell > [data-mod-slot="overlay.ambient"] .mist-lake` 定位根元素，并把宿主容器置于层叠上下文负层、让内容面板半透明透出背景。在 host 结构下（`AmbientOverlaySlot` 容器是 `.app-shell` 的直接子级）该选择器命中，迁移未做适配改动。
- `mod.json` 的 `id` 使用仓库约定的 `postdare/` 前缀（见 `mods/chat-bg-lines/mod.json`），声明 `permissions: []`。

## 测试

```sh
cd mods/mist-lake && node --test
```

用 `node:test` + fake React（`createElement` 构建元素树，effect 为 no-op）断言：渲染器提供 `overlay.ambient`、`visible:false` 渲染 `null`、可见时返回含 `mist-lake` 类的 `div` 且包含 `<style>` 与 `<canvas>`、结构不随主题变化。
