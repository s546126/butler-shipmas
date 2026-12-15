const select = (selector) => document.querySelector(selector);
const lang = document.documentElement.lang;
const labels = select("main").dataset,
  output = select("#reply"),
  initial = output.textContent;
const input = select("form input"),
  run = select("form button"),
  thread = select("#thread");
let token = select("main").dataset.token || "";
let pending = false;
// The last three exchanges stay visible: two in the thread, the newest below.
const recent = [];
function remember(message, reply) {
  recent.push([message, reply]);
  while (recent.length > 3) recent.shift();
  thread.replaceChildren(
    ...recent.slice(0, -1).map(([m, r]) => {
      const li = document.createElement("li");
      const b = document.createElement("b");
      b.textContent = m;
      li.append(b, r);
      return li;
    }),
  );
}
function showState(data) {
  if (typeof data.home === "string") select("#home").textContent = data.home;
  if (typeof data.list === "string") select("#list").textContent = data.list;
}
const sync = () => (run.disabled = pending || !input.value.trim());
input.addEventListener("input", sync);
// Tokens last five minutes. After a long pause, get a fresh one.
async function refresh() {
  const response = await fetch("/api/brain", { cache: "no-store" });
  if (!response.ok) throw Error();
  token = (await response.json()).token || "";
}
async function ask(body, retried = false) {
  const response = await fetch("/api/brain", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, token, lang }),
  });
  const data = await response.json().catch(() => ({}));
  if (data.token) token = data.token;
  if (response.status === 401 && !retried) {
    await refresh();
    return ask(body, true);
  }
  if (!response.ok) throw Error();
  return data;
}
async function send(message) {
  if (pending || !message.trim()) return;
  if (
    /^(?:请?导出\s*(?:购物|采购|买菜)清单|(?:please )?export (?:my |our |the )?(?:shopping|grocery) list)[。.!！?？]*$/i.test(
      message.trim(),
    )
  ) {
    const demo = select("#check");
    output.textContent = demo.querySelector("small").textContent;
    input.value = "";
    sync();
    demo.scrollIntoView({ block: "center" });
    demo.querySelector("input").focus({ preventScroll: true });
    return;
  }
  pending = true;
  sync();
  try {
    const data = await ask({ message });
    output.textContent = data.reply;
    showState(data);
    // Keep what the tester typed when Butler didn't understand it, so they can edit it.
    if (data.understood === false) return;
    input.value = "";
    remember(message, data.reply);
  } catch {
    output.textContent = labels.retry;
  } finally {
    pending = false;
    sync();
  }
}
select("#examples").onclick = (e) => {
  if (e.target.tagName === "BUTTON") send(e.target.textContent);
};
select("form").onsubmit = (e) => {
  e.preventDefault();
  send(input.value);
};
// Play out an arrival for a two-person family, without texting anyone.
select("#arrive-demo").onclick = async () => {
  if (pending) return;
  pending = true;
  sync();
  try {
    const data = await ask({ arrive: true, store: "Costco" });
    const steps = data.arrive?.steps ?? [];
    thread.replaceChildren(
      ...steps.slice(0, -1).map(({ who, text }) => {
        const li = document.createElement("li");
        const b = document.createElement("b");
        b.textContent = who;
        li.append(b, text);
        return li;
      }),
    );
    const last = steps.at(-1);
    output.textContent = last ? last.who + "\n" + last.text : labels.retry;
    recent.length = 0;
    showState(data);
  } catch {
    output.textContent = labels.retry;
  } finally {
    pending = false;
    sync();
  }
};
select("#reset").onclick = async () => {
  if (pending) return;
  pending = true;
  try {
    showState(await ask({ reset: true }));
    recent.length = 0;
    thread.replaceChildren();
    output.textContent = initial;
    input.value = "";
  } catch {
    output.textContent = labels.retry;
  } finally {
    pending = false;
    sync();
  }
};
async function showTurns() {
  const root = select("#turns");
  try {
    const response = await fetch(
      "/api/turns?lang=" + encodeURIComponent(lang),
      { cache: "no-store" },
    );
    if (!response.ok) throw Error();
    const { turns } = await response.json();
    root.replaceChildren(
      ...turns.map((t) => {
        const p = document.createElement("p");
        p.textContent = t.user + " → " + t.reply;
        return p;
      }),
    );
    if (!turns.length) root.textContent = labels.none;
  } catch {
    root.textContent = labels.unavailable;
  }
}
showTurns();
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) showTurns();
});

