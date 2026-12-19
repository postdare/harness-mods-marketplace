import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "../../harness/ui");
const require = createRequire(resolve(root, "package.json"));
const { chromium } = require("playwright");
const { build } = require("vite");

test("Token Saver 窄面板显示与策略切换", async (t) => {
  const entry = resolve(root, "token-saver-fixture.js");
  const [bundle] = await build({
    root,
    configFile: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "token-saver-fixture",
        resolveId: (id) => (id === entry ? entry : null),
        load: (id) =>
          id === entry
            ? `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import mod from "../../harness-mods-marketplace/mods/token-saver/ui.js";
        const day=new Date().toISOString().slice(0,10);
        const values={stats:{days:{[day]:{bash:{total:4096,saved:2048,count:2,hits:1,large:0}}}}};
        const listeners={};
        const storage={subscribe(k,f){listeners[k]=f;f({value:values[k]});return ()=>delete listeners[k]},
          async set(k,v){listeners[k]({value:v})}};
        createRoot(document.body).render(React.createElement(mod({React,storage}).tabViews.main,{}));
      `
            : null,
      },
    ],
    build: { write: false, lib: { entry, formats: ["iife"], name: "Fixture" } },
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 720 } });
  page.setDefaultTimeout(3000);
  await page.addScriptTag({ content: bundle.output[0].code });
  await page.getByText("50.0%").waitFor();
  const dedupe = page.getByLabel("引用完全相同的工具输出");
  assert.ok(await dedupe.isChecked());
  await dedupe.uncheck();
  assert.ok(!(await dedupe.isChecked()));
  const paths = page.getByLabel("合并重复文件与目录前缀");
  assert.ok(await paths.isChecked());
  await paths.uncheck();
  assert.ok(!(await paths.isChecked()));
  assert.ok(!(await page.getByLabel("折叠长搜索结果").isChecked()));
  await page.getByLabel("仅分析").check();
  assert.ok(await page.getByLabel("连续重复日志").isDisabled());
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
});
