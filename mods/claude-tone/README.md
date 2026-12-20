# Claude 暖纸（`postdare/claude-tone`）

以 Claude 桌面界面为参考的工作区配色：浅色为白色主区、浅灰侧栏和淡蜜桃色用户消息；深色为暖炭灰。通过 `overlay.ambient` 注入主题样式，跟随宿主明暗主题。针对宿主设置面板与 App 的主题状态可能短暂不同步，Mod 直接读取 `document.documentElement.dataset.mode` 并用 `MutationObserver` 监听变化；缺少该属性时回退到槽位传入的 `theme`。

- 无权限（`permissions: []`），不修改会话或项目数据。
- 装饰层根元素 `pointer-events: none`，无可聚焦元素。关闭或隐藏扩展后样式随视图移除。
- 强制颜色模式下不应用配色，保留系统辅助功能颜色。

## 安装

```sh
harness mods install postdare/harness-mods-marketplace#mods/claude-tone
```

安装完成后，在 **设置 → 扩展** 中检查并信任，再启用扩展。更新代码会改变指纹，需重新检查并信任。

## 色板

| 用途 / 宿主变量 | 浅色 | 深色 |
|---|---|---|
| 主区 `--surface-0` | `#FFFFFF` | `#262624` |
| 共用表面 `--surface-1` | `#FFFFFF` | `#262624` |
| 左侧栏 `--claude-sidebar` | `#EBEAEA`，顶部过渡自 `#DFEBF0` | `#1F1E1D` |
| 输入框、卡片、浮层 `--surface-2` / `--surface-popover` | `#FFFFFF` | `#30302E` |
| 次级表面 `--surface-3` | `#F2F2F2` | `#3A3936` |
| 常规 / 加强边框 | `#E6E5E5` / `#D5D4D4` | 白色 12% / `#555450` |
| 正文 / 次要 / 弱文字 | `#191919` / `#666666` / `#70706E` | `#FAF9F5` / `#C2C0B6` / `#AAA9A2` |
| 用户气泡 `--tint` / `--tint-text` | `#FBEEEA` / `#191919` | `#30302E` / `#FAF9F5` |
| 悬停 / 选中 `--ghost-hover` / `--ghost-selected` | `#F2F2F2` / `#ECE9E8` | `#3A3936` / `#45433F` |
| 内联代码 `--code-bg` | `#F2F2F2` | `#30302E` |
| 强调 `--clay` / 链接 `--link` | `#B95638` / `#A8472C` | `#E5977D` / `#EAA68F` |

同时覆盖 `--chip-bg`、`--chip-text`、`--command-text`、`--link-soft`、`--link-soft-hover` 和 `--focus-ring`，减少默认蓝灰色。强调色针对文本对比度做了调整。语义状态色和代码语法高亮保留宿主设置。

宿主背景分层会使侧栏、资源面板及输入框半透明；本扩展分别恢复为 `--claude-sidebar`、`--surface-0` 和 `--surface-2` 实色。浅色侧栏顶部以很淡的冷灰蓝过渡到中性灰，顶栏左段与侧栏顶部衔接；深色保留纯色。该渐变是对参考图材质的静态近似，不会采样窗口后方的桌面；浏览器侧 Mod 无法单独创建 macOS 原生窗口材质。支持 `prefers-reduced-transparency: reduce` 的环境会关闭渐变。主区、线程顶栏和资源面板顶栏透出 ambient 的页面色；ambient 背景直接使用根主题的 `--surface-0`，与文字同步随主题切换。共用的 `--surface-1` 不使用侧栏灰，以免其他控件变灰。代码块使用宿主 `--surface-0`，行内代码使用 `--code-bg`。

## 测试

```sh
node --test mods/claude-tone/test/mod.test.mjs
```

测试覆盖主题令牌、背景容器规则、隐藏行为、装饰层不可交互、强制颜色模式和 `data-mode` 变化监听。实际外观还取决于宿主版本和布局。
