export default function createMod({ storage }) {
  function valid(items) {
    return Array.isArray(items) && items.every(item => typeof item?.title === "string" && typeof item.done === "boolean");
  }
  async function todos() {
    const snapshot = await storage.get("items");
    const items = snapshot.found ? snapshot.value : [];
    if (!valid(items)) throw new Error("待办数据格式异常，已停止写入。");
    async function save(next) {
      await storage.set("items", next, { ifRevision: snapshot.revision });
    }
    return {
      items: items.map((item, i) => ({
        id: String(i), label: item.title, checked: item.done,
        run: () => save(items.map((value, index) => index === i ? { ...value, done: !value.done } : value)),
        remove: () => save(items.filter((_, index) => index !== i)),
      })).sort((a, b) => Number(a.checked) - Number(b.checked)),
      create(title) {
        if (title.length > 240) throw new Error("待办标题不能超过 240 个字符。");
        return save([{ title, done: false }, ...items]);
      },
    };
  }

  return { paletteTabs: { todos } };
}
