import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { availableLoopbackPort, waitForFixtureBridge } from "../../harness/eval/memory/runner/bridge-fixture.mjs";

const ROOT = join(import.meta.dirname, "../../harness");

// The stub only supplies protocol responses. Real Bridge, AST/trust API, providers, Pi, SQLite and HTTP execute.
test("作品 · 生成、交互、批注、切换与重新打开", { timeout: 60000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "harness-resource-tabs-"));
  const state = join(root, "state");
  const home = join(root, "home");
  const repo = join(root, "repo");
  for (const path of [state, home, repo]) mkdirSync(path, { recursive: true });
  assert.ok(process.env.OPEN_ARTIFACTS_CLI, "请指定 Open Artifacts CLI");
  const { execFileSync } = await import("node:child_process");
  const env = {
    ...process.env,
    HOME: home,
    OPEN_ARTIFACTS_HOME: join(home, "oa"),
    OPEN_ARTIFACTS_PORT: "0",
    OPEN_ARTIFACTS_HARNESS: "cli",
    OPEN_ARTIFACTS_SESSION: "atlas",
  };
  const cli = (...args) =>
    execFileSync(process.execPath, [env.OPEN_ARTIFACTS_CLI, ...args], { cwd: repo, env, encoding: "utf8" });

  let stopBridge = async () => {};
  t.after(async () => {
    await stopBridge();
    try {
      cli("daemon", "stop");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  const publish = (title) =>
    JSON.parse(
      cli("artifact", JSON.stringify({ action: "publish", type_url: "open-artifacts://type/page", title })),
    );
  const first = publish("迭代计划"),
    second = publish("发布清单");
  for (const item of [first, second])
    writeFileSync(
      join(item.root, "index.html"),
      `<!doctype html><html lang="zh"><meta charset="UTF-8"><style>body{font:14px system-ui;color:#202822;background:#fff;padding:28px 18px}small{color:#64746c}h1{font-size:26px;letter-spacing:-.6px}label{display:block;padding:14px 0;border-bottom:1px solid #ecece9}input{accent-color:#287854;margin-right:10px}progress{width:100%;accent-color:#287854}</style><small>ATLAS　 /　 SPRINT 08</small><h1>${item === first ? "迭代计划" : "发布清单"}</h1><progress max="4" value="1"></progress><p id="count">已完成 1 / 4</p>${["确定本周范围", "核对接口契约", "完成浏览器验收", "整理发布说明"].map((x, i) => "<label><input type=checkbox " + (i ? "" : "checked") + ">" + x + "</label>").join("")}<script>onchange=()=>{const n=document.querySelectorAll(':checked').length;document.querySelector('progress').value=n;count.textContent='已完成 '+n+' / 4'}</script></html>`,
    );
  writeFileSync(join(repo, "result.json"), JSON.stringify(first));
  const calls = [];
  const requests = [];
  const stub = createServer((req, res) => {
    let input = "";
    req.on("data", (d) => (input += d));
    req.on("end", () => {
      if (req.method !== "POST") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"data":[]}');
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      requests.push(input);
      const tool = calls.shift();
      for (const [delta, finish_reason] of tool
        ? [
            [
              {
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: "call" + requests.length,
                    type: "function",
                    function: tool,
                  },
                ],
              },
              null,
            ],
            [{}, "tool_calls"],
          ]
        : [
            [
              {
                role: "assistant",
                content: input.includes("再创建一个发布清单")
                  ? "发布清单已生成，可在作品菜单中切换。"
                  : input.includes("请补充验收时间")
                    ? "已收到验收时间的修改请求。"
                    : input.includes("请生成交互版")
                      ? "本周计划已整理好，可以在右侧勾选任务。"
                      : "本周可以按范围、开发、验收和发布四个阶段推进。",
              },
              null,
            ],
            [{}, "stop"],
          ]) {
        res.write(
          `data: ${JSON.stringify({ id: "stub", object: "chat.completion.chunk", model: "stub", choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
        );
      }
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((resolve) => stub.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        stub.closeAllConnections();
        stub.close(resolve);
      }),
  );
  const choice = { providerId: "stub", modelId: "stub", effort: null };
  writeFileSync(
    join(state, "settings.json"),
    JSON.stringify({
      version: 3,
      revision: 0,
      defaults: { thread: choice, orchestrator: choice },
      providers: {
        stub: {
          revision: 0,
          spec: {
            id: "stub",
            name: "stub",
            chat: {
              protocol: "openai",
              baseUrl: `http://127.0.0.1:${stub.address().port}`,
              models: [{ id: "stub", contextWindow: 128000, maxOutputTokens: 1024 }],
            },
          },
        },
      },
    }),
  );
  writeFileSync(
    join(state, "auth.json"),
    JSON.stringify({ version: 2, providers: { stub: { revision: 0, apiKey: "stub-local-only" } } }),
  );
  const port = await availableLoopbackPort();
  const logs = [];
  const child = spawn(process.execPath, ["--experimental-strip-types", "src/bridge.ts"], {
    cwd: ROOT,
    env: {
      ...env,
      HARNESS_MEMORY_DIR: state,
      HOME: home,
      HARNESS_HOST: "127.0.0.1",
      HARNESS_PORT: String(port),
      HARNESS_MODS_SAFE: "0",
      HARNESS_MODS_DEV: "0",
      HARNESS_WORKSPACE_DIR: repo,
      HARNESS_THREAD_PROMPT_FILE: "",
      HARNESS_ORCHESTRATOR_PROMPT_FILE: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => logs.push(chunk.toString()));
  child.stderr.on("data", (chunk) => logs.push(chunk.toString()));
  stopBridge = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
      await exited;
      clearTimeout(timer);
    }
  };
  await waitForFixtureBridge(child, logs, port);
  const base = `http://127.0.0.1:${port}`;
  const json = async (path, body) => {
    const res = await fetch(
      base + path,
      body === undefined
        ? {}
        : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    );
    const text = await res.text();
    assert.equal(res.ok, true, `${path} (${res.status}): ${text}`);
    const value = JSON.parse(text);
    return value;
  };
  const project = await json("/projects", { name: "Atlas", repoDir: repo });
  const ids = ["open-artifacts-bridge"];
  const fs = await import("node:fs");
  async function reload() {
    for (const id of ids)
      fs.cpSync(join(import.meta.dirname, "../mods", id), state + "/mods/" + id, { recursive: true });
    // Reproduce a host that cannot prove the turn at turn.start.
    const entry = join(state, "mods", ids[0], "mod.mjs");
    const source = fs.readFileSync(entry, "utf8");
    const simulated = source.replace("turns.set(e.scope.issueId, e.turnId)", "turns.set(e.scope.issueId, null)");
    assert.notEqual(simulated, source);
    writeFileSync(entry, simulated);
    let v = await json("/mods");
    for (const m of v.mods.filter((m) => ids.includes(m.manifest.id.split("/")[1]))) {
      if (!m.trusted)
        v = await json("/mods/trust", {
          revision: v.revision,
          ref: m.ref,
          fingerprint: m.fingerprint,
          trusted: true,
        });
      if (!v.enabled.includes(m.ref))
        v = await json("/mods/enable", { revision: v.revision, ref: m.ref, enabled: true });
    }
    assert.deepEqual((await json("/mods/reload", {})).errors, []);
  }
  await reload();
  const initial = await json("/threads", { projectId: project.id, text: "规划本周迭代", worktree: false });
  const { chromium } = await import("../../harness/ui/node_modules/playwright/index.mjs");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const p = await browser.newPage({ viewport: { width: 1360, height: 820 } });
  p.setDefaultTimeout(8000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(base);
  const issueId = initial.thread.issueId;
  const ready = p.waitForResponse(
    (r) => r.url().includes("/mods/command") && r.request().postDataJSON().commandId === "cards",
  );
  await p.getByText("规划本周迭代", { exact: true }).last().click();
  await ready;
  const work = p.locator(".oa-work:visible");
  async function generate(item, text) {
    writeFileSync(join(repo, "result.json"), JSON.stringify(item));
    calls.push({ name: "bash", arguments: JSON.stringify({ command: "cat result.json" }) });
    if (item === first)
      calls.push({
        name: "browser",
        arguments: JSON.stringify({ command: { kind: "open", url: item.view_url } }),
      });
    await json("/thread/" + issueId + "/say", { text });
  }
  async function show(item) {
    await work.locator('iframe[src="' + item.view_url + '"]').waitFor();
    const shell = work.frameLocator("iframe");
    const page = shell.frameLocator("iframe").first().frameLocator("iframe").first();
    await page.getByText("核对接口契约").waitFor();
    return { shell, page };
  }
  async function dismissNotifications() {
    const close = p.getByRole("button", { name: /^关闭通知：/ }).first();
    while (await close.isVisible()) await close.click();
  }
  async function capture(name) {
    if (process.env.HARNESS_UI_SCREENSHOTS) {
      await p.mouse.move(1, 1);
      await p.screenshot({ path: join(process.env.HARNESS_UI_SCREENSHOTS, name + ".png") });
    }
  }
  try {
    await generate(first, "请生成交互版的迭代计划");
    const { shell, page } = await show(first);
    await page.getByText("核对接口契约").click();
    await page.getByText("已完成 2 / 4").waitFor();
    await shell.getByTitle("Message Harness about this artifact").waitFor();
    await dismissNotifications();
    await p.getByText("本周计划已整理好，可以在右侧勾选任务。", { exact: true }).last().waitFor();
    await capture("artifacts");
    assert.ok(requests.some((body) => body.includes("原生「作品」标签页展示")));
    assert.ok(requests.some((body) => body.includes("已转交 Harness 原生")));
    assert.equal(await p.getByText("接管", { exact: true }).count(), 0);
    const path = join(first.root, "index.html");
    writeFileSync(path, fs.readFileSync(path, "utf8").replace("确定本周范围", "确认迭代范围"));
    await page.getByText("确认迭代范围").waitFor();
    await shell.getByTitle("Message Harness about this artifact").click();
    await shell.locator("textarea").fill("请补充验收时间");
    await shell.getByText("Send to Harness", { exact: true }).click();
    await p.getByText("迭代计划 · 修改请求", { exact: true }).waitFor({ timeout: 20000 });
    assert.ok(requests.some((body) => body.includes("请补充验收时间")));
    await p.getByTitle("收起资源工作区").click();
    await work.waitFor({ state: "hidden" });
    await generate(second, "再创建一个发布清单");
    await show(second);
    await dismissNotifications();
    await work.getByTitle("切换作品").click();
    await capture("artifacts-menu");
    await work.getByTitle("迭代计划", { exact: true }).click();
    await show(first);
    await p.getByTitle("关闭 作品", { exact: true }).click();
    await work.waitFor({ state: "hidden" });
    await p.locator(".oa-card").filter({ hasText: "发布清单" }).first().click();
    await show(second);
    const saved = await json("/inbound/bindings?source=open-artifacts");
    assert.equal(saved.bindings.length, 2);
    assert.ok(saved.bindings.every((b) => b.metadata.turnId === null));
    await p.reload();
    await p.locator(".oa-card").filter({ hasText: "发布清单" }).first().waitFor();
    assert.equal(await work.count(), 0);
    assert.deepEqual(errors, []);
  } catch (err) {
    console.log((await p.locator("body").innerText()).slice(-450), errors, logs.join("").slice(-520));
    await capture("oa-error");
    throw err;
  }
});
