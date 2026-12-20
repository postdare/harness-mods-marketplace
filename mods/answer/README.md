# 集中作答（postdare/answer）

把**上一条助手回复里待用户回答的问题**抽出来，整理成集中作答的流程，再把答案发回当前会话。适合模型在回复里抛出一串问题（选型、参数取舍等）时一次性收口。

借鉴 [`mitsuhiko/agent-stuff`](https://github.com/mitsuhiko/agent-stuff) 的 `extensions/answer.ts` 思路，改为 Harness Mod 的 Bridge 中间件形态：用轻量小模型做抽取，用宿主对话框逐条收集答案，最后把答案作为一条消息发回会话。

## 用法

命令触发（命令路径遵循宿主约定 `/<modId>:<id>`）：

```
/postdare/answer:answer
```

流程：

1. 读取**当前线程**最近一条非空 assistant 文本（只取当前 scope 的线程会话，不跨线程）。
2. 用 `$.model.complete`（`tier: "fast"` 自动优选轻量小模型）让模型把回复里的问题抽成 JSON：`{ "questions": [{ "question": "...", "context": "可选" }] }`。
3. 逐条用 `$.ask` 弹宿主对话框收集答案（自由输入）。
4. 把答案汇总成一段文本（`Q1/A1` 编号，带 `context` 引用行）用 `$.threads.send` **发回当前会话**，触发模型继续。

安装启用后，在输入框输入 `/postdare/answer:answer` 即可。

## 权限审阅要点

`mod.json` 声明的权限（最小集合，无额外项）：

| 权限 | 用途 |
|---|---|
| `command.invoke` | 注册 `/postdare/answer:answer` 斜杠命令 |
| `session.read` | 读当前会话条目，取上一条 assistant 文本 |
| `model.complete` | 调用小模型抽取问题列表 |
| `ask` | 弹宿主对话框逐条收集答案 |
| `threads.write` | 把汇总答案发回当前线程会话 |
| `ui.toast` | 提示「没有问题」「已取消」「失败」等状态 |

不请求 `process`、`network`、`workspace.*`、`storage` 等能力：本 Mod 只在会话与模型能力之间转发，不落盘、不执行命令、不访问工作区。`model.complete` 有防递归与单次 token 上限约束，`threads.send` 有防递归与每分钟限流约束（宿主内置）。

## 风险与限制

- **模型抽取可能出错**：抽取结果依赖小模型的 JSON 输出。代码已做宽松解析（尝试 ```json 代码块、整段、首尾大括号切片，并修复尾逗号/未加引号键），但模型仍可能抽错、漏抽或给出结构非法输出——此时 toast 提示「格式无效，请重试」，不会发错答案。
- **只取「最近一条」assistant 回复**：若上一条助手回复没有实际问题（例如只是状态确认），会提示「没有问题」。历史更早的问题不会被追回。
- **取消行为**：作答过程中用户取消（关闭对话框 / 超时）会**中止整个流程**并提示「已取消作答」，已答的题目不会单独发送，避免半截答案。
- **作用域限制**：仅在**线程会话**（`scope.kind === "thread"` 且有 `issueId`）可用；编排器或无 `issueId` 作用域调用会 toast 提示，不会抛错。
- **`model.complete` 被中止**（`stopReason: "aborted"`）按取消处理，不发送。
- **发送模式为 `queue`**：把答案作为新的排队消息发回会话（登记新回合）。`steer` 需要 `expectedTurnId` 且回合正在运行，而 Mod 发送请求不带该字段，故不用；命令触发时会话通常空闲，`queue` 正好让模型看到答案后继续。

## 验收

```sh
node --test mods/answer/test/answer.test.mjs
harness mods validate mods/answer
```

测试用假 `$` 断言：正常抽取→作答→发回、无问题、用户取消、编排器/无 issueId 不抛异常、模型返回非法 JSON、模型调用失败、非本命令交给 `next`、抽取中止等场景。
