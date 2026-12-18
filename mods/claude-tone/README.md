# Claude 暖纸（`postdare/claude-tone`）

工作区全局背景色：Claude 风格的暖纸观感——浅色主题用 Claude 暖米白（ivory 系），深色主题用 Claude 暖深灰（炭黑），明暗主题跟随。作为 `overlay.ambient` 槽的声明式 UI 挂在宿主工作区底层，只做装饰，不改动任何会话或项目数据。

- Slot：`overlay.ambient`
- 风险：**低**（纯声明式 UI，无权限）
- 权限：无（`permissions: []`）
- 交互：根元素不可交互（CSS `pointer-events: none`），宿主容器本身 `aria-hidden` + `inert`，Mod 不产生可聚焦元素、不拦截输入。

## 安装

```sh
harness mods install postdare/harness-mods-marketplace#mods/claude-tone
```

安装后按根 README 的流程在 **设置 → 扩展** 中「检查并信任」、确认权限与指纹，再点击「启用」。

## 最终色板

Mod 的 `<style>` 注入在 light DOM 中、位于宿主样式之后，因此能全局覆盖宿主主题变量。覆盖分三部分：

### 1) 主题变量（浅色用 `:root`，暗色用 `:root[data-mode="dark"]`）

| 变量 | 浅色 | 暗色 | 说明 |
|---|---|---|---|
| `--surface-0` | `#FAF9F5` | `#262624` | 页面 / 主区背景（Claude ivory / 暖炭黑） |
| `--surface-1` | `#F0EEE6` | `#1F1E1D` | 侧边栏 / 资源面板（Claude parchment / 更深暖灰） |
| `--surface-2` | `#FDFCF9` | `#30302E` | 卡片 |
| `--surface-3` | `#FDFCF9` | `#3A3936` | 嵌套面 / 高亮面 |
| `--surface-popover` | `#FDFCF9` | `#30302E` | 浮层 / 弹出层 |
| `--border` | `#E8E6DC` | `rgba(255,255,255,.12)` | 边框（暖灰，替换宿主默认的蓝灰） |
| `--border-strong` | `#D1CFC5` | `#3D3D3A` | 强调边框 |

暗色选择器 `:root[data-mode="dark"]` 的特异性是 (0,2,0)，高于浅色 `:root` 的 (0,1,0)，所以暗色规则天然盖过浅色规则，不会在暗色下串成浅色。文字颜色、主色一律不动。

### 2) 侧边栏与右侧资源面板恢复实色

宿主在 `overlay.ambient` 有内容时，其 `ambient.css` 会把 `.workspace-grid > aside.bg-surface-1` 和 `#resource-pane:not([data-wide="true"])` 设成 `color-mix(in srgb, var(--surface-1) 29%, transparent)` + `backdrop-filter: blur(2px)`（特异性约 (0,6,1) / (1,5,0)），否则看起来就是近白半透明。Mod 用**足够特异性的 `!important`** 把它们复原为实色 `var(--surface-1)` 并去掉 backdrop-filter：

```css
.workspace-grid>aside.bg-surface-1,
#resource-pane:not([data-wide="true"]) {
  background-color: var(--surface-1) !important;
  backdrop-filter: none !important;
}
```

主区 / 线程区保持透明，透出底下 ambient 层。

### 3) ambient 底层

底层铺 Claude 页面色的轻微暖渐变（无近白径向高光）：浅色 `#FAF9F5 → #F5F2EA`，暗色 `#262624 → #222120`。主区 / 线程区透过它显示，最终呈现「主区象牙白、侧栏暖米、卡片暖白；暗色为暖炭黑」。

## 实现说明

- 不改动任何宿主文字颜色、蓝色主色、会话或项目数据。
- 根元素 `pointer-events: none`，无可聚焦元素，纯装饰层。
- 需要支持窗口背景分层的 Harness，面板透明度与输入框毛玻璃由宿主统一处理（本 Mod 只复原侧栏 / 资源面板为实色）。
- `mod.json` 的 `id` 使用仓库约定的 `postdare/` 前缀，声明 `permissions: []`。

## 测试

```sh
cd mods/claude-tone && node --test
```

用 `node:test` + fake React（`createElement` 构建元素树，effect 为 no-op）断言：渲染器提供 `overlay.ambient`、`visible:false` 渲染 `null`、可见时返回含 `claude-tone` 类的 `div` 且包含 `<style>`、根 `pointer-events: none`、主题决定 `data-theme`（明暗两套）、覆盖了浅/暗两套宿主主题变量（`--surface-0/1/2`、边框等）、侧边栏与资源面板以 `!important` 复原为实色 `var(--surface-1)` 且去掉 backdrop-filter、ambient 用 Claude 页面色渐变且无径向高光、无可聚焦元素。
