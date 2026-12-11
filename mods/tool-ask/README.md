# 高危 Bash 调用前确认（`apiVersion: 3` 中间件示例）

在 Bridge 侧拦截 `tool.call` 事件，检查 `bash` 工具的真实 `command` 参数：

- 普通命令（如 `ls`、`git status`、`npm test`）直接放行，零打扰；
- 命中高危模式（`rm -rf`、`git push --force`、`git reset --hard`、`chmod 777`、`dd if=`、`mkfs.*`）时通过 `$.ask` 向用户展示命令摘要并询问，仅选「继续」才放行，否则短路拒绝并通过 `$.ui.toast` 提示。

## 静态校验

```bash
harness mods validate examples/mods/tool-ask
```
