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
test("Harness resource tabs · desktop and dark mode", { timeout: 60000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "harness-resource-tabs-"));
  const state = join(root, "state");
  const home = join(root, "home");
  const repo = join(root, "repo");
  for (const path of [state, home, repo]) mkdirSync(path, { recursive: true });
  // The seam mode (HARNESS_MEMORY_DIR) skips ensureUserDataLayout(), so the
  // project database has to be created here or the Bridge cannot open it.
  const { createProjectDatabase } = await import("../../harness/src/repos/database.ts");
  createProjectDatabase(join(state, "projects.sqlite"));
  const trials = [];
  const stub = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      if (req.method !== "POST") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"data":[]}');
        return;
      }
      const body = JSON.parse(raw);
      const system = body.messages?.find((m) => m.role === "system" || m.role === "developer")?.content;
      if (["Answer directly", "Be brief"].includes(system)) trials.push(body);
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const [delta, finish_reason] of [
        [
          {
            role: "assistant",
            content: system === "Be brief" ? "8200" : system === "Answer directly" ? "端口是 8200" : "STUB_OK",
          },
          null,
        ],
        [{}, "stop"],
      ]) {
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
      // Every v3 field must be present: the host parses settings.json strictly and
      // a missing key fails the whole document (imageDefault must be an object,
      // so absent is not the same as null).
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
  await waitForFixtureBridge(child, logs, port);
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
  const ids = ["workspace-doctor", "log-lens", "dev-services", "prompt-control"];
  const fs = await import("node:fs");
  writeFileSync(
    join(repo, "server.mjs"),
    `
    import { createServer } from "node:http";
    const server = createServer((req, res) => res.end("Atlas ready"));
    server.listen(0, "127.0.0.1", () => console.log("Listening on http://127.0.0.1:" + server.address().port));
    setTimeout(() => server.close(), 25000);
  `,
  );
  writeFileSync(
    repo + "/package.json",
    JSON.stringify({
      name: "atlas",
      dependencies: { react: "*" },
      scripts: {
        dev: "node server.mjs",
        check: "node --check server.mjs",
        "check:config": "node --check config.mjs",
      },
    }),
  );
  writeFileSync(repo + "/.env.example", "API_URL=test\nAPI_KEY=fake");
  writeFileSync(
    repo + "/app.log",
    "12:08:01 INFO Listening on localhost\n12:08:03 WARN Cache unavailable\n12:08:04 INFO GET /api/projects 200\n12:08:05 ERROR Connection refused\n12:08:05 ERROR Connection refused\ntoken=private\n12:08:06 INFO Retrying in 3s",
  );
  async function reload() {
    for (const id of ids)
      fs.cpSync(join(import.meta.dirname, "../mods", id), state + "/mods/" + id, { recursive: true });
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
  const initial = await json("/threads", { projectId: project.id, text: "验收开发面板", workspace: { kind: "project" } });
  const { chromium } = await import("../../harness/ui/node_modules/playwright/index.mjs");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const p = await browser.newPage({ viewport: { width: 1360, height: 820 } });
  p.setDefaultTimeout(8000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(base);
  async function openWorkspace() {
    await p.getByTitle("打开资源工作区").click();
  }
  async function tab(i) {
    const name = ["环境体检", "日志查看", "开发服务", "提示词实验室"][i];
    const existing = p.getByRole("tab", { name, exact: true });
    if (await existing.count()) {
      await existing.click();
    } else {
      const entry = p.getByRole("button", { name, exact: true });
      if (!(await entry.isVisible())) await p.getByRole("button", { name: "新建标签页", exact: true }).click();
      await entry.click();
    }
    return i === 3 ? p.locator(".lab-root") : p.locator("section.pd-" + ids[i]);
  }
  async function capture(pane, id) {
    assert.equal(await pane.evaluate((e) => e.scrollWidth <= e.clientWidth), true);
    if (process.env.HARNESS_UI_SCREENSHOTS) {
      await p.mouse.move(1, 1);
      await pane.screenshot({ path: join(process.env.HARNESS_UI_SCREENSHOTS, id + ".png") });
      await p.screenshot({ path: join(process.env.HARNESS_UI_SCREENSHOTS, id + "-workspace.png") });
    }
  }
  await p.getByText("验收开发面板", { exact: true }).last().click();
  await p.locator('textarea[placeholder*="线程"]').first().waitFor();
  await openWorkspace();
  const pc = await tab(3);
  const button = (name) => pc.getByRole("button", { name, exact: true });
  await button("线程").click();
  assert.equal(await pc.getByText("编排器基础规则", { exact: true }).isVisible(), false);
  const search = pc.getByRole("searchbox");
  await search.fill("联网工具");
  await button("替换").click();
  const editor = pc.getByRole("textbox");
  await editor.fill("仅在线程中生效");
  await button("编排器").click();
  assert.equal(await editor.count(), 0);
  await button("线程").click();
  assert.equal(await editor.inputValue(), "仅在线程中生效");
  await editor.fill("界".repeat(11000));
  await button("保存替换").click();
  await pc.getByRole("alert").waitFor();
  assert.equal((await editor.inputValue()).length, 11000);
  await editor.fill("仅在线程中生效");
  await button("保存替换").click();
  await pc.getByText("已保存 · 下次请求生效").waitFor();
  await search.clear();
  await search.blur();
  await capture(pc, "prompt-control");
  await button("仅看已修改 · 1").click();
  assert.equal(await pc.locator(".pc-item:visible").count(), 1);
  await pc.getByRole("switch").click();
  await button("确认全部关闭").waitFor();
  await button("取消").click();
  await button("替换").click();
  await editor.fill("联网检索时附上来源链接。");
  await capture(pc, "prompt-editor");
  await editor.fill("保留编辑中的草稿");
  const ref = (await json("/mods")).mods.find((m) => m.manifest.id === "postdare/prompt-control").ref;
  const storage =
    base +
    "/mods/storage?project=" +
    encodeURIComponent(project.id) +
    "&ref=" +
    encodeURIComponent(ref) +
    "&key=config";
  const prior = await (await fetch(storage)).json();
  assert.equal(prior.value.thread.slots["host.harness-web-tools"].text, "仅在线程中生效");
  assert.equal(prior.value.orchestrator.slots["host.harness-web-tools"], undefined);
  const other = { ...prior.value, thread: { ...prior.value.thread, append: "其他页面的更新" } };
  assert.ok(
    (
      await fetch(storage, {
        method: "PUT",
        headers: { "X-Harness-Protocol": "2", "content-type": "application/json" },
        body: JSON.stringify({ value: other }),
      })
    ).ok,
  );
  await button("保存替换").click();
  await pc.getByRole("alert").waitFor();
  assert.equal(await editor.inputValue(), "保留编辑中的草稿");
  await button("重新读取").click();
  await button("保存替换").click();
  await pc.getByText("已保存 · 下次请求生效").waitFor();
  assert.equal((await (await fetch(storage)).json()).value.thread.append, "其他页面的更新");
  await button("方案").click();
  await pc.getByPlaceholder("方案名称").fill("精简规则");
  await button("保存方案").click();
  await pc.getByText("精简规则", { exact: true }).waitFor();
  await button("恢复默认").click();
  await button("确认").click();
  await pc.getByText(/已应用「宿主默认」/).waitFor();
  assert.deepEqual((await (await fetch(storage)).json()).value.thread.slots, {});
  await button("应用").click();
  await button("确认").click();
  await pc.getByText(/已应用「精简规则」/).waitFor();
  await capture(pc, "lab-plans");
  await button("实测").click();
  await button("采集下一回合").click();
  await pc.getByText("等待下一回合", { exact: true }).waitFor();
  if (await pc.getByText("当前线程", { exact: true }).isVisible()) {
    await json("/thread/" + initial.thread.issueId + "/say", { text: "验证实测采集" });
  } else {
    await json("/orchestrator/message?project=" + project.id, { project: project.id, text: "验证实测采集" });
  }
  await pc.getByText("已完成", { exact: true }).waitFor();
  await capture(pc, "lab-live");
  await pc.getByText("查看系统提示").click();
  assert.ok((await pc.locator("pre:visible").first().innerText()).length > 100);
  assert.match(await pc.locator("pre:visible").first().innerText(), /保留编辑中的草稿/);
  await button("作为 A 组").click();
  await button("清除采集").click();
  await pc.getByText("未采集", { exact: true }).waitFor();
  await tab(0);
  await tab(3);
  await button("A/B").click();
  assert.ok((await pc.getByLabel("A 组系统提示").inputValue()).length > 100);
  await pc.getByLabel("A 组系统提示").fill("Answer directly");
  await pc.getByLabel("B 组系统提示").fill("Be brief");
  await button("2 次").click();
  await button("开始 A/B 评测").click();
  await capture(pc, "lab-setup");
  assert.equal(trials.length, 0);
  await button("确认运行").click();
  await pc.getByText("对照结果", { exact: true }).waitFor();
  assert.deepEqual(
    trials.map((r) => r.messages[0].content),
    ["Answer directly", "Be brief", "Be brief", "Answer directly"],
  );
  assert.ok(trials.every((r) => !r.tools?.length));
  assert.equal(new Set(trials.map((r) => r.messages.at(-1).content)).size, 1);
  assert.equal(await pc.getByText("0 / 2", { exact: true }).count(), 1);
  assert.equal(await pc.getByText("2 / 2", { exact: true }).count(), 1);
  assert.deepEqual((await (await fetch(storage)).json()).value.thread.slots, {
    "host.harness-web-tools": { mode: "replace", text: "保留编辑中的草稿" },
  });
  await pc.getByText("对照结果", { exact: true }).scrollIntoViewIfNeeded();
  await capture(pc, "lab-results");
  await button("编辑").click();
  const doctor = await tab(0);
  await doctor.getByText(/API_URL/).waitFor();
  assert.doesNotMatch(await doctor.innerText(), /fake/);
  await capture(doctor, ids[0]);
  const quick = await tab(2);
  await quick.getByRole("searchbox").fill("check");
  await quick.getByRole("button", { name: "check", exact: true }).click();
  await quick.getByText("执行一次").click();
  await quick.getByText("成功", { exact: true }).waitFor();
  await quick.getByRole("searchbox").clear();
  await capture(quick, ids[2]);
  await quick.getByRole("button", { name: "check:config", exact: true }).click();
  await quick.getByText("执行一次").click();
  await quick.getByText("失败", { exact: true }).waitFor();
  await p.evaluate(() => localStorage.setItem("harness-theme-mode", "dark"));
  await p.reload();
  await openWorkspace();
  await tab(3);
  await button("线程").click();
  await button("仅看已修改 · 1").click();
  await button("替换").click();
  assert.equal(await editor.inputValue(), "保留编辑中的草稿");
  await capture(pc, "prompt-dark");
  await button("取消").click();
  await pc.getByRole("switch").click();
  await button("确认全部关闭").click();
  await pc.locator("[role=switch][aria-checked=true]").waitFor();
  assert.equal(await button("替换").isDisabled(), true);
  await pc.getByRole("switch").click();
  await pc.locator("[role=switch][aria-checked=false]").waitFor();
  assert.equal(await button("替换").getAttribute("aria-pressed"), "true");
  const log = await tab(1);
  await log.getByText("app.log").click();
  await log.getByText("×2").waitFor();
  assert.doesNotMatch(await log.innerText(), /private/);
  await capture(log, ids[1]);
  await log.getByText("错误 2").click();
  assert.doesNotMatch(await log.innerText(), /Cache unavailable/);
  await log.getByRole("searchbox").fill("other");
  await log.getByText("没有匹配的日志").waitFor();
  await log.getByRole("searchbox").fill("REFUSED");
  await log.getByText("×2").waitFor();
  const dev = await tab(2);
  await dev.getByRole("button", { name: "dev", exact: true }).click();
  await dev.getByText("启动服务").click();
  let url;
  try {
    await dev
      .locator("pre")
      .filter({ hasText: /Listening on http/ })
      .waitFor();
    url = (await dev.locator("pre").innerText()).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    assert.equal(await (await fetch(url, { headers: { connection: "close" } })).text(), "Atlas ready");
    await capture(dev, ids[2] + "-running");
  } finally {
    await dev.getByText("停止服务").click();
    await dev.getByText("已停止", { exact: true }).waitFor();
  }
  await assert.rejects(fetch(url), /fetch failed/);
  assert.deepEqual(errors, []);
});
