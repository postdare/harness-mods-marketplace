// Todo 待办 UI：⌘K「待办」分类。
//
// 列表行由宿主绘制（扁平 item，只有 { id, label, checked, run, remove }），
// Mod 改不了宿主 DOM 结构，所以交互靠「事件拦截 + 自绘详情区」实现：
//
// - 点圆圈（宿主画死的 <LuCircle>/<LuCircleCheck>）= 切换完成。宿主没给圆圈
//   任何动作，只给整行绑了 onClick（React 委托）。React 19 的委托挂在 root
//   container 上，所以 document 级 capture 监听能先看到点击并打标记，再让事件
//   照常冒泡到整行。
// - 点标题 / 按回车 = 打开详情。回车由宿主把 active 行的 run() 跑掉，所以只要
//   run 是「打开详情」，这条就自动成立，不需要自己监听 Enter。
// - 刷新：宿主只在 row.run() 执行完后才重新调 load()（usePaletteList 的
//   execute → refresh）。圆圈点击借道同一次冒泡：capture 里给本次点击打上
//   「切换」标记，冒泡到整行后宿主调 run()，run 看到标记就切换 done 并返回，
//   宿主随后自动 refresh()，列表拿到新的 checked。宿主 busy 时 run 不会被调，
//   标记在一个宏任务后清掉，不会残留。
// - 详情区是一块 position: fixed 的自绘 DOM，按宿主列表区 rect 对齐、盖在上面
//   （z-index 71，压过面板的 70），只有标题、说明、状态，不放操作按钮；左上角
//   「← 返回列表」是导航。打开时给被盖住的列表加 inert + aria-hidden，Tab 不会
//   跑进看不见的垃圾桶按钮。
// - Esc：宿主在 window 的 capture 阶段直接 preventDefault + onClose，冒泡挡
//   不住。Mod 也在 window capture 注册，且在模块加载时就注册，早于面板打开时
//   宿主注册的监听，所以能先收到并 stopImmediatePropagation。
// - ←：详情打开时同样在这里接管，返回列表；列表页不拦，宿主的「←/→ 切换类型」
//   保持原样。带修饰键的 ← 也不拦（⇧/⌥/⌘/Ctrl + ← 是文本编辑手势）。

const DETAIL_Z = 71;
const TAB_LABEL = "待办";
const PALETTE_SELECTOR = '[data-command-palette="true"]';
const LIST_SELECTOR = '[data-command-palette="true"] [role="listbox"][aria-label="搜索结果"]';
const TABS_SELECTOR = '[data-command-palette="true"] [role="group"][aria-label="筛选类型"]';
const ICON_SELECTOR = '[aria-label="未完成"],[aria-label="已完成"]';

/** 标题按第一个全角冒号切成「标题 / 说明」；没有冒号时整条都是标题。 */
export function splitTitle(title) {
  const text = String(title ?? "");
  const cut = text.indexOf("：");
  if (cut <= 0) return { title: text, detail: "" };
  return { title: text.slice(0, cut), detail: text.slice(cut + 1).trim() };
}

