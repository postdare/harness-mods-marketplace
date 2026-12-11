# Open Artifacts 桥接（`postdare/open-artifacts-bridge`）

把本机 [Open Artifacts](https://open-artifacts.ai/) 守护进程与 Harness 会话连起来：右侧栏列出产物与所属线程，页面上的批注和 Ask 请求自动转进对应线程。

## 安装后必须改一处

`mod.mjs` 顶部的 `OPEN_ARTIFACTS_CLI` 是占位符：

```js
const OPEN_ARTIFACTS_CLI = "<改成你的 open-artifacts.mjs 路径>";
```

改成你机器上 `open-artifacts.mjs` 的绝对路径。Bridge Mod 只能用宿主句柄 `$`，读不到 `process.env`，所以没法从环境变量拿——只能写死在这里。

改完再信任和启用。改动会让指纹变化，这是预期行为。

## 前提

- 本机已安装 Open Artifacts CLI（`open-artifacts.mjs`）。
- Harness Bridge 在 `127.0.0.1:9722` 运行（`BRIDGE_BASE`）。

## 权限

| 权限 | 用途 |
|---|---|
| `process` | 以 `node <OPEN_ARTIFACTS_CLI> …` 执行 `artifact list` / `open` / `wait` |
| `network` | 向本机 Bridge 的 `/inbound/bindings` 与 `/inbound/events` 发请求 |
| `storage` | 记住上次轮询使用的项目作用域 |
| `host.read` | 通过 `$.host.introspect` 读取线程标题与状态 |
| `tool.result` | 从工具结果里识别 `open-artifacts://artifact/art_*` 链接 |
| `inbound.event` | 作为回退路由接收 Open Artifacts 事件 |
| `ui.action` `ui.panel` `ui.toast` | 右侧栏面板与提示 |

`process` + `network` 是高危组合：能执行外部进程并发起网络请求。授信前请读完 `mod.mjs` 全文（508 行）。

## 行为

1. 工具结果里出现 `open-artifacts://artifact/art_*` 时，自动把产物绑定到所属线程。
2. 分段长轮询 `open-artifacts.mjs wait --timeout 15000`，把页面批注与 Ask 请求转发进 `POST /inbound/events`。
3. 监听 `inbound.event`（`source: "open-artifacts"`）作为回退路由。
4. 右侧栏用原生 `ui-spec` 渲染产物与线程列表。

轮询需要一个带项目的作用域：优先用 `$.storage` 记住的上次作用域，否则从 `$.host.introspect` 找一个未关闭且有项目的线程。找不到就不轮询。
