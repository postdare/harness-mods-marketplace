# 作品 · Open Artifacts

在讨论串里生成作品后，当前线程的右侧资源工作区会自动展开。点击回答下方的作品卡片可重新打开，或从「资源工作区 → 新标签页 → 作品」进入。使用支持 `openTab` 的 Harness UI，较早的宿主只能手动进入。

- 作品保留 Open Artifacts 的原生编辑、分享和批注工具。底部可切换作品、刷新或在系统浏览器中打开。更多菜单可复制链接、返回讨论串或全局暂停批注转发。
- 菜单显示当前项目中未关闭线程的绑定。旧绑定没有回合 ID 时仍可在菜单查看。只嵌入本机 CLI 返回且与作品 ID 一致的回环地址，不嵌入云端或任意工具输出中的 URL。
- 已有绑定优先。库列表不会被当作新作品。批注按作品地址投递，无地址、多地址或无法投递的消息保存在 Mod 存储中等待处理。暂停不会清空它们。切换作品时若 Shell 报告未保存修改会先询问。
- 本 Mod 按 Harness 线程向 Open Artifacts 注册一个 polling 会话，让作品页面/Shell 把当前线程的会话显示为**在线**而不是离线，并把批注/修改请求从 inbox 排队改为通过长轮询 **live 投递**。旧版 CLI 创建的作品（owner 为 `cli:ws:<hash>`）不会自动变在线，不需要迁移。

## 在线状态与实时投递

