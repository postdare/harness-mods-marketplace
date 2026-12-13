// Standalone Harness resource tab. Keep styles local to this extension.
export default function createMod({ React, invokeCommand }) {
  const { createElement: h, useState, useEffect, useRef } = React;
  const css = `
  .pd-workspace-doctor {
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
  const count = (n) => h("small", null, n);
  function Panel({ projectName, scope, host, theme }) {
    const [data, setData] = useState({});
    const [busy, setBusy] = useState("");
    const [error, setError] = useState("");

    const lock = useRef(false);
    async function send(action, value = "") {
      if (lock.current) return;
      lock.current = true;
      setBusy(action);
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
    const body = [];
    const refresh = () => send("open");
    if (data.tools) {
      const issues =
        data.tools.filter((t) => !t.version).length +
        data.checks.filter((c) => c.unavailable || c.missing.length).length;
      body.push(
        div(
          "row",
          div("dot " + (issues ? "warn" : "ok")),
          h("strong", null, issues ? issues + " 项需要关注" : "基础检查通过"),
          div("grow"),
          count("共 " + (data.tools.length + data.checks.length) + " 项"),
        ),
      );
      body.push(div("caption", "开发工具"));
      for (const t of data.tools) {
        body.push(
          div(
            "row item",
            div("dot " + (t.version ? "ok" : "bad")),
            div(
              "grow",
              { node: "Node.js", git: "Git", npm: "npm" }[t.name],
              t.expected && div("muted", "要求 " + t.expected),
            ),
            div("mono", t.version || "未找到"),
          ),
        );
      }
      body.push(div("caption", "项目检查"));
      for (const c of data.checks) {
        const warn = c.missing.length || c.unavailable;
        body.push(
          div(
            "item",
            div(
              "row",
              div("dot " + (warn ? "warn" : "ok")),
              div("grow", h("strong", null, c.name), div("muted", c.detail)),
              div(
                warn ? "warn" : "ok",
                c.unavailable ? "不可用" : warn ? "缺少 " + c.missing.length + " 项" : "已检查",
              ),
            ),
            c.missing.length > 0 && h("pre", null, c.missing.join("\n")),
          ),
        );
      }
    }
    return h(
      "section",
      { className: "pd-workspace-doctor", style: { colorScheme: theme }, "aria-busy": !!busy },
      h("style", null, css),
      div(
        "row bar",
        div("grow", div("title", "环境体检"), div("muted clip", projectName || "当前项目")),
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
