import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "../../harness/ui");
const require = createRequire(resolve(root, "package.json"));
const { chromium } = require("playwright");
const { build } = require("vite");

test("顾问开关订阅 advisor_state，不再轮询或订阅回合事件", async (t) => {
  const entry = resolve(root, "advisor-ui-fixture.js");
  const [bundle] = await build({
    root, configFile: false, logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{
      name: "advisor-ui-fixture",
      resolveId: id => id === entry ? entry : null,
      load: id => id === entry ? `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import createMod from "../../harness-mods-marketplace/mods/advisor/ui.js";
        const h = React.createElement;
        const calls = [];
        let listener = null;
        const host = {
          React,
          invokeCommand(name) {
            calls.push(["command", name]);
            return Promise.resolve({ output: { enabled: false } });
          },
          events: { subscribe(name) { calls.push(["event", name]); return () => {}; } },
          storage: {
            subscribe(key, cb, options) {
              calls.push(["subscribe", key, options]);
              listener = cb;
              cb({ found: true, value: { enabled: true }, revision: 1 });
              return () => { calls.push(["off"]); listener = null; };
            },
          },
        };
        const mod = createMod(host);
        window.__probe = { calls, push: entry => listener && listener(entry) };
        window.__root = createRoot(document.querySelector("#chip"));
        window.__root.render(h(mod.chips.advisor, {}));
      ` : null,
    }],
    build: { write: false, lib: { entry, formats: ["iife"], name: "Fixture" } },
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  await page.setContent('<body><div id="chip"></div></body>');
  await page.evaluate(() => {
    window.__intervals = [];
    const real = window.setInterval;
    window.setInterval = (fn, delay, ...rest) => {
      window.__intervals.push(delay);
      return real(fn, delay, ...rest);
    };
  });
  await page.addScriptTag({ content: bundle.output[0].code });

  const button = page.locator("#chip button");
  await button.waitFor({ state: "attached" });
  // emitInitial 的初值已经到达：enabled=true。
  assert.equal(await button.getAttribute("aria-pressed"), "true");
  const calls = await page.evaluate(() => window.__probe.calls);
  assert.deepEqual(calls.filter(call => call[0] === "subscribe"), [["subscribe", "advisor_state", { emitInitial: true }]]);
  assert.equal(calls.some(call => call[0] === "command" && call[1] === "state"), false);
  assert.equal(calls.some(call => call[0] === "event"), false);
  assert.deepEqual(await page.evaluate(() => window.__intervals), []);

  // 宿主推送新值后开关跟随；found=false 按关闭处理。
  await page.evaluate(() => window.__probe.push({ found: true, value: { enabled: false }, revision: 2 }));
  assert.equal(await button.getAttribute("aria-pressed"), "false");
  await page.evaluate(() => window.__probe.push({ found: false, revision: 3 }));
  assert.equal(await button.getAttribute("aria-pressed"), "false");
  await page.evaluate(() => window.__probe.push({ found: true, value: { enabled: true }, revision: 4 }));
  assert.equal(await button.getAttribute("aria-pressed"), "true");

  // 点击仍走 toggle 命令。
  await button.click();
  const afterClick = await page.evaluate(() => window.__probe.calls);
  assert.equal(afterClick.some(call => call[0] === "command" && call[1] === "toggle"), true);

  // 卸载时退订。
  await page.evaluate(async () => { window.__root.unmount(); await new Promise(r => setTimeout(r, 0)); });
  const afterUnmount = await page.evaluate(() => window.__probe.calls);
  assert.equal(afterUnmount.some(call => call[0] === "off"), true);
});