- **会话注册**：线程开始（`turn.start`）时，向守护进程 `POST /api/open-artifacts.session.attach` 注册一个 polling 会话，会话键为 `harness:<threadId>`（`harness` 是 Harness 的守护进程 profile，`<threadId>` 是 `scope.issueId`）。`agentName` 固定为 `Harness`，`workspace` 为项目根目录。`turn.settled` / `turn.failed` 时上报 `session.status idle`。
- **心跳与保活**：守护进程的 polling adapter 在 `POLL_GRACE_MS`（20s）内没有打开的长轮询时判定会话离线。本 Mod 用两个 `clock` 定时器保持在线：一个 `session.status` 心跳（间隔 9s，上报 `running`/`idle`），一个 60s 的会话清理/重连定时器；长轮询不占 `clock` 定时器。每个已 attach 的会话各自跑一个**独立的长轮询循环**：`attach` 成功后启动 `while (s.attached && !disposed) { await pollSession(s) }`，`session.wait` 返回（wake 或 30s 超时）后立刻发起该会话的下一次 wait，背靠背、不等待其他会话。所以某个会话的 wake 提前返回时，它下一轮 wait 立即重发，daemon 侧始终有该会话的打开 poll，不会因同批最慢会话而超过 20s 宽限被判 stale 断开。循环退出用 `s.attached = false`（detach/清理）或 mod 卸载（`disposed`），`s.polling` 防重入。长轮询循环不新增 `clock` 定时器，sweep/status 两个定时器保持在上限内。
- **事件投递**：`session.wait` 返回的 wake（文本含 `open-artifacts://artifact/art_…` 与 `[Artifact comment sent to agent]` / `[Artifact edit request sent to agent]`）被 `session.wait` 取走后不再进入 inbox。`session.attach` 返回的 `inbox` 也走同一条路（守护进程在 attach 时会把该会话 key 在 inbox 里积压的消息取走并交给调用方），所以离线期间积压的批注/请求不会被丢弃。本 Mod 复用 `extractEventId`、单地址校验与暂停逻辑，投递到现有 `POST /inbound/events`（Bridge 的 inbound 接口）。无地址、多地址或投递失败的消息保留在待处理队列，暂停不清空，`eventId` 去重由 Bridge 完成。
- **暂停不脱线**：暂停只停止转发，不结束会话。暂停时照常 `attach` + `session.wait` 保活，收到的消息进待处理队列留存；恢复后再投递。这样暂停期间页面不会因会话掉线而显示离线。
- **会话清理**：轮询循环每 60s 用 `host.introspect` 核对线程，只有被明确标为 `state === "closed"` 的线程才会 detach 并从内部 Map 删除；`introspect` 结果里没有该线程时不当它已消失（可能只是瞬时查询缺口，避免 20s 级掉线抖动），交给在线会话上限淘汰。同时对同时在线会话设上限（16 个），超出时先释放最久没有回合活动的会话。被释放的会话其 wake 在 inbox 排队，线程再次活跃时由 attach 接回并投递，不会丢失。
- **重载后自动恢复**：轮询循环第一轮以及每次会话清理时，用 `bindings?source=open-artifacts` + `host.introspect()`（不带 scope）找出「有绑定且未关闭」的线程，对未 attach 的逐个 attach。线程清单与绑定都是全局的：全局 Mod 能恢复**所有项目**的线程，即使 `lastScope` 存的是另一个项目的编排器作用域；每个线程用其**自己的 projectId** 组 scope 去 attach，不再复用第一次 discovery 缓存的 cwd（因此 `session.attach` 不再携带 workspace，daemon 以 `harness:session` 为 key）。这样 mod 升级/禁用再启用/Bridge 重启（内部会话清空）后，已有作品无需等新回合就会恢复在线，inbox 里积压的消息也会被 attach 带回并走现有投递流程。attach 失败只进入重试退避，inbox 留在守护进程侧，下次 attach 再取回，不会静默丢消息。全新安装/存储清空且无 scope 时，轮询会先用 `host.introspect()` 找一个有线程的项目组 scope，保证仍能恢复。
- **重连与退避**：`session.wait` 报错或连接断开时，会话标记为离线，按 5s→10s→20s→40s→60s 退避重连（`retryAt`）；重连在清理/重连定时器里按退避 re-attach，attach 成功后重新启动该会话自己的 wait 循环。**断线是静默重连**：连接失败、断开、重试过程中都不发任何 toast（断线是内部机制，不打扰用户）；只有真正恢复时提示一次成功 toast（`作品已重新连接到在线服务`）。每个会话一生只提示一次：`wasOffline`（本会话曾失败过）与 `recoveredNotified`（本会话已提示过恢复）两个独立标志分别记录，attach 与轮询两条恢复路径共用同一道判定，不会互相吞掉或重复发；不同线程的会话各自提示，互不抑制。
- **后备**：没有任何会话在线时，回退到 `open-artifacts wait`（CLI inbox）排空消息；它使用与 attach 相同的会话键，因此在线时不与 `session.wait` 争抢。仅旧版 CLI 作品（owner `cli:ws:<hash>`）的批注不在这个会话键上，仍走 inbox，但不会被本 Mod 在线会话轮询到（见下方限制）。
- **owner 一致性**：本 Mod 的所有 CLI 调用（`artifact list`、工具绑定、adopt 等）都带 `--harness harness --session <threadId>`，这样新创建的 owner key 与 attach key 一致（`harness:<threadId>`）。
- **模型创建的作品**：`$.prompt.section` 会提示模型，用 open-artifacts CLI 创建、写入或校验作品时，在命令末尾附加 `--harness harness --session <threadId>`，让作品归属本线程并在页面显示在线。若某作品仍是无 session 的 CLI/工作区归属（`cli:ws:<hash>`，通常是模型自己跑 `publish` 没带参数），绑定它时本 Mod 用 `artifact adopt` 把 owner 收归本线程会话——只收无 session 的归属，带 session 的归属不动，避免抢其他会话的作品。adopt 失败不阻断绑定与通知，只记 pollError 或一条提示。旧版未绑定的 CLI 作品（`cli:ws:<hash>`）不会自动迁移；只有被本 Mod 绑定时才会被 adopt 到本线程。

## 环境和权限

本机需要 Node.js 及 Open Artifacts。自动查找 `~/.agents/skills/open-artifacts/scripts/open-artifacts.mjs` 和对应的 `~/.codex/skills` 路径。自定义安装可在 Bridge 环境配置绝对路径 `OPEN_ARTIFACTS_CLI`。

两个端口需要区分：

