import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

async function fixture(t, id) {
  const root = fs.realpathSync(fs.mkdtempSync(os.tmpdir() + "/mods-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (path, content) => fs.writeFileSync(root + "/" + path, content);
  write(
    "package.json",
    JSON.stringify({
      scripts: {
        check: 'node -e "console.log(12345)"',
        dev: 'node -e "console.log(67890);setTimeout(()=>{},15000)"',
      },
    }),
  );
  const { register } = await import("../mods/" + id + "/mod.mjs");
  let view;
  const handlers = {};
  const scope = { projectId: "fixture", conversationId: "one" };
  const host = {
    ui: { toast: () => {} },
    workspace: {
      listDir: () => fs.readdirSync(root).map((name) => ({ name, kind: "file" })),
      readFile: (_, file) => fs.readFileSync(root + "/" + file, "utf8"),
      stat: (_, file) => ({ exists: fs.existsSync(root + "/" + file) }),
    },
    session: { cwd: async () => root },
    process: {
      exec: async (_, cmd, args) => {
        try {
          return { ...(await promisify(execFile)(cmd, args, { cwd: root, timeout: 8000 })), exitCode: 0 };
        } catch (err) {
          return { exitCode: err.code, stderr: err.stderr };
        }
      },
    },
  };
  register((name, ...args) => (handlers[name] = args.at(-1)), host);
  async function act(action, value) {
    if (action === "run" && view?.runConfirm) action = view.runConfirm;
    else if (view?.confirm?.startsWith(action + "-")) action = view.confirm;
    const result = await handlers["command.invoke"]({
      scope,
      modId: "postdare/" + id,
      commandId: "view",
      argumentText: JSON.stringify({ action, value }),
    });
    assert.equal(result.handled, true);
    if (result.error) return result.error;
    view = result.output;
    return view;
  }
  await act("open");
  return { act, write, root, host, current: () => view };
}

test("doctor reports missing names without values", async (t) => {
  const { act, write } = await fixture(t, "workspace-doctor");
  write(".env.example", "FOO=example\nBAR=example");
  write(".env", "FOO=private");
  const text = await act("refresh");
  assert.deepEqual(text.checks.find((c) => c.name === "环境变量").missing, ["BAR"]);
  assert.doesNotMatch(JSON.stringify(text), /FOO|private|=example/);
});

test("log tail filters, groups, masks and rejects escapes", async (t) => {
  const { act, root, write } = await fixture(t, "log-lens");
  write("app.log", "x".repeat(70000) + "\nWARN ok\nERROR bad\nERROR bad\ntoken=private");
  const text = await act("file", "app.log");
  assert.deepEqual(text.groups[1], { text: "ERROR bad", count: 2, level: "error" });
  assert.equal(text.groups[0].level, "warn");
  assert.doesNotMatch(JSON.stringify(text), /private/);
  assert.deepEqual((await act("open")).files, ["app.log"]);
  assert.match(await act("file", "../app.log"), /相对路径/);
  fs.symlinkSync(root + "/app.log", root + "/link.log");
  assert.match(await act("file", "link.log"), /读取失败/);
});

test("quick actions require a current preview and root", async (t) => {
  const { act, write, host } = await fixture(t, "dev-services");
  assert.match(await act("run"), /重新预览/);
  const stale = (await act("choose", "check")).confirm;
  const job = await act("run");
  assert.match(await act(stale), /已过期/);
  assert.equal(job.exit, 0);
  assert.match(job.output, /12345/);
  await act("choose", "check");
  write("package.json", '{"scripts":{"check":"exit 1"}}');
  assert.match(await act("run"), /重新预览/);
  host.session.cwd = async () => "/elsewhere";
  assert.match(await act("choose", "check"), /根目录/);
});

test("service starts once, streams recent output and stops", async (t) => {
  const { act, write } = await fixture(t, "dev-services");
  assert.match((await act("choose", "dev")).status, /未运行/);
  const start = await act("start");
  assert.match(start.status, /运行中/);
  async function until(pattern) {
    const deadline = Date.now() + 5000;
    let text;
    do {
      text = await act("refresh");
      if (pattern.test(text.status + text.output)) return text;
      await delay(80);
    } while (Date.now() < deadline);
    assert.fail(JSON.stringify(text));
  }
  try {
    const body = await until(/67890/);
    assert.ok(start.pid > 0);
    assert.equal(start.runConfirm, undefined);
    assert.equal(body.pid, start.pid);
    write("package.json", "{}");
  } finally {
    assert.match((await act("stop")).status, /正在停止/);
  }
  await until(/已停止/);
});

test("stale buttons cannot run a newly selected script", async (t) => {
  const { act, current } = await fixture(t, "dev-services");
  await act("choose", "dev");
  const old = current().runConfirm;
  await act("choose", "check");
  assert.match(await act(old), /操作已过期/);
});

test("late service status cannot replace the newly selected script's confirmation", async (t) => {
  const { act, host } = await fixture(t, "dev-services");
  const first = Promise.withResolvers();
  const started = Promise.withResolvers();
  const exec = host.process.exec;
  host.process.exec = async (scope, cmd, args) => {
    if (cmd !== "node") return exec(scope, cmd, args);
    if (args.at(-1) === "dev") {
      started.resolve();
      return first.promise;
    }
    return { exitCode: 0, stdout: "{}" };
  };
  const old = act("choose", "dev");
  await started.promise;
  const current = await act("choose", "check");
  first.resolve({ exitCode: 0, stdout: JSON.stringify({ pid: 123, output: "old" }) });
  assert.match(await old, /过期/);
  const result = await act(current.confirm);
  assert.equal(result.name, "check");
});

test("log masking keeps error and warning counts separate", async (t) => {
  const { act, write } = await fixture(t, "log-lens");
  write("app.log", "ERROR token=private\nWARN token=private\nWARN token=private");
  const { groups } = await act("file", "app.log");
  assert.doesNotMatch(JSON.stringify(groups), /private/);
  assert.deepEqual(
    groups.map((g) => [g.level, g.count]),
    [
      ["error", 1],
      ["warn", 2],
    ],
  );
});

for (const action of ["start", "run"])
  test(action + " rechecks hook boundaries independently of preview formatting", async (t) => {
    const { act, write, host } = await fixture(t, "dev-services");
    const exec = host.process.exec;
    host.process.exec = (scope, cmd, args) =>
      cmd === "node" ? Promise.resolve({ exitCode: 0, stdout: "{}" }) : exec(scope, cmd, args);
    write("package.json", JSON.stringify({ scripts: { check: "echo ok\npostcheck → echo after" } }));
    await act("choose", "check");
    write("package.json", JSON.stringify({ scripts: { check: "echo ok", postcheck: "echo after" } }));
    assert.match(await act(action), /脚本已变化/);
  });