export default function createMod({ storage }) {
  function valid(items) {
    return Array.isArray(items) && items.every(item => typeof item?.title === "string" && typeof item.done === "boolean");
  }

  const state = {
    items: [],
    openId: null,
    /** 本次点击是点圆圈：下一次 run() 执行切换而不是打开详情。 */
    toggleNext: false,
    toggleTimer: null,
    overlay: null,
    listEl: null,
    observer: null,
  };

  async function read(projectId) {
    const snapshot = await storage.get("items");
    const items = snapshot.found ? snapshot.value : [];
    if (!valid(items)) throw new Error("待办数据格式异常，已停止写入。");
    return { items, revision: snapshot.revision };
  }

  async function toggle(projectId, snapshot, index) {
    const item = snapshot.items[index];
    if (!item) return;
    await storage.set(
      "items",
      snapshot.items.map((value, at) => at === index ? { ...value, done: !value.done } : value),
      { ifRevision: snapshot.revision },
    );
  }

  // ── 详情区（自绘 DOM，随 openId 同步） ──────────────────────
  function activeTabLabel() {
    const pressed = document.querySelector(`${TABS_SELECTOR} [aria-pressed="true"]`);
    return pressed ? pressed.textContent.trim() : "";
  }

  function ensureOverlay() {
    if (state.overlay) return state.overlay;
    const node = document.createElement("div");
    node.setAttribute("data-todo-detail", "true");
    node.setAttribute("role", "region");
    node.setAttribute("aria-label", "待办详情");
    Object.assign(node.style, {
      position: "fixed", zIndex: String(DETAIL_Z), boxSizing: "border-box",
      display: "flex", flexDirection: "column", overflowY: "auto", overscrollBehavior: "contain",
      padding: "8px 24px 16px", background: "var(--surface-0)", color: "var(--ink)",
      fontFamily: "inherit",
    });
    state.overlay = node;
    return node;
  }

  function placeOverlay() {
    const node = state.overlay;
    const list = document.querySelector(LIST_SELECTOR);
    if (!node || !list) return;
    const rect = list.getBoundingClientRect();
    node.style.left = `${rect.left}px`;
    node.style.top = `${rect.top}px`;
    node.style.width = `${rect.width}px`;
    node.style.height = `${rect.height}px`;
  }

  function coverList(list) {
    state.listEl = list;
    list.setAttribute("inert", "");
    list.setAttribute("aria-hidden", "true");
  }

  function uncoverList() {
    const list = state.listEl;
    state.listEl = null;
    if (!list) return;
    list.removeAttribute("inert");
    list.removeAttribute("aria-hidden");
  }

  function buildDetail(node, item) {
    const { title, detail } = splitTitle(item.title);
    node.textContent = "";

    const back = document.createElement("button");
    back.type = "button";
    back.setAttribute("aria-label", "返回列表");
    back.textContent = "← 返回列表";
    Object.assign(back.style, {
      alignSelf: "flex-start", display: "inline-flex", alignItems: "center", gap: "6px",
      minHeight: "32px", padding: "4px 8px", marginLeft: "-8px", borderRadius: "8px",
      border: "none", background: "transparent", cursor: "pointer", color: "var(--ink-dim)",
      fontSize: "calc(12.5px * var(--fs-scale, 1))", fontWeight: "500",
      lineHeight: "1.2", fontFamily: "inherit",
    });
    back.addEventListener("mouseenter", () => { back.style.background = "var(--ghost-hover)"; });
    back.addEventListener("mouseleave", () => { back.style.background = "transparent"; });
    back.addEventListener("click", () => closeDetail({ restoreFocus: true }));

    const body = document.createElement("div");
    body.style.padding = "4px 0 0";
    const heading = document.createElement("h2");
    heading.textContent = title;
    Object.assign(heading.style, {
      margin: "0", fontSize: "calc(15px * var(--fs-scale, 1))", lineHeight: "1.6",
      fontWeight: "600", color: "var(--ink)", whiteSpace: "pre-wrap", wordBreak: "break-word",
    });
    body.appendChild(heading);
    if (detail) {
      const label = document.createElement("div");
      label.textContent = "说明";
      Object.assign(label.style, {
        marginTop: "14px", fontSize: "calc(11.5px * var(--fs-scale, 1))",
        color: "var(--ink-faint)", letterSpacing: ".02em",
      });
      const text = document.createElement("p");
      text.textContent = detail;
      Object.assign(text.style, {
        margin: "4px 0 0", fontSize: "calc(13.5px * var(--fs-scale, 1))", lineHeight: "1.75",
        color: "var(--ink-dim)", whiteSpace: "pre-wrap", wordBreak: "break-word",
      });
      body.appendChild(label);
      body.appendChild(text);
    }

    const meta = document.createElement("div");
    meta.textContent = item.done ? "已完成" : "未完成";
    Object.assign(meta.style, {
      marginTop: "auto", paddingTop: "16px", fontSize: "calc(12px * var(--fs-scale, 1))",
      color: "var(--ink-faint)",
    });

    node.appendChild(back);
    node.appendChild(body);
    node.appendChild(meta);
  }

  function watchPalette() {
    if (state.observer) return;
    const observer = new MutationObserver(() => {
      if (state.openId === null) return;
      if (!document.querySelector(PALETTE_SELECTOR) || activeTabLabel() !== TAB_LABEL) closeDetail();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    state.observer = observer;
  }

  function stopWatching() {
    state.observer?.disconnect();
    state.observer = null;
  }

  function syncOverlay() {
    const item = state.openId === null ? null : state.items[state.openId];
    if (state.openId !== null && (!item || !document.querySelector(LIST_SELECTOR) || activeTabLabel() !== TAB_LABEL)) {
      closeDetail();
      return;
    }
    if (!item) {
      state.overlay?.remove();
      uncoverList();
      return;
    }
    const list = document.querySelector(LIST_SELECTOR);
    const node = ensureOverlay();
    buildDetail(node, item);
    if (!node.isConnected) document.body.appendChild(node);
    coverList(list);
    placeOverlay();
    watchPalette();
    node.querySelector("button")?.focus({ preventScroll: true });
  }

  function openDetail(index) {
    state.openId = index;
    syncOverlay();
  }

  function closeDetail({ restoreFocus = false } = {}) {
    const had = state.openId !== null;
    state.openId = null;
    stopWatching();
    state.overlay?.remove();
    uncoverList();
    if (restoreFocus && had) {
      document.querySelector(`${PALETTE_SELECTOR} input`)?.focus({ preventScroll: true });
    }
  }

  // ── 列表 ──────────────────────────────────────────────────
  function makeList(projectId, snapshot) {
    const items = snapshot.items.map((item, index) => ({
      id: String(index),
      label: item.title,
      checked: item.done,
      run: () => {
        if (state.toggleNext) {
          state.toggleNext = false;
          clearTimeout(state.toggleTimer);
          return toggle(projectId, snapshot, index);
        }
        openDetail(index);
      },
      remove: () => storage.set(
        "items",
        snapshot.items.filter((_, at) => at !== index),
        { ifRevision: snapshot.revision },
      ),
    })).sort((a, b) => Number(a.checked) - Number(b.checked));
    return {
      items,
      create: (title) => {
        if (title.length > 240) throw new Error("待办标题不能超过 240 个字符。");
        if (snapshot.items.some(item => item.title === title)) {
          throw new Error(`待办已存在：${title}`);
        }
        return storage.set(
          "items",
          [{ title, done: false }, ...snapshot.items],
          { ifRevision: snapshot.revision },
        );
      },
    };
  }

  // ── 模块加载时一次性注册的监听 ─────────────────────────────
  // 圆圈点击：capture 阶段打标记，让冒泡后的 row.run() 走「切换完成」。
  const onCircleClick = (event) => {
    const target = event.target;
    const icon = target && typeof target.closest === "function" ? target.closest(ICON_SELECTOR) : null;
    if (!icon) return;
    const row = icon.closest('[role="option"]');
    const list = row && row.closest(LIST_SELECTOR);
    if (!list || !list.closest(PALETTE_SELECTOR)) return;
    if (activeTabLabel() !== TAB_LABEL) return;
    event.preventDefault();
    state.toggleNext = true;
    clearTimeout(state.toggleTimer);
    // 宿主 busy 时 runRow 会直接返回、run 不会被调；一个宏任务后清掉标记。
    state.toggleTimer = setTimeout(() => { state.toggleNext = false; }, 0);
  };

  // 详情打开时抢在宿主的 window capture 监听之前接管 Esc 与纯 ←：
  // - Esc = 返回列表。
  // - ← = 返回列表，和「← 返回列表」按钮同一行为；列表页的 ← 仍归宿主切类型。
  //   带修饰键的 ←（⇧/⌥/⌘/Ctrl）是文本编辑手势，交给宿主与原生输入框。
  const onKeyDown = (event) => {
    if (state.openId === null || event.isComposing) return;
    const plainLeft = event.key === "ArrowLeft"
      && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey;
    if (event.key !== "Escape" && !plainLeft) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeDetail({ restoreFocus: true });
  };

  const onResize = () => { if (state.openId !== null) placeOverlay(); };

  if (typeof document !== "undefined") {
    document.addEventListener("click", onCircleClick, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onResize);
  }

  return {
    paletteTabs: {
      todos: async ({ projectId }) => {
        const snapshot = await read(projectId);
        state.items = snapshot.items;
        // 宿主每次 run() 完都会 refresh → load，这里顺带把打开中的详情同步成最新数据。
        if (state.openId !== null) syncOverlay();
        return makeList(projectId, snapshot);
      },
    },
    dispose() {
      stopWatching();
      closeDetail();
      if (typeof document !== "undefined") {
        document.removeEventListener("click", onCircleClick, true);
        window.removeEventListener("keydown", onKeyDown, true);
        window.removeEventListener("resize", onResize);
      }
    },
  };
}