// Both examples are readable without JS. Switching them is entirely local.
const shortcutSwitch = select(".sc-switch");
if (shortcutSwitch) {
  const options = shortcutSwitch.querySelectorAll("button");
  const showScene = (selected) => {
    for (const option of options) {
      const active = option === selected;
      option.setAttribute("aria-pressed", String(active));
      document.getElementById(option.getAttribute("aria-controls")).hidden =
        !active;
    }
  };
  for (const option of options)
    option.addEventListener("click", () => showScene(option));
  showScene(options[0]);
  shortcutSwitch.hidden = false;
}

const languageMenu = select(".language");
const keepFragment = () => {
  const hash = ["#at-store", "#shortcuts", "#sc-install"].includes(
    location.hash,
  )
    ? location.hash
    : "";
  for (const link of languageMenu.querySelectorAll("a")) link.hash = hash;
  if (hash === "#sc-install") select("#sc-install").open = true;
};
keepFragment();
window.addEventListener("hashchange", keepFragment);
document.addEventListener("click", (event) => {
  if (!languageMenu.contains(event.target)) languageMenu.open = false;
});
languageMenu.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    languageMenu.open = false;
    languageMenu.querySelector("summary").focus();
  }
});

const customStore = select("#sc-name"),
  storeLabels = document.querySelectorAll("[data-store]"),
  placeholder = storeLabels[0].textContent;
const copyName = select(".sc-copy"),
  originalLabel = copyName?.textContent;
const currentStore = () => customStore.value.trim();
const mapLink = select("#apple-map"),
  brands = Array.from(select("#brands").children);
const normalize = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
let center;
function refreshStore() {
  const name = currentStore(),
    q = normalize(name);
  for (const el of storeLabels) el.textContent = name || placeholder;
  copyName.hidden = !name;
  copyName.textContent = originalLabel;
  const url = new URL("https://maps.apple.com/");
  url.searchParams.set("q", name || "grocery stores");
  if (center) url.searchParams.set("near", center);
  mapLink.href = url.href;
  brands.forEach((b, i) => {
    b.hidden = q ? !normalize(b.textContent).includes(q) : i >= 7;
    b.setAttribute("aria-pressed", String(b.textContent === name));
  });
}
if (copyName) {
  select("#sc-store").hidden = false;
  for (const b of brands)
    b.onclick = () => {
      customStore.value = currentStore() === b.textContent ? "" : b.textContent;
      refreshStore();
    };
  customStore.oninput = refreshStore;
  customStore.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) mapLink.click();
  };
  refreshStore();
  const nearby = select("#locate"),
    status = select("#map-status");
  nearby.onclick = () => {
    const fail = () => {
      nearby.disabled = false;
      status.textContent =
        lang === "zh"
          ? "无法定位，请输入店名或城市，在 Apple 地图查看。"
          : mapLink.textContent;
    };
    if (!navigator.geolocation) return fail();
    nearby.disabled = true;
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        nearby.disabled = false;
        const lat = Number(coords.latitude.toFixed(2)),
          lon = Number(coords.longitude.toFixed(2));
        center = lat + "," + lon;
        const frame = document.createElement("iframe");
        frame.title = nearby.textContent;
        frame.referrerPolicy = "no-referrer";
        const bounds = [lon - 0.025, lat - 0.016, lon + 0.025, lat + 0.016]
          .map((v) => v.toFixed(3))
          .join(",");
        frame.src =
          "https://www.openstreetmap.org/export/embed.html?layer=mapnik&bbox=" +
          encodeURIComponent(bounds);
        select("#map-frame").replaceChildren(frame);
        refreshStore();
      },
      fail,
      { timeout: 8000, maximumAge: 60000 },
    );
  };
  copyName.addEventListener("click", async () => {
    const name = currentStore();
    if (!name) return;
    try {
      await navigator.clipboard.writeText(name);
      if (currentStore() === name)
        copyName.textContent = copyName.dataset.copied;
    } catch {
      if (currentStore() === name) {
        const range = document.createRange();
        range.selectNodeContents(select("#sc-install [data-store]"));
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        copyName.textContent = copyName.dataset.manual;
      }
    }
  });
}
