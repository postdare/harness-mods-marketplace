// Standalone Harness resource tab. Keep styles local to this extension.
export default function createMod({ React, invokeCommand }) {
  const { createElement: h, useState, useEffect, useRef } = React;
  const css = `
  .pd-dev-services {
    --ok: light-dark(#207451,#74cca2); --warn: light-dark(#985910,#efb675); --bad: light-dark(#b0312e,#ff9890);
    font: 400 calc(12px * var(--fs-scale,1))/1.55 var(--font-sans,system-ui);
    min-width:0; padding: 0 16px 24px; color:var(--text-primary); overflow-wrap:anywhere;
    & .row {display:flex; align-items:center; gap:9px; min-width:0}
    & .grow {flex:1; min-width:0}
    & .bar {position:sticky; top:0; z-index:1; background:var(--surface-0); padding:14px 0 12px; border-bottom:1px solid var(--border); margin-bottom:14px}
    & strong {font-weight:550}
    & .title {font-size:1.14em; font-weight:600}
    & .muted, & small {color:var(--text-muted); font-size:.95em}
    & .caption {font-weight:500; margin:20px 0 6px; color:var(--text-secondary)}
    & .item {padding:11px 0; border-bottom:1px solid var(--border)}
    & button, & input {font:inherit; border-radius:6px; min-height:30px; min-width:0; max-width:100%; color:inherit}
    & button {padding:4px 10px; cursor:pointer; font-weight:500; background:var(--ghost-hover)}
    & button:hover {background:var(--ghost-selected)}
    & button:disabled {opacity:.55; cursor:default}
    & button.primary {background:var(--cta); color:var(--cta-fg); padding-inline:12px}
    & button.primary:hover {background:var(--cta-hover)}
    & button.ghost {background:transparent; padding:4px 6px}
    & button.ghost:hover, & button.selected {background:var(--ghost-hover)}
    & button.entry {width:100%; padding:10px 8px; text-align:left}
    & input {padding:5px 9px; background:var(--surface-1); border:1px solid var(--border); width:100%}
    & :focus-visible {outline:1.5px solid var(--accent); outline-offset:1px}
    & input + button.entry {margin-top:6px}
    & .clip {white-space:nowrap; overflow:hidden; text-overflow:ellipsis}
    & .mono, & pre {font-family:var(--font-mono,monospace); font-size:.96em}
    & pre {white-space:pre-wrap; overflow-wrap:anywhere; margin:8px 0 12px; background:var(--surface-1); border:1px solid var(--border); padding:11px; border-radius:8px; max-height:42vh; overflow:auto}
    & .ok {color:var(--ok)}
    & .warn {color:var(--warn)}
    & .bad {color:var(--bad)}
    & .dot {width:7px; height:7px; border-radius:50%; background:currentColor; flex:none}
    & .wrap {flex-wrap:wrap; gap:5px}
    & .info {padding:10px 0; color:var(--text-secondary)}
    & .line {align-items:baseline; border-bottom:1px solid var(--border); padding:7px 0; white-space:pre-wrap}
    & svg {flex:none}
  }`;
  const div = (className, ...children) => h("div", { className }, ...children);
  const icon = (path) =>
    h(
      "svg",
      {
        width: 16,
        height: 16,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.65,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        "aria-hidden": true,
      },
      h("path", { d: path }),
    );
  const terminal = icon("M4 6l6 6-6 6m9 0h7");
  const count = (n) => h("small", null, n);
  function Panel({ projectName, scope, host, theme }) {
    const [data, setData] = useState({});
    const [busy, setBusy] = useState("");
    const [error, setError] = useState("");
    const [query, setQuery] = useState("");
    const lock = useRef(false);
    const top = useRef(null);
    const queued = useRef(null);
    async function send(action, value = "", quiet = false) {
      if (lock.current) {
        if (!quiet && lock.current === "refresh") queued.current = () => send(action, value);
        return;
      }
      lock.current = quiet ? "refresh" : "action";
      if (!quiet) setBusy(action);
      setError("");
      try {
        const issueId = scope?.kind === "thread" ? scope.id : null;
        const result = await invokeCommand("view", JSON.stringify({ action, value }), {
          issueId,
          conversationId: issueId || "",
        });
        if (result.error || !result.output) throw new Error(result.error || "未收到结果");
        setData(result.output);
        if (action === "choose") top.current?.scrollIntoView({ block: "start" });
      } catch (err) {
        setError(err.message);
      } finally {
        lock.current = false;
        setBusy("");
        const followUp = queued.current;
        queued.current = null;
        followUp?.();
      }
    }
    useEffect(() => {
      send("open");
    }, []);
    const button = (label, fn, cls = "", title) =>
      h(
        "button",
        { type: "button", className: cls, disabled: !!busy, onClick: fn, title, "aria-label": title },
        label,
      );
    const search = (placeholder) =>
      h("input", {
        type: "search",
        placeholder,
        "aria-label": placeholder,
        value: query,
        onChange: (e) => setQuery(e.target.value),
      });
    const body = [];
    let refresh = () => send("open");
    useEffect(() => {
      if (!data.pid || error) return;
      const timer = setInterval(
        () => {
          if (!document.hidden) send("refresh", "", true);
        },
        data.status === "正在停止" ? 650 : 3000,
      );
      return () => clearInterval(timer);
    }, [data.pid, data.status, error]);
    const items = data.items || [];
    const selected = data.name;
    const matched = items.filter((item) => item.name.toLowerCase().includes(query.toLowerCase()));
    if (selected) {
      refresh = () => send("refresh");
      body.push(
        div(
          "row",
          terminal,
          div("grow mono", h("strong", null, "npm run " + selected)),
          data.status && div("row " + (data.status === "运行中" ? "ok" : "muted"), div("dot"), data.status),
        ),
      );
      if (data.pid) body.push(div("info mono", "PID " + data.pid + "   ·   " + data.seconds + " 秒"));
      if (data.exit != null) body.push(div("info mono", "退出码 " + data.exit));
      if (data.preview) body.push(h("pre", null, data.preview));
      const label = data.pid ? "停止服务" : "启动服务";
      if (data.confirm)
        body.push(
          div(
            "row wrap",
            data.runConfirm && button("执行一次", () => send(data.runConfirm), "", "执行一次"),
            button(label, () => send(data.confirm), data.pid ? "bad" : "primary"),
            div("muted", data.pid ? "仅停止本次启动的进程组" : "单次限 45 秒，服务持续运行"),
          ),
        );
      if (data.output !== undefined) {
        body.push(
          div(
            "row caption",
            div("grow", "最近输出"),
            host.copyText && button("复制", () => host.copyText(data.output), "ghost"),
          ),
        );
        body.push(h("pre", null, data.output.trim() || "暂无输出"));
      }
    }
    body.push(div("row caption", div("grow", "package.json"), count(items.length + " 个脚本")));
    if (items.length) body.push(search("搜索脚本"));
    if (!matched.length && !busy && !error)
      body.push(div("info", items.length ? "没有匹配的脚本" : "项目根目录没有可用的 npm 脚本"));
    for (const item of matched) {
      body.push(
        button(
          div(
            "row",
            terminal,
            div("grow", div("mono", item.name), div("muted clip", item.body)),
            icon("M9 6l6 6-6 6"),
          ),
          () => send("choose", item.name),
          item.name === selected ? "entry selected" : "entry ghost",
          item.name,
        ),
      );
    }
    return h(
      "section",
      { ref: top, className: "pd-dev-services", style: { colorScheme: theme }, "aria-busy": !!busy },
      h("style", null, css),
      div(
        "row bar",
        div("grow", div("title", "开发服务"), div("muted clip", projectName || "当前项目")),
        busy
          ? h("span", { role: "status", className: "muted" }, busy.startsWith("run-") ? "执行中…" : "处理中…")
          : button(
              icon("M20 5v6h-6M4 19v-6h6M5 9a8 8 0 0 1 14-2l1 4M4 13l1 4a8 8 0 0 0 14-2"),
              refresh,
              "ghost",
              "刷新",
            ),
      ),
      error && h("div", { role: "alert", className: "bad item" }, error),
      ...body,
    );
  }
  return {
    tabViews: { main: (props) => h(Panel, { ...props, key: JSON.stringify([props.projectId, props.scope]) }) },
  };
}