- **Bridge 端口**：`HARNESS_PORT`（默认 9722），提供 `/inbound/*`（绑定与事件投递）。这是 Bridge 自己的 HTTP 服务，不是 Open Artifacts 守护进程。
- **Open Artifacts 守护进程端口**：从 `~/.agents/open-artifacts/daemon.json` 的 `port` 读取（也支持旧的 `~/.agents/open-artifact`）。守护进程提供 `/api/open-artifacts.session.*`。若未运行，本 Mod 只显示离线并回退到 CLI inbox，不报错刷屏。

守护进程写接口鉴权：本 Mod 用「同源 `Origin: http://127.0.0.1:<daemonPort>` + `application/json` + 回环地址」访问 `session.*`（`hasToken` 或同源 Origin 二选一）。不读取 `daemon.json` 的 `token`，避免把凭据带入日志/存储/提示词；因此不会泄露令牌。

浏览器和 Bridge 需在同一台机器，工具和监听端需使用同一 Open Artifacts 会话。避免同时启动多个消费同一会话的 wait 进程。

Bridge 通过 turn.start、tool.result 和 command.invoke 建立回合关联并响应资源页。需要支持 ui.signal 的 Bridge 和 UI。新绑定通过 published 信号交付，仅缺少回合 ID 时才在本地匹配 tool.finished 事件，普通工具完成无需额外查询。回合 ID 延迟出现时，按相同调用记录卡片归属。prompt.section 告知模型使用原生预览。作品由 UI 在收到信号后通过 openTab 打开，嵌入前校验回环地址和作品 ID。host.read 用于按项目和线程过滤。process 运行本机 Node、artifact list 与 wait，network 访问 Bridge 的 inbound 接口与守护进程的 session 接口。clock 调度监听，storage 保存轮询范围、暂停状态和待转发消息，ui.toast 提示投递结果。UI 与 Harness 同源，启用前请审阅两个入口。升级后需重新核对指纹和权限。

## 验收

在 Marketplace 根目录执行。需要同级 Harness 构建 UI、Chromium 和本机技能。测试在隔离目录使用临时端口、真实守护进程和模拟模型，包含自动打开、内容热更新、发送修改请求、切换和重新打开。

```sh
OPEN_ARTIFACTS_CLI="$HOME/.agents/skills/open-artifacts/scripts/open-artifacts.mjs" \
PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/Library/Caches/ms-playwright}" \
bash ../harness/scripts/run-isolated-tests.sh node --test --test-concurrency=1 test/open-artifacts*.mjs
```

**验证在线状态**（本机已有守护进程时）：

1. 在讨论串中用 `/open-artifacts <type> …` 创建一个作品，或打开一个已有绑定（本 Mod 创建的绑定）。
2. 打开该作品页面（右侧资源工作区的作品标签页，或 `view_url` 的 `/a/<id>` 页面）。
3. 页面/Shell 应把当前线程的会话显示为**在线**（守护进程 `presenceOf(artifact)` 返回 `online`，因为 owner 会话 `harness:<threadId>` 有 polling adapter 连接）。旧版 CLI 作品（owner `cli:ws:<hash>`）仍显示离线，这是预期行为。
4. 在作品页发一条批注或修改请求，应通过 `session.wait` 被本 Mod 收到并投递到 `/inbound/events`（无需等 inbox 排队）。

**隔离验证**（不要求每次运行）：上述单元测试 `node --test test/open-artifacts.test.mjs` 覆盖 attach 被调用、attach 返回的 inbox 消息被投递、wait 消息经 inbound 投递并由 eventId 去重、暂停时保活但不投递且恢复后投递、重载后首轮轮询为有绑定且未关闭的线程 attach、跨项目恢复（lastScope 是项目 A 而绑定线程属于项目 B 也 attach）、无 lastScope 时也能恢复、sweep 只 detach 明确 closed 的线程而不 detach introspect 缺失的线程、在线会话上限被强制、turn.settled 上报 idle、错误重连退避且断线静默（无 warn toast）、恢复后每会话恰好一条成功提示且反复断线不累积、两个会话各自断线恢复各自提示、CLI 调用带 `--harness/--session`、prompt 提示模型带 `--harness/--session`、`cli:ws` 归属自动 adopt、带会话归属不 adopt、两个会话 A/B 同在线时 A 的 wait 先返回则 A 立刻发起下一次 wait 不依赖 B 返回、detach/清理后每会话循环停止。
