import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { availableLoopbackPort, waitForFixtureBridge } from "../../harness/eval/memory/runner/bridge-fixture.mjs";

const ROOT = join(import.meta.dirname, "../../harness");

// The stub only supplies protocol responses. Real Bridge, AST/trust API, providers, Pi, SQLite and HTTP execute.
test("Todo · command palette and project model tool", { timeout: 60000 }, async (t) => {
  const root = mkdtempSync(join(process.env.HARNESS_MEMORY_DIR || tmpdir(), "todo-"));
  const state = join(root, "state");
  const home = join(root, "home");
  const repo = join(root, "repo");
  for (const path of [state, home, repo]) mkdirSync(path, { recursive: true });
  const { createProjectDatabase } = await import("../../harness/src/repos/database.ts");
  createProjectDatabase(join(state, "projects.sqlite"));
  let receiveResult;
  const stub = createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      if (req.method !== "POST") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"data":[]}');
        return;
      }
      const body = JSON.parse(raw);
      const tool = body.tools?.find(t => t.function.name.endsWith("__list_project_todos"));
      const result = body.messages?.find(m => m.role === "tool" && m.tool_call_id === "call_todo");
      if (result) receiveResult(result.content);
      const call = tool && !result && raw.includes("查询项目待办");
      const deltaBody = call ? { role: "assistant", tool_calls: [{ index: 0, id: "call_todo", type: "function",
        function: { name: tool.function.name, arguments: JSON.stringify({ includeCompleted: raw.includes("含已完成") }) } }] } : { role: "assistant", content: "STUB_OK" };
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const [delta, finish_reason] of [[deltaBody, null], [{}, call ? "tool_calls" : "stop"]]) {
        res.write(
          `data: ${JSON.stringify({ id: "stub", object: "chat.completion.chunk", model: "stub", choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
        );
      }
      res.write(
        'data: {"id":"stub","object":"chat.completion.chunk","model":"stub","choices":[],"usage":{"prompt_tokens":120,"completion_tokens":8,"total_tokens":128}}\n\n',
      );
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
      version: 3, projects: {}, imageDefault: null, fastDefault: null, maxTurns: 256, autoCompactWindow: null, lanAccess: { enabled: false, trustedClients: [] },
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
      ...process.env,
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
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
      await exited;
      clearTimeout(timer);
    }
    rmSync(root, { recursive: true, force: true });
  });
  await waitForFixtureBridge(child, logs, port).catch(err => { console.error(logs); throw err; });
  const base = `http://127.0.0.1:${port}`;
  const json = async (path, body) => {
    const res = await fetch(
      base + path,
      body === undefined
        ? {}
        : { method: "POST", headers: { "X-Harness-Protocol": "2", "content-type": "application/json" }, body: JSON.stringify(body) },
    );
    const text = await res.text();
    assert.equal(res.ok, true, `${path} (${res.status}): ${text}`);
    const value = JSON.parse(text);
    return value;
  };
  const project = await json("/projects", { name: "Atlas", repoDir: repo });
  cpSync(join(import.meta.dirname, "../mods/todo"), join(state, "mods/todo"), { recursive: true });
  const catalog = await json("/mods");
  const mod = catalog.mods.find(m => m.manifest.id === "postdare/todo");
  const trusted = await json("/mods/trust", {
    revision: catalog.revision, ref: mod.ref, fingerprint: mod.fingerprint, trusted: true,
  });
  await json("/mods/enable", { revision: trusted.revision, ref: mod.ref, enabled: true });
  assert.deepEqual((await json("/mods/reload", {})).errors, []);
  await json("/threads", { projectId: project.id, text: "验收清单", workspace: { kind: "project" } });
  const { chromium } = await import("../../harness/ui/node_modules/playwright/index.mjs");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const p = await browser.newPage({ viewport: { width: 1360, height: 820 } });
  p.setDefaultTimeout(8000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(base);
  await p.getByText("验收清单", { exact: true }).last().click();
  await p.locator('textarea[placeholder*="线程"]').first().waitFor();
  await p.keyboard.press("Meta+k");
  const palette = p.locator('[data-command-palette="true"]');
  const search = palette.locator("input");
  const tab = palette.getByRole("button", { name: "待办", exact: true });
  await tab.waitFor();
  await palette.getByRole("button", { name: "成果", exact: true }).click();
  await search.press("ArrowRight");
  assert.equal(await tab.getAttribute("aria-pressed"), "true");
  await search.fill("核对发票：十月报销单");
  await palette.getByText("新建「核对发票：十月报销单」").waitFor();
  await search.press("Enter");
  const invoice = palette.getByRole("option").filter({ has: p.getByText("核对发票：十月报销单", { exact: true }) });
  await invoice.getByLabel("未完成", { exact: true }).waitFor();
  await search.fill("完成周报");
  await palette.getByText("新建「完成周报」").waitFor();
  await search.press("Enter");
  const report = palette.getByRole("option").filter({ has: p.getByText("完成周报", { exact: true }) });
  await report.getByLabel("未完成", { exact: true }).waitFor();
  await search.fill("");
  // 点圆圈 = 切换完成（点整行是打开详情）。
  const detail = p.getByRole("region", { name: "待办详情" });
  await report.getByLabel("未完成", { exact: true }).click();
  await report.getByLabel("已完成", { exact: true }).waitFor();
  assert.equal(await detail.count(), 0);
  if (process.env.HARNESS_UI_SCREENSHOTS) {
    await palette.screenshot({ path: join(process.env.HARNESS_UI_SCREENSHOTS, "todo-palette.png") });
  }

  // 点标题 = 打开详情：同一面板里整块换成详情页，只有导航和内容，没有操作按钮。
  await report.getByText("完成周报", { exact: true }).click();
  await detail.waitFor();
  if (process.env.HARNESS_UI_SCREENSHOTS) {
    await p.screenshot({ path: join(process.env.HARNESS_UI_SCREENSHOTS, "todo-detail.png") });
  }
  assert.equal(await detail.locator("h2").textContent(), "完成周报");
  assert.match(await detail.textContent(), /已完成/);
  assert.equal(await detail.getByRole("button").count(), 1);
  assert.equal(await detail.getByRole("button").getAttribute("aria-label"), "返回列表");
  // 详情打开时，被盖住的宿主列表不可交互。
  assert.equal(await palette.locator('[role="listbox"]').getAttribute("inert"), "");
  // Esc = 返回列表，不关掉 ⌘K。
  await p.keyboard.press("Escape");
  await detail.waitFor({ state: "detached" });
  assert.equal(await palette.isVisible(), true);
  assert.equal(await palette.locator('[role="listbox"]').getAttribute("inert"), null);

  // 返回列表后交互恢复：再点一次圆圈取消完成，再点回来。
  await report.getByLabel("已完成", { exact: true }).click();
  await report.getByLabel("未完成", { exact: true }).waitFor();
  await report.getByLabel("未完成", { exact: true }).click();
  await report.getByLabel("已完成", { exact: true }).waitFor();

  // 回车 = 打开当前行详情；标题按第一个「：」切成标题与说明。
  await search.fill("核对发票");
  await search.press("ArrowDown");
  await search.press("Enter");
  await detail.waitFor();
  assert.equal(await detail.locator("h2").textContent(), "核对发票");
  assert.match(await detail.textContent(), /说明/);
  assert.match(await detail.textContent(), /十月报销单/);
  await detail.getByRole("button", { name: "返回列表" }).click();
  await detail.waitFor({ state: "detached" });
  assert.equal(await palette.isVisible(), true);
  await search.fill("");

  // ← 在详情页 = 返回列表，与按钮 / Esc 一致；列表页的 ← 仍归宿主切类型。
  const outcomes = palette.getByRole("button", { name: "成果", exact: true });
  await report.getByText("完成周报", { exact: true }).click();
  await detail.waitFor();
  // 带修饰键的 ← 是文本编辑手势，不返回列表。
  await p.keyboard.press("Shift+ArrowLeft");
  await p.keyboard.press("Alt+ArrowLeft");
  assert.equal(await detail.isVisible(), true);
  // → 在详情页不返回列表，也不切类型。
  await p.keyboard.press("ArrowRight");
  assert.equal(await detail.isVisible(), true);
  assert.equal(await tab.getAttribute("aria-pressed"), "true");
  await p.keyboard.press("ArrowLeft");
  await detail.waitFor({ state: "detached" });
  assert.equal(await palette.isVisible(), true);
  assert.equal(await palette.locator('[role="listbox"]').getAttribute("inert"), null);
  assert.equal(await tab.getAttribute("aria-pressed"), "true");
  // 列表页按 ←：宿主正常切到上一个类型（成果），不是无反应。
  await p.keyboard.press("ArrowLeft");
  await outcomes.waitFor();
  assert.equal(await outcomes.getAttribute("aria-pressed"), "true");
  assert.equal(await tab.getAttribute("aria-pressed"), "false");
  assert.equal(await detail.count(), 0);
  // 切回待办，后续断言继续。
  await p.keyboard.press("ArrowRight");
  assert.equal(await tab.getAttribute("aria-pressed"), "true");
  await report.getByText("完成周报", { exact: true }).waitFor();

  async function query(projectId, text) {
    const result = new Promise(resolve => { receiveResult = resolve; });
    await json("/threads", { projectId, text, workspace: { kind: "project" } });
    const timeout = AbortSignal.timeout(8000);
    return Promise.race([result, new Promise((_, reject) => {
      timeout.addEventListener("abort", () => reject(new Error("未收到 Todo 工具结果")));
    })]);
  }
  const pending = await query(project.id, "查询项目待办");
  assert.match(JSON.stringify(pending), /核对发票/);
  assert.doesNotMatch(JSON.stringify(pending), /完成周报/);
  const all = await query(project.id, "查询项目待办，含已完成");
  assert.match(JSON.stringify(all), /完成周报/);
  const other = join(root, "other");
  mkdirSync(other);
  const second = await json("/projects", { name: "Beta", repoDir: other });
  const empty = await query(second.id, "查询项目待办，含已完成");
  assert.match(JSON.stringify(empty), /\[\]/);
  assert.doesNotMatch(JSON.stringify(empty), /完成周报|核对发票/);
  await report.getByRole("button", { name: "删除 完成周报" }).click();
  await report.waitFor({ state: "detached" });
  assert.equal(await palette.getByText("完成周报", { exact: true }).count(), 0);

  // 详情打开时点遮罩关掉 ⌘K，详情区跟着消失，不留孤儿节点。
  await search.fill("核对发票");
  await search.press("ArrowDown");
  await search.press("Enter");
  await detail.waitFor();
  await p.locator('div:has(> [data-command-palette="true"]) > .cds-drawer-mask').click({ position: { x: 10, y: 10 } });
  await detail.waitFor({ state: "detached" });
  await palette.waitFor({ state: "detached" });

  // 列表态按 Esc 仍由宿主关掉整个 ⌘K（Mod 不拦）。
  await p.keyboard.press("Meta+k");
  await palette.waitFor();
  await p.keyboard.press("Escape");
  await palette.waitFor({ state: "detached" });
  assert.deepEqual(errors, []);
});
