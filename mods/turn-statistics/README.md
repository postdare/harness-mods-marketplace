# 回合统计示例（`apiVersion: 3` Bridge 投影）

完全运行在 Bridge 侧的轻量中间件示例：

- 监听 `tool.result` 统计当前回合工具调用次数与失败数；
- 监听 `turn.settled` 汇总已完成回合数并清零当前回合计数；
- 直接经 `$.ui.status("composer.above", ...)` 通过 SSE 推送到所有已连接的浏览器标签页——前端零 `fetch`、零定时轮询、多标签自动同步；停用或撤信后投影即时消失。

## 静态校验

```bash
harness mods validate examples/mods/turn-statistics
```
