export default function createMod({ React, storage }) {
  const { createElement: h, useState, useEffect } = React;
  const format = (n) =>
    n < 1024 ? n + " B" : n < 1048576 ? (n / 1024).toFixed(1) + " KiB" : (n / 1048576).toFixed(2) + " MiB";
  function Panel() {
    const [days, setDays] = useState({});
    const [options, setOptions] = useState(null);
    const [range, setRange] = useState(7);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    useEffect(() => {
      const stats = storage.subscribe("stats", (e) => setDays(e.value?.days ?? {}), { emitInitial: true });
      const prefs = storage.subscribe("options", (e) => setOptions(e.value ?? {}), { emitInitial: true });
      return () => {
        stats();
        prefs();
      };
    }, []);
    async function change(name, value) {
      setBusy(true);
      setError("");
      try {
        await storage.set("options", { ...options, [name]: value });
      } catch {
        setError("保存失败，请重试");
      } finally {
        setBusy(false);
      }
    }
    const rows = {};
    const trend = Array.from({ length: range }, (_, i) => {
      const day = new Date(Date.now() - (range - i - 1) * 86400000).toISOString().slice(0, 10);
      let saved = 0;
      for (const [name, counters] of Object.entries(days[day] ?? {})) {
        const row = (rows[name] ??= {});
        for (const [k, v] of Object.entries(counters)) row[k] = (row[k] ?? 0) + v;
        saved += counters.saved;
      }
      return { day, saved };
    });
    const all = Object.entries(rows).sort((a, b) => b[1].total - a[1].total);
    const saved = trend.reduce((n, d) => n + d.saved, 0);
    const total = all.reduce((n, [, r]) => n + r.total, 0);
    const peak = Math.max(1, ...trend.map((d) => d.saved));
    const line = {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      flexWrap: "wrap",
    };
    const color = "var(--accent, #3981ce)";
    return h(
      "section",
      {
        style: {
          padding: 18,
          overflow: "auto",
          height: "100%",
          fontSize: "calc(12px * var(--fs-scale,1))",
          lineHeight: 1.8,
          fontVariantNumeric: "tabular-nums",
        },
      },
      h(
        "header",
        { style: line },
        h("strong", { style: { fontSize: "1.25em" } }, "Token Saver"),
        h(
          "select",
          { value: range, "aria-label": "统计周期", onChange: (e) => setRange(Number(e.target.value)) },
          ...[1, 7, 30].map((d) => h("option", { key: d, value: d }, d === 1 ? "今日" : "近 " + d + " 天")),
        ),
      ),
      h("div", { style: { marginTop: 18 } }, "减少的工具文本 · UTC"),
      h(
        "div",
        { style: line },
        h("strong", { style: { fontSize: "2em" } }, format(saved)),
        h("strong", null, total ? ((100 * saved) / total).toFixed(1) + "%" : "—"),
      ),
      h("div", null, "约 " + Math.round(saved / 4).toLocaleString() + " Token · 原始 " + format(total)),
      h(
        "div",
        { style: { ...line, flexWrap: "nowrap", alignItems: "end", height: 52, gap: 3, margin: "12px 0" } },
        ...trend.map((d) =>
          h("div", {
            key: d.day,
            title: d.day + " · " + format(d.saved),
            style: {
              flex: 1,
              height: Math.max(2, (50 * d.saved) / peak),
              background: color,
              opacity: d.saved ? 0.8 : 0.2,
              borderRadius: 2,
            },
          }),
        ),
      ),
      h(
        "p",
        { style: { opacity: 0.7 } },
        "按请求准备次数累计，含历史重读。按 4 字节约 1 Token 估算，未扣除原文取回开销，不能换算为账单节省。",
      ),
      h("h3", null, "来源与优化机会"),
      !total && h("p", null, "等待本项目首次工具请求"),
      ...all.map(([name, r]) =>
        h(
          "div",
          { key: name, style: { marginBottom: 10 } },
          h(
            "div",
            { style: line },
            h("strong", null, name),
            h("span", null, format(r.total) + " → " + format(r.total - r.saved)),
          ),
          h(
            "div",
            { style: { opacity: 0.7 } },
            r.hits + " / " + r.count + " 块已精简 · " + r.large + " 块 ≥ 8 KiB",
          ),
        ),
      ),
      h("h3", null, "项目策略"),
      ...[
        ["analyze", "仅分析", false],
        ["build", "精简通过记录前缀", true],
        ["repeat", "连续重复日志", true],
        ["paths", "合并重复文件与目录前缀", true],
        ["dedupe", "引用完全相同的工具输出", true],
        ["json", "JSON 空白精简", true],
        ["large", "折叠长搜索结果", false],
      ].map(([key, label, def]) =>
        h(
          "label",
          { key, style: { ...line, minHeight: 32 } },
          label,
          h("input", {
            type: "checkbox",
            style: { accentColor: color },
            checked: options?.[key] ?? def,
            disabled: !options || busy || (key !== "analyze" && options.analyze),
            onChange: (e) => change(key, e.target.checked),
          }),
        ),
      ),
      h("small", null, "调整后下一次请求生效，可能影响历史前缀缓存。"),
      error && h("p", { role: "alert" }, error),
    );
  }
  return { tabViews: { main: (props) => h(Panel, { key: props.projectId }) } };
}
