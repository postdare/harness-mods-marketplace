// Standalone Harness resource tab. Keep styles local to this extension.
export default function createMod({ React, invokeCommand }) {
  const { createElement: h, useState, useEffect, useRef } = React;
  const css = `
  .pd-log-lens {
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
    const [file, setFile] = useState("");
    const [level, setLevel] = useState("all");
    const [follow, setFollow] = useState(false);
    useEffect(() => {
      if (!follow || !data.file || error) return;
      const timer = setInterval(() => {
        if (!document.hidden) send("file", data.file, true);
      }, 3000);
      return () => clearInterval(timer);
    }, [follow, data.file, error]);
    if (data.file) refresh = () => send("file", data.file);
    const read = (path) => {
      setFile(path);
      setQuery("");
      setLevel("all");
      send("file", path);
    };
    body.push(
      h(
        "form",
        {
          className: "row",
          onSubmit: (e) => {
            e.preventDefault();
            if (file.trim()) read(file);
          },
        },
        h("input", {
          className: "grow mono",
          "aria-label": "日志路径",
          placeholder: "logs/app.log",
          value: file,
          onChange: (e) => setFile(e.target.value),
        }),
        h("button", { className: "primary", disabled: !!busy || !file.trim() }, "读取"),
      ),
    );
    if (!data.file) {
      body.push(div("info", "读取项目内 .log 文件的最后 64 KiB。"));
      if (data.files?.length) body.push(div("caption", "项目日志"));
      for (const path of data.files || [])
        body.push(button(div("row", terminal, div("grow mono", path), "›"), () => read(path), "ghost entry"));
    } else {
      const groups = data.groups.filter((g) => g.text.toLowerCase().includes(query.toLowerCase()));
      const shown = groups.filter((g) => level === "all" || g.level === level);
      body.push(
        div(
          "row item",
          div("grow mono clip", data.file),
          button(follow ? "暂停刷新" : "自动刷新", () => setFollow(!follow), follow ? "selected" : "ghost"),
        ),
      );
      body.push(
        div(
          "row wrap caption",
          ...Object.entries({ all: "全部", error: "错误", warn: "警告" }).map(([id, name]) => {
            const n = groups.reduce((n, g) => n + (id === "all" || g.level === id ? g.count : 0), 0);
            return button(name + " " + n, () => setLevel(id), level === id ? "selected" : "ghost");
          }),
        ),
        search("筛选日志内容"),
      );
      if (!shown.length) body.push(div("info", data.groups.length ? "没有匹配的日志" : "文件中暂无日志"));
      for (const g of shown)
        body.push(
          div(
            "row line mono",
            div("dot " + { error: "bad", warn: "warn", info: "muted" }[g.level]),
            div("grow", g.text),
            g.count > 1 && count("×" + g.count),
          ),
        );
    }
    return h(
      "section",
      { className: "pd-log-lens", style: { colorScheme: theme }, "aria-busy": !!busy },
      h("style", null, css),
      div(
        "row bar",
        div("grow", div("title", "日志查看"), div("muted clip", projectName || "当前项目")),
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
