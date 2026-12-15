import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "../../harness/ui");
const require = createRequire(resolve(root, "package.json"));
const { chromium } = require("playwright");
const { build } = require("vite");

test("雾湖开启时用量面板贴住按钮，不撑开输入区滚动范围", async (t) => {
  const entry = resolve(root, "context-usage-fixture.js");
  const [bundle] = await build({
    root, configFile: false, logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [{
      name: "context-usage-fixture",
      resolveId: id => id === entry ? entry : null,
      load: id => id === entry ? `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import meter from "../../harness-mods-marketplace/mods/context-usage/ui.js";
        import lake from "../../harness-mods-marketplace/mods/mist-lake/ui.js";
        const h = React.createElement;
        createRoot(document.querySelector("aside")).render(h(lake({React})["overlay.ambient"], {visible:true}));
        createRoot(document.querySelector("#chip")).render(h(meter({React,state:{use:()=>({data:null}),refresh(){}}}).chips["ctx-usage"], {scope:{kind:"project",id:"p"}}));
      ` : null,
    }],
    build: { write: false, lib: { entry, formats: ["iife"], name: "Fixture" } },
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  await page.setContent(`
    <body class="app-shell" style="margin:0;overflow:hidden">
      <aside data-mod-slot="overlay.ambient"></aside>
      <main id="workspace" style="position:absolute;left:240px;top:580px;width:1000px;display:grid;grid-template-columns:1fr 1fr;overflow-y:auto">
        <form class="cds-composer" style="position:relative;padding-top:40px;height:90px">
          <span id="chip" style="display:flex;overflow:hidden;width:22px"></span>
          <span id="probe" style="position:fixed;left:20px;top:30px;width:1px;height:1px"></span>
        </form>
        <section aria-label="线程"></section>
      </main>
    </body>`);
  await page.evaluate(() => { window.fetch = async () => ({ok:false}); });
  await page.addStyleTag({ content: readFileSync(resolve(root, "src/mods/ambient.css"), "utf8") });
  await page.addScriptTag({ content: bundle.output[0].code });
  const button = page.locator(".cu-meter-button");
  const panel = page.locator(".cu-meter-popover");
  await page.locator(".mist-lake").waitFor({ state: "attached" });
  assert.deepEqual(await page.locator("#probe").boundingBox(), { x: 20, y: 30, width: 1, height: 1 });
  assert.equal(await page.locator("form").evaluate(el => getComputedStyle(el, "::before").backdropFilter), "blur(14px)");

  // 同时覆盖当前雾湖和直接模糊输入框的旧版主题。
  for (const [legacy, split] of [[false, false], [false, true], [true, true]]) {
    await page.locator("#chip").evaluate((el, split) => {
      el.style.marginLeft = split ? "auto" : "0";
      el.style.marginRight = split ? "40px" : "0";
    }, split);
    if (legacy) await page.addStyleTag({ content: ".cds-composer { backdrop-filter: blur(14px) }" });
    await button.hover();
    await panel.waitFor();
    const anchor = await button.boundingBox();
    const box = await panel.boundingBox();
    const expectedLeft = split ? anchor.x + anchor.width - box.width : anchor.x;
    assert.equal(box.x, expectedLeft);
    assert.ok(box.x + box.width <= (await page.locator("section").boundingBox()).x);
    assert.equal(box.y + box.height, anchor.y - 8);
    assert.equal(await page.locator("main").evaluate(el => el.scrollHeight - el.clientHeight), 0);
    const positions = await panel.evaluate(async el => {
      const samples = new Set();
      for (let frame = 0; frame < 40; frame++) {
        await new Promise(requestAnimationFrame);
        const rect = el.getBoundingClientRect();
        samples.add(JSON.stringify([rect.left, rect.bottom]));
      }
      return [...samples];
    });
    assert.deepEqual(positions, [JSON.stringify([expectedLeft, anchor.y - 8])]);
    await panel.hover();
    await page.mouse.move(10, 10);
    await panel.waitFor({ state: "detached" });
    await button.click();
    await panel.waitFor();
    assert.deepEqual(await panel.boundingBox(), box);
    await page.mouse.click(10, 10);
    await panel.waitFor({ state: "detached" });
  }
});
