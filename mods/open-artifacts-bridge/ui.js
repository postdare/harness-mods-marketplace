const types = {
  page: "交互页面",
  docs: "文档",
  slides: "演示文稿",
  design: "设计",
  sheets: "表格",
  whiteboard: "白板",
  data: "数据看板",
  motion: "动效",
};
const css = `
.oa-work,.oa-card {
  color:var(--text-primary); font:400 calc(12px * var(--fs-scale,1))/1.5 var(--font-sans,system-ui);
  min-width:0; text-align:left;
  & svg {flex:none}
  & .grow {min-width:0;flex:1}
  & .cut {white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  & .sub {font-size:.93em;color:var(--text-muted)}
  & :focus-visible {outline:1.5px solid var(--accent);outline-offset:1px}
}
.oa-card {
  display:flex; align-items:center; gap:12px; width:min(100%,390px); padding:12px;
  cursor:pointer;border-radius:12px; background:var(--surface-1);border:1px solid var(--border);
  &:hover {background:var(--ghost-hover);border-color:var(--border-strong)}
  & .cover {display:grid;place-items:center;width:38px;height:42px;background:var(--surface-2);border:1px solid var(--border);border-radius:7px}
  & strong {display:block;font-weight:550;font-size:1.07em;margin-bottom:2px}
}
.oa-work {
  display:flex;flex-direction:column;flex:1;min-height:0;position:relative;
  & .bar {display:flex;align-items:center;gap:3px;order:2;padding:4px 8px;border-top:1px solid var(--border);color:var(--text-secondary);background:var(--surface-0)}
  & button,& a {display:flex;min-width:0;align-items:center;gap:7px;min-height:30px;justify-content:center;
    color:inherit;background:transparent;cursor:pointer;padding:5px 7px;border-radius:7px;font:inherit;text-decoration:none}
  & button:hover,& a:hover,& [aria-expanded=true] {background:var(--ghost-hover)}
  & .menu {position:absolute;z-index:2;bottom:40px;left:9px;right:9px;max-height:calc(100% - 56px);overflow:auto;
    padding:5px;background:var(--surface-popover);box-shadow:var(--shadow-float);border-radius:11px;border:1px solid var(--border)}
  & .menu button {width:100%;justify-content:flex-start;text-align:left;padding:8px}
  & .menu .heading {padding:8px 9px 4px}
  & .more {left:auto;width:min(225px,94%)}
  & .selected {background:var(--ghost-hover)}
  & .empty {margin:auto;display:grid;justify-items:center;text-align:center;gap:10px;padding:30px;max-width:325px}
  & iframe {width:100%;flex:1;min-height:0;border:0;background:var(--surface-1)}
  & .notice {padding:7px 14px;color:var(--text-secondary);border-bottom:1px solid var(--border)}
}`;

function frameUrl(item) {
  if (!item?.view) return null;
  try {
    const url = new URL(item.view);
    const id = item.key.split("/").pop();
    if (
      !/^art_[\w-]+$/.test(id) ||
      url.protocol !== "http:" ||
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      !url.port ||
      url.origin === location.origin ||
      url.username ||
      url.password ||
      url.pathname !== "/a/" + id
    )
      return null;
    return url.origin + url.pathname;
  } catch {
    return null;
  }
}

