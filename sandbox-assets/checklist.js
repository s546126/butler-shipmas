(() => {
  const root = document.querySelector("#check");
  const get = (s) => root.querySelector(s);
  const live = root.dataset.live === "true",
    zh = document.documentElement.lang === "zh";
  const goods = get("#goods"),
    feedback = get("#feedback"),
    sync = get("#sync"),
    copy = get("#copy-list"),
    reset = get("#clear-list"),
    area = get("textarea");
  const boxes = () => Array.from(goods.querySelectorAll("input"));
  const selected = () => boxes().filter((box) => box.checked);
  let busy = false;
  function refresh() {
    const n = selected().length,
      total = boxes().length;
    get("progress").max = total || 1;
    get("progress").value = n;
    get("#score").textContent = n + " / " + total;
    copy.disabled = busy || !total;
    reset.disabled = busy || !n;
    if (sync) sync.disabled = busy || !n;
    area.hidden = true;
    feedback.textContent = "";
  }
  goods.onchange = refresh;
  reset.onclick = () => {
    for (const b of boxes()) b.checked = false;
    refresh();
  };
  copy.onclick = async () => {
    area.value = boxes()
      .map((b) => (b.checked ? "☑ " : "☐ ") + b.nextElementSibling.textContent)
      .join("\n");
    try {
      await navigator.clipboard.writeText(area.value);
      feedback.textContent = root.dataset.copied;
    } catch {
      area.hidden = false;
      area.focus();
      area.select();
      area.setSelectionRange(0, area.value.length);
      feedback.textContent = root.dataset.manual;
    }
  };
  refresh();
  if (!live) return;
  const token = location.hash.slice(1);
  history.replaceState(null, "", location.pathname + location.search);
  window.addEventListener("hashchange", () => location.reload());
  async function load(checked) {
    busy = true;
    goods.inert = true;
    refresh();
    feedback.textContent = zh ? "正在更新…" : "Updating…";
    let status = "",
      expired = false;
    try {
      const res = await fetch("/checklist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, checked }),
      });
      expired = res.status === 410;
      if (!res.ok) throw Error();
      const { items, store } = await res.json();
      goods.replaceChildren();
      let last;
      for (const item of items) {
        const category = store || item.category;
        if (last !== category) {
          const h = document.createElement("h3");
          h.textContent = category;
          goods.append(h);
          last = category;
        }
        const row = document.createElement("label"),
          box = document.createElement("input"),
          title = document.createElement("span");
        box.type = "checkbox";
        box.value = item.id;
        title.textContent = item.title;
        row.append(box, title);
        goods.append(row);
      }
      if (!items.length) status = zh ? "全部买齐了 ✓" : "All done ✓";
      else if (checked)
        status = zh ? "已同步到家庭清单 ✓" : "Family list updated ✓";
    } catch {
      status = expired
        ? zh
          ? "链接无效或已过期，请重新发送「导出采购清单」。"
          : "Link expired. Text “Export shopping list” again."
        : zh
          ? "暂时无法连接，请从短信重新打开或重试。"
          : "Connection failed. Retry or reopen your text link.";
    } finally {
      busy = false;
      goods.inert = false;
      refresh();
      feedback.textContent = status;
    }
  }
  sync.onclick = () => {
    const ids = selected().map((b) => b.value);
    if (ids.length > 250) {
      feedback.textContent = zh
        ? "一次最多同步 250 项"
        : "Sync up to 250 at once";
      return;
    }
    if (
      ids.length &&
      confirm(
        zh
          ? "从家庭采购清单移除这 " + ids.length + " 项？"
          : "Remove " + ids.length + " checked items from the family list?",
      )
    )
      load(ids);
  };
  load();
})();
