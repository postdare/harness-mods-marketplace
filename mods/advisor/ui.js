// Browser side of the Advisor Mod.
//
// Two surfaces:
// - `messageFooterViews.advisor`: the advisory card under the turn it belongs to.
// - `chips.advisor`: the toolbar eye that shows whether the advisor is on for this project.
//
// Both read Bridge state through `host.invokeCommand`; nothing here mutates host state directly.

export default function createMod(host) {
  const React = host.React;
  const h = React.createElement;
  /** turnId -> advisory | null, so a re-render does not ask again. */
  const cache = new Map();

  const LABELS = { nit: "Nit", concern: "Concern" };

  const EYE_OPEN = "M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z";
  const EYE_PUPIL = "M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6z";
  const EYE_SLASH = "M4 4l16 16";

  function icon(paths) {
    return h("svg", {
      viewBox: "0 0 24 24",
      width: 14,
      height: 14,
      fill: "none",
      stroke: "currentColor",
      strokeWidth: 1.8,
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": true,
    }, paths.map((d) => h("path", { key: d, d })));
  }

  function AdvisorChip() {
    const [enabled, setEnabled] = React.useState(null);
    const [busy, setBusy] = React.useState(false);
    const [hover, setHover] = React.useState(false);

    const refresh = React.useCallback(() => {
      host.invokeCommand("state").then((outcome) => {
        const output = outcome && outcome.output;
        if (output && typeof output.enabled === "boolean") setEnabled(output.enabled);
      }).catch(() => {});
    }, []);

    React.useEffect(() => {
      let alive = true;
      const load = () => { if (alive) refresh(); };
      load();
      // 斜杠命令或另一个输入框里的眼睛也能改开关：回合结算时重读，并定时兜底同步。
      const off = host.events.subscribe("turn.settled", load);
      const timer = setInterval(load, 3000);
      return () => { alive = false; off(); clearInterval(timer); };
    }, [refresh]);

    const toggle = () => {
      if (busy) return;
      setBusy(true);
      host.invokeCommand("toggle").then(refresh).catch(() => {}).finally(() => setBusy(false));
    };

    const on = enabled === true;
    const label = on ? "顾问已开启，点击关闭" : "顾问已关闭，点击开启";
    return h("button", {
      type: "button",
      onClick: toggle,
      disabled: busy,
      title: label,
      "aria-label": label,
      "aria-pressed": on,
      onMouseEnter: () => setHover(true),
      onMouseLeave: () => setHover(false),
      style: {
        position: "relative",
        display: "inline-grid",
        placeItems: "center",
        width: "28px",
        height: "28px",
        padding: 0,
        border: "none",
        borderRadius: "999px",
        background: hover ? "var(--ghost-hover)" : "transparent",
        color: on ? "var(--text-primary)" : "var(--text-secondary)",
        opacity: busy ? 0.5 : on ? 1 : 0.55,
        cursor: "pointer",
        transition: "background 120ms ease, opacity 120ms ease",
      },
    },
      icon(on ? [EYE_OPEN, EYE_PUPIL] : [EYE_OPEN, EYE_SLASH]),
      on ? h("span", {
        "aria-hidden": true,
        style: {
          position: "absolute",
          top: "5px",
          right: "5px",
          width: "5px",
          height: "5px",
          borderRadius: "999px",
          background: "var(--accent, var(--clay))",
        },
      }) : null,
    );
  }

  function AdvisorCard({ turnId }) {
    const [advice, setAdvice] = React.useState(null);

    React.useEffect(() => {
      if (!turnId) return undefined;
      let alive = true;
      const load = (force) => {
        if (!force && cache.has(turnId)) {
          setAdvice(cache.get(turnId));
          return;
        }
        host.invokeCommand("advice", turnId).then((outcome) => {
          const output = outcome && outcome.output;
          const value = output && output.found ? output.advisory : null;
          cache.set(turnId, value);
          if (alive) setAdvice(value);
        }).catch(() => {});
      };
      load(false);
      // The Bridge writes the advisory before the turn settles, so a footer
      // mounted while the turn was still running has to look again on settle.
      const off = host.events.subscribe("turn.settled", (payload) => {
        if (payload && payload.turnId === turnId) load(true);
      });
      return () => { alive = false; off(); };
    }, [turnId]);

    if (!advice || !advice.text) return null;
    const concern = advice.severity === "concern";
    const accent = concern ? "var(--status-warn)" : "var(--text-secondary)";
    return h("div", {
      style: {
        width: "100%",
        boxSizing: "border-box",
        border: "1px solid var(--border)",
        borderLeft: `3px solid ${accent}`,
        borderRadius: "8px",
        background: "var(--surface-1)",
        padding: "10px 12px",
        fontSize: "calc(12px * var(--fs-scale))",
        lineHeight: 1.6,
      },
    },
      h("div", { style: { display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" } },
        h("span", { style: { fontWeight: 600, color: accent } }, LABELS[advice.severity] ?? LABELS.nit),
        h("span", { style: { marginLeft: "auto", color: "var(--text-secondary)" } }, "Advisor"),
      ),
      h("div", { style: { whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: "var(--text-primary)" } }, advice.text),
    );
  }

  return {
    messageFooterViews: { advisor: AdvisorCard },
    chips: { advisor: AdvisorChip },
  };
}