export default function createMod({ React, invokeCommand, events, openTab, modUi, storage }) {
  const { createElement: h, useState, useEffect, useRef } = React;
  const icon = (d, size = 16) =>
    h(
      "svg",
      {
        width: size,
        height: size,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.65,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        "aria-hidden": true,
      },
      h("path", { d }),
    );
  const works = icon("M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5");
  const arrow = icon("M6 18 18 6M7 6h11v11");
  const refresh = icon("M20 5v6h-6M4 19v-6h6M5 9a8 8 0 0 1 14-2l1 4M4 13l1 4a8 8 0 0 0 14-2");
  const div = (className, ...children) => h("div", { className }, ...children);
  const style = () => h("style", null, css);
  const listeners = new Set();
  let guard = () => true;
  let selection = null;
  let cards;
  const opened = new Set();

  function reveal(key, issueId) {
    if (opened.has(key)) return;
    opened.add(key);
    if (opened.size > 128) opened.delete(opened.values().next().value);
    if (!unsynced() && openTab?.("artifacts", issueId)) {
      selection = key;
      notify();
    }
  }
  let unsynced = () => false;
  let request = 0;
  const notify = () => {
    for (const fn of listeners) fn();
  };
  async function command(name, arg = "") {
    const result = await invokeCommand(name, arg);
    if (!result.output) throw new Error(result.error || "无法读取作品");
    return result.output;
  }
  async function sync() {
    const seq = ++request;
    try {
      const { items } = await command("cards");
      if (seq !== request) return;
      cards = items;
      notify();
    } catch {
      if (seq === request) request = 0;
    }
  }
  // Only a delivery with an unproven turn needs the subsequent tool event.
  const pending = new Map();
  const off = modUi.onSignal("published", ({ issueId, value }) => {
    if (!issueId) return;
    const { key, call } = JSON.parse(value);
    if (call) {
      pending.set(JSON.stringify([issueId, call]), key);
      if (pending.size > 64) pending.delete(pending.keys().next().value);
    }
    reveal(key, issueId);
    if (!call) void sync();
  });
  const offTool = events.subscribe("tool.finished", async (event) => {
    if (!pending.size || event?.scope?.kind !== "thread" || !event.toolCallId) return;
    const issue = event.scope.id,
      call = event.toolCallId,
      turn = event.turnId;
    const id = JSON.stringify([issue, call]);
    const key = pending.get(id);
    if (!key) return;
    pending.delete(id);
    if (turn) {
      try {
        await storage.set("turn:" + key.split("/").pop(), { issue, call, turn });
      } catch {
        /* The preview stays available even if storage is unavailable. */
      }
    }
    await sync();
  });
  function useLibrary() {
    const [, setVersion] = useState(0);
    useEffect(() => {
      const listener = () => setVersion((n) => n + 1);
      listeners.add(listener);
      if (!cards && !request) sync();
      return () => listeners.delete(listener);
    }, []);
  }
  function Footer({ turnId, host }) {
    useLibrary();
    const items = cards?.filter((item) => item.turnId === turnId);
    if (!items?.length) return null;
    return h(
      React.Fragment,
      null,
      style(),
      ...items.map((item) =>
        h(
          "button",
          {
            key: item.key,
            className: "oa-card",
            type: "button",
            onClick: () => {
              if (!guard()) return;
              if (!openTab?.("artifacts", item.issueId)) {
                host.log?.("请在当前讨论串的资源工作区打开「作品」");
                return;
              }
              selection = item.key;
              notify();
            },
          },
          div("cover", works),
          div("grow", h("strong", { className: "cut" }, item.title), div("sub", types[item.type] || "作品")),
          arrow,
        ),
      ),
    );
  }

  function Workspace({ scope, host, theme }) {
    useLibrary();
    const [data, setData] = useState(null);
    const [menu, setMenu] = useState("");
    const [error, setError] = useState("");
    const [version, setVersion] = useState(0);
    const [loading, setLoading] = useState(true);
    const root = useRef(null);
    const frame = useRef(null);
    const unsaved = useRef(false);
    const [timeout, setTimeoutNotice] = useState(false);
    const issue = scope?.kind === "thread" ? scope.id : null;
    const items = data?.items || [];
    const active =
      items.find((item) => item.key === selection) || items.find((item) => item.issueId === issue) || items[0];
    const url = frameUrl(active);
    useEffect(() => {
      let current = true;
      setError("");
      command("library")
        .then((value) => {
          if (current) setData(value);
        })
        .catch((e) => {
          if (current) setError(e.message);
        });
      return () => {
        current = false;
      };
    }, [version, selection]);
    useEffect(() => {
      if (!menu) return;
      const close = (e) => {
        if (e.key === "Escape" || (e.type === "pointerdown" && !root.current?.contains(e.target))) setMenu("");
      };
      document.addEventListener("pointerdown", close);
      document.addEventListener("keydown", close);
      window.addEventListener("blur", closeMenu);
      function closeMenu() {
        setMenu("");
      }
      return () => {
        document.removeEventListener("pointerdown", close);
        document.removeEventListener("keydown", close);
        window.removeEventListener("blur", closeMenu);
      };
    }, [menu]);
    function connect() {
      if (!url) return;
      frame.current?.contentWindow?.postMessage(
        {
          openArtifacts: "host_hello",
          agentName: "Harness",
          caps: { toolbar: true, switcher: true },
          theme: { scheme: theme },
        },
        new URL(url).origin,
      );
    }
    useEffect(() => {
      connect();
    }, [theme]);
    useEffect(() => {
      if (!url) return;
      setLoading(true);
      unsaved.current = false;
      setTimeoutNotice(false);
      const timer = setTimeout(() => {
        setLoading(false);
        setTimeoutNotice(true);
      }, 12000);
      function receive(e) {
        if (
          e.source !== frame.current?.contentWindow ||
          e.origin !== new URL(url).origin ||
          e.data?.artifact !== active.key
        )
          return;
        if (e.data.openArtifacts === "saved") unsaved.current = !!e.data.leaveLosesWork;
        if (e.data.openArtifacts === "shell_ready" || e.data.openArtifacts === "shell_hello") {
          clearTimeout(timer);
          setLoading(false);
          setTimeoutNotice(false);
        }
      }
      window.addEventListener("message", receive);
      return () => {
        clearTimeout(timer);
        window.removeEventListener("message", receive);
      };
    }, [url, version]);
    function canLeave() {
      return !unsaved.current || window.confirm("当前作品包含未保存的修改，确定离开？");
    }
    useEffect(() => {
      guard = canLeave;
      unsynced = () => unsaved.current;
      return () => {
        guard = () => true;
        unsynced = () => false;
      };
    }, []);
    const btn = (label, child, action, props = {}) =>
      h("button", { type: "button", title: label, "aria-label": label, onClick: action, ...props }, child);
    const retry = () => {
      if (!canLeave()) return;
      setMenu("");
      setVersion((n) => n + 1);
    };
    const toggle = (name) => () => setMenu(menu === name ? "" : name);
    const entries = [];
    for (const own of [true, false]) {
      const group = items.filter((x) => (x.issueId === issue) === own);
      if (!group.length) continue;
      entries.push(div("sub heading", own ? "当前讨论串" : "项目作品"));
      for (const item of group)
        entries.push(
          btn(
            item.title,
            h(
              React.Fragment,
              null,
              works,
              div(
                "grow",
                div("cut", item.title),
                div("sub cut", [types[item.type] || "作品", item.thread].filter(Boolean).join(" · ")),
              ),
              item === active && icon("m5 12 4 4L19 6"),
            ),
            () => {
              if (!canLeave()) return;
              selection = item.key;
              notify();
              setMenu("");
            },
            { key: item.key, className: item === active ? "selected" : "" },
          ),
        );
    }
    return h(
      "section",
      { ref: root, className: "oa-work" },
      style(),
      div(
        "bar",
        btn(
          "切换作品",
          h(
            React.Fragment,
            null,
            works,
            div("cut", items.length ? "作品 · " + items.length : "作品"),
            icon("m6 15 6-6 6 6", 13),
          ),
          toggle("list"),
          { "aria-expanded": menu === "list", disabled: !items.length },
        ),
        div("grow"),
        btn("刷新作品", refresh, retry),
        url &&
          h(
            "a",
            {
              href: url,
              target: "_blank",
              rel: "noopener noreferrer",
              title: "在浏览器打开",
              "aria-label": "在浏览器打开",
            },
            arrow,
          ),
        btn("更多操作", icon("M5 12h.5M12 12h.5M19 12h.5", 18), toggle("more"), {
          "aria-expanded": menu === "more",
        }),
      ),
      menu === "list" && div("menu", ...entries),
      menu === "more" &&
        div(
          "menu more",
          url &&
            btn("复制链接", "复制链接", () => {
              host.copyText?.(url);
              setMenu("");
            }),
          active &&
            btn("返回所属讨论串", "返回所属讨论串", () => {
              host.openThread?.(active.issueId);
              setMenu("");
            }),
          data &&
            btn("批注转发", data.paused ? "恢复批注转发" : "暂停批注转发", async () => {
              setMenu("");
              try {
                setData({ ...data, ...(await command("listen", data.paused ? "resume" : "pause")) });
              } catch (e) {
                setError(e.message);
              }
            }),
        ),
      (error || data?.paused || data?.pollError) &&
        div("notice", error || (data.paused ? "批注转发已暂停" : data.pollError)),
      url && timeout && div("notice", "作品暂未响应，请刷新或在浏览器打开。"),
      url
        ? h(
            React.Fragment,
            null,
            loading && div("sub notice", "正在载入作品…"),
            h("iframe", {
              ref: frame,
              key: url + ":" + version,
              title: active.title,
              src: url,
              referrerPolicy: "no-referrer",
              sandbox: "allow-scripts allow-same-origin allow-forms allow-downloads allow-popups",
              allow: "fullscreen; clipboard-write",
              onLoad: connect,
            }),
          )
        : div(
            "empty",
            works,
            h(
              "strong",
              null,
              error
                ? "作品暂时不可用"
                : !data
                  ? "正在读取作品…"
                  : active
                    ? "无法在本机预览"
                    : "这里会显示你生成的作品",
            ),
            div(
              "sub",
              active
                ? "请确认作品仍在本机 Open Artifacts 库中。"
                : data
                  ? "在讨论串中让助手创建页面、文档或演示文稿。"
                  : "",
            ),
            (error || data) && btn("重新加载", "重新加载", retry),
          ),
    );
  }
  return {
    tabViews: { artifacts: Workspace },
    messageFooterViews: { artifacts: Footer },
    dispose: () => {
      off();
      offTool();
    },
  };
}
