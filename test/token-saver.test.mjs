import test from "node:test";
import assert from "node:assert/strict";
import { register, compress } from "../mods/token-saver/mod.mjs";

test("可恢复、隔离、稳定重放及只分析", async () => {
  const data = {};
  let hook, tool;
  register(
    (name, fn, handler) => {
      if (handler) tool = handler;
      else hook = fn;
    },
    {
      storage: { get: (_, k) => ({ value: data[k] }), set: (_, k, v) => (data[k] = v) },
    },
  );
  const text = "✔ success\n".repeat(600) + "warning: important";
  const block = { text, timestamp: 1234, tool: "bash", command: "npm test", callId: "a" };
  const scope = { projectId: "p", conversationId: "one" };
  const run = async () =>
    (await hook({ scope, blocks: [block] }, async () => ({ replacements: {} }))).replacements[0];
  const result = await run();
  assert.match(result, /warning: important/);
  assert.equal(result, await run());
  const path = result.match(/saver:[^"]+/)[0];
  const read = (path, target = scope) => tool({ arguments: { path }, scope: target }, () => true);
  const first = read(path).outputText;
  const second = read(first.match(/saver:[^\]]+/)[0]).outputText;
  assert.equal(first.split("\n[下一页")[0] + second, text);
  assert.equal(read(path, { ...scope, conversationId: "two" }).isError, true);
  assert.equal(read("file.txt"), true);
  assert.ok(!JSON.stringify(data).includes("important"));
  data.options = { analyze: true };
  assert.equal(await run(), undefined);
  for (const override of [{ isError: true }, { command: "cat test.js" }, { tool: "read" }])
    assert.equal(compress({ ...block, ...override }, {}, "x"), text);
});

test("JSON 精简保留数字精度与字符串，搜索折叠默认关闭", () => {
  const text = "[" + " ".repeat(1000) + '9007199254740993, "a  b"]';
  assert.ok(compress({ tool: "bash", text }, {}, "x").startsWith('[9007199254740993,"a  b"]'));
  const web = { tool: "web_search", text: "搜索\n1. 标题\n   URL: example\n" + "正文".repeat(8000) };
  assert.equal(compress(web, {}, "x"), web.text);
  assert.match(compress(web, { large: true }, "x"), /URL: example.*\n.*…/);
});

test("保留通过记录里的名称、标记与复核信息", () => {
  const names = Array.from({ length: 340 }, (_, i) => "job_" + i + (i === 152 ? " 签收码=R7362" : ""));
  const text = names.map((n) => "✔ " + n).join("\n") + "\nWARNING: slow\n复核码=B4158";
  const out = compress({ tool: "bash", command: "npm test", text }, {}, "case");
  assert.ok(out.length < text.length);
  for (const name of names) assert.ok(out.includes(name + "\n"));
  assert.match(out, /WARNING: slow\n复核码=B4158/);
});

test("可检索折叠的正文、重建引用，拒绝跨作用域和非法查询", async () => {
  const scope = { projectId: "p", conversationId: "a" };
  const blocks = [
    {
      tool: "web_search",
      callId: "s",
      timestamp: 123,
      text: "搜索\n1. 标题\n" + "长内容".repeat(6000) + "签收码=R7362",
    },
  ];
  function create() {
    let hook, read;
    register(
      (n, f, g) => {
        if (g) read = g;
        else hook = f;
      },
      { storage: { get: (_, k) => ({ value: k === "options" ? { large: true } : undefined }), set() {} } },
    );
    return {
      run: async () => (await hook({ blocks, scope }, async () => ({ replacements: {} }))).replacements[0],
      lookup: (path, target = scope) => read({ scope: target, arguments: { path } }, () => true),
    };
  }
  const first = await create().run();
  assert.doesNotMatch(first, /R7362/);
  const mod = create();
  assert.equal(await mod.run(), first);
  const path = first.match(/saver:[^"]+/)[0].replace("关键词", encodeURIComponent("签收码"));
  assert.match(mod.lookup(path).outputText, /签收码=R7362/);
  assert.equal(mod.lookup(path, { ...scope, projectId: "b" }).isError, true);
  assert.equal(mod.lookup(path + "%").isError, true);
});

test("JSON 对象分行且字符串中的对象分隔符原样保留", () => {
  const records = Array.from({ length: 80 }, (_, id) => ({ id, data: "},    {", note: "签收码" }));
  const out = compress({ tool: "bash", text: JSON.stringify(records, null, 4) }, {}, "json");
  assert.match(out, /},\n\{/);
  assert.deepEqual(JSON.parse(out.split("\n[JSON ")[0]), records);
});
