import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "../mods/todo/mod.mjs";
import { splitTitle } from "../mods/todo/ui.js";

function setup(initial = []) {
  let value = initial;
  let revision = 3;
  let answer = "同意";
  const asks = [];
  const tools = [];
  const host = {
    tools: { register(tool) { tools.push(tool); } },
    storage: {
      get() { return { found: value.length > 0, value, revision }; },
      set(_scope, _key, next, options) {
        assert.equal(options.ifRevision, revision);
        value = next;
        revision += 1;
        return { revision };
      },
    },
    ask: async (request) => {
      asks.push(request);
      return answer;
    },
  };
  register(() => {}, host);
  return { tools, asks, setAnswer(next) { answer = next; }, get value() { return value; } };
}

const scope = { projectId: "project-a" };

test("Todo 模型写入工具在确认后新增、完成和删除", async () => {
  const fixture = setup([{ title: "整理资料", done: false }]);
  const find = (id) => fixture.tools.find((tool) => tool.id === id);

  const created = await find("create_todo").execute({ title: "检查部署" }, { scope });
  assert.deepEqual(created, { created: true, title: "检查部署" });
  assert.deepEqual(fixture.value.map((item) => item.title), ["检查部署", "整理资料"]);

  const completed = await find("complete_todo").execute({ title: "整理资料" }, { scope });
  assert.deepEqual(completed, { completed: true, title: "整理资料" });
  assert.equal(fixture.value.find((item) => item.title === "整理资料").done, true);

  const deleted = await find("delete_todo").execute({ title: "检查部署" }, { scope });
  assert.deepEqual(deleted, { deleted: true, title: "检查部署" });
  assert.deepEqual(fixture.value, [{ title: "整理资料", done: true }]);
  assert.equal(fixture.asks.length, 3);
  assert.ok(fixture.asks.every((request) => request.options.includes("取消")));
});

test("取消确认不会写入 Todo", async () => {
  const fixture = setup([{ title: "保留这条", done: false }]);
  fixture.setAnswer("取消");
  const original = fixture.value;
  const result = await fixture.tools.find((tool) => tool.id === "delete_todo").execute({ title: "保留这条" }, { scope });
  assert.deepEqual(result, { cancelled: true });
  assert.deepEqual(fixture.value, original);
});

test("Todo 详情页把标题按第一个全角冒号拆成标题与说明", () => {
  assert.deepEqual(splitTitle("核对发票：十月报销单"), { title: "核对发票", detail: "十月报销单" });
  assert.deepEqual(splitTitle("完成周报"), { title: "完成周报", detail: "" });
  assert.deepEqual(splitTitle("红包发放失败 63 次：余额不足：tenant 129896"), { title: "红包发放失败 63 次", detail: "余额不足：tenant 129896" });
  assert.deepEqual(splitTitle("：没有标题"), { title: "：没有标题", detail: "" });
  assert.deepEqual(splitTitle(""), { title: "", detail: "" });
});
