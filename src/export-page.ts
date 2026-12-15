import { Store } from "./core";
import { readExport } from "./shopping-export";
import { copyScript, script } from "./shortcut-prompt";

const headers = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow, noarchive",
  "x-butler-runtime": "worker",
};

export async function exportPage(req: Request, db: Store, zh: boolean) {
  if (req.method === "GET" || req.method === "HEAD") {
    const nonce = crypto.randomUUID();
    return new Response(req.method === "HEAD" ? null : page(zh, nonce), {
      headers: {
        ...headers,
        "content-type": "text/html; charset=utf-8",
        "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
      },
    });
  }
  if (req.method !== "POST")
    return new Response(null, { status: 405, headers });
  const invalid = () =>
    Response.json({ error: "invalid_or_expired" }, { status: 410, headers });
  if (!/^application\/json(?:;|$)/i.test(req.headers.get("content-type") ?? ""))
    return invalid();
  const body = await req.json<{ token?: unknown }>().catch(() => null);
  if (typeof body?.token !== "string") return invalid();
  const data = await readExport(db, body.token);
  return data ? Response.json(data, { headers }) : invalid();
}

// Pasted into iOS Shortcuts' "Describe a shortcut" box. {origin} is filled in
// by the page so the prompt matches the host the link was opened on.
export function prompt(zh: boolean) {
  return zh
    ? `创建一个名为「Butler Shopping」的快捷指令：
1. 接收「快捷指令输入」（文本），把它作为 token。
2. 用「获取 URL 内容」向 {origin}/export 发送 POST 请求，请求体为 JSON，包含文本字段 token，值为快捷指令输入。
3. 从返回的词典中获取 version；如果 version 不等于 1，就停止运行。
4. 从同一个返回结果中获取 items，对其中每一项重复：
   a. 获取该项的 title 和 marker；
   b. 在我选定的同一个提醒事项列表中，查找备注包含 marker 的提醒事项，包括已完成的提醒事项；
   c. 只有找到的数量为 0 时，才在该列表中新建提醒事项，标题为 title，备注为 marker。
5. 不要删除或修改已有的提醒事项。`
    : `Create a shortcut named "Butler Shopping":
1. Receive the Shortcut Input (text) and use it as token.
2. Use Get Contents of URL to send a POST request to {origin}/export with a JSON body containing the text field token set to the Shortcut Input.
3. Get version from the response dictionary. If version is not 1, stop the shortcut.
4. Get items from the same response and repeat with each item:
   a. Get the item's title and marker.
   b. In the one Reminders list I choose, find reminders whose notes contain marker, including completed reminders.
   c. Only if the number found is 0, add a new reminder to that list with title as the title and marker as the notes.
5. Never delete or edit existing reminders.`;
}

// This shell is identical for every list. Only a deliberate click submits the fragment.
function page(zh: boolean, nonce: string) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  return `<!doctype html>
<html lang="${t("zh", "en")}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Butler · ${t("采购清单", "Shopping list")}</title>
<style nonce="${nonce}">
*{box-sizing:border-box}
body{margin:0;background:#faf8f4;color:#1c1c1e;font:16px/1.55 system-ui,sans-serif}
main{max-width:35rem;margin:auto;padding:9vh 22px 50px;overflow-wrap:anywhere}
b{color:#875e12;letter-spacing:.1em}h1{line-height:1.2;font-size:2rem;margin:12px 0}
p,li{color:#46464b}li{margin:12px 0}ol{padding-left:1.5rem}
button,a{font:inherit;cursor:pointer;color:#0057ba}
button,.run{display:inline-block;text-decoration:none;border:0;border-radius:14px;padding:12px 18px;color:white;background:#006ad7;margin:4px 4px 8px 0;font-weight:600}
.run{background:#1c1c1e}button:disabled{opacity:.65}button[hidden],[hidden]{display:none}
details{margin-top:20px;border-top:1px solid #dedbd4;padding:16px 0}
summary{font-weight:600;cursor:pointer}h2{font-size:1.25rem;margin:28px 0 4px}
.steps li{margin:14px 0}.note{font-size:.9rem}#setup{border-top:1px solid #dedbd4;margin-top:24px}textarea{background:white;color:inherit;display:block;font:inherit;padding:16px;border:1px solid #dedbd4;border-radius:16px;width:100%;resize:vertical;margin:12px 0}
</style>
<main>
<b>BUTLER</b>
<h1>${t("采购清单", "Shopping list")}</h1>
<div id="intro">
<p>${t("链接有效期为 10 分钟。请勿转发。", "This private link lasts 10 minutes. Please don’t share it.")}</p>
<button id="view">${t("查看未买项", "View unbought items")}</button>
</div>
<p role="status" id="status"></p>
<section id="list" hidden>
<textarea readonly id="plain" aria-label="${t("清单文本", "List text")}"></textarea>
<button id="copy">${t("复制清单", "Copy list")}</button>
<a class="run" id="run">${t("运行已设置的快捷指令", "Run saved shortcut")}</a>
<details id="raw" hidden><summary>JSON · v1</summary><textarea readonly rows="10" id="json" aria-label="JSON"></textarea></details>
</section>
<section id="setup">
<h2>${t("首次设置 Apple 提醒事项", "Set up Apple Reminders")}</h2>
<p>${t("只需设置一次。快捷指令可以按描述自动生成：", "One-time setup. Shortcuts can build it from a description:")}</p>
<ol class="steps">
<li>${t("复制下面的描述。", "Copy the description below.")}<br><button id="copyPrompt">${t("复制 Prompt", "Copy prompt")}</button></li>
<li>${t("打开新建快捷指令，粘贴到「描述快捷指令」并生成。提醒事项列表请选一个可写的列表。", "Open a new shortcut, paste into “Describe a shortcut” and generate it. Choose a writable Reminders list.")}<br><a class="run" href="shortcuts://create-shortcut">${t("打开新建快捷指令", "Open new shortcut")}</a></li>
</ol>
<textarea readonly rows="6" id="prompt" aria-label="${t("快捷指令描述 Prompt", "Shortcut description prompt")}"></textarea>
<p class="note">${t("生成后核对名称为 Butler Shopping、地址正确，然后回到此页运行。只添加新条目，不同步勾选。", "After it’s generated, check the name is Butler Shopping and the URL is right, then return here to run it. Only new items are added. Completion stays on your device.")}</p>
<details id="manual">
<summary>${t("手动创建步骤（备用）", "Manual steps (fallback)")}</summary>
<ol>
<li><a href="shortcuts://create-shortcut">${t("新建快捷指令", "Create a shortcut")}</a>${t("，命名为", " named")} <strong>Butler Shopping</strong>${t("。", ".")}</li>
<li>${t("添加「获取 URL 内容」，地址填", "Add Get Contents of URL for")} <code id="endpoint"></code>${t("。方法选 POST，请求体选 JSON，文本字段 token 的值选「快捷指令输入」。", " using POST. Set JSON text field token to Shortcut Input.")}</li>
<li>${t("获取结果的词典值 version，若不等于 1 则停止。再从同一结果获取 items，对每一项重复。", "Get Dictionary Value version. Stop unless it equals 1. Get items from the same response and Repeat with Each.")}</li>
<li>${t("在循环内，从「重复项目」分别获取 title 和 marker。查找提醒事项，要求列表是所选列表、备注包含 marker，包含已完成项。", "Inside the loop read title and marker from Repeat Item. Find Reminders matching all conditions, List is your chosen list and Notes contains marker. Include completed reminders.")}</li>
<li>${t("若查找结果的计数为 0，才添加新提醒事项到同一列表，标题为 title，备注为 marker。首次运行允许访问本站和提醒事项。", "If Count of matches is 0, Add New Reminder to that same list with title as the title and marker as Notes. Allow access to this site and Reminders on first run.")}</li>
</ol>
</details>
</section>
</main>
<script nonce="${nonce}">
const el = id => document.getElementById(id);
const token = location.hash.slice(1);
history.replaceState(null, "", location.pathname);
// A second SMS opened in this tab may navigate only the fragment. Reset the
// old view, including any in-flight read, before asking to view the new one.
window.addEventListener("hashchange", () => {
  document.querySelector("main").hidden = true;
  location.reload();
});
el("endpoint").textContent = location.origin + "/export";
el("prompt").value = ${script(prompt(zh))}.replace("{origin}", location.origin);
el("view").onclick = async () => {
  el("view").disabled = true;
  try {
    const response = await fetch("/export", {
      method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({token})
    });
    if (response.status === 410) {
      el("intro").hidden = true;
      el("status").textContent = "${t("链接无效或已过期。请重新发送「导出采购清单」。", "Link invalid or expired. Text “export shopping list” again.")}";
      return;
    }
    if (!response.ok) throw Error();
    const data = await response.json();
    el("intro").hidden = true;
    el("list").hidden = false;
    el("json").value = JSON.stringify(data, null, 2);
    el("status").textContent = data.items.length
      ? (data.store || "${t("按类目", "By category")}") + " · " + data.items.length + "${t(" 项", " items")}"
      : data.store ? data.store + " · ${t("暂无匹配商品", "No matching items")}" : "${t("采购清单为空", "Your shopping list is empty")}";
    el("plain").hidden = el("copy").hidden = el("run").hidden = el("raw").hidden = !data.items.length;
    el("plain").value = data.text;
    el("plain").rows = Math.min(16, data.text.split("\\n").length + 1);
    el("run").href = "shortcuts://run-shortcut?name=Butler%20Shopping&input=text&text=" + encodeURIComponent(token);
  } catch {
    el("status").textContent = "${t("暂时无法打开，请重试。", "Couldn’t load the list. Please retry.")}";
    el("view").disabled = false;
  }
};
// Suppress accidental double taps while iOS opens Shortcuts. Durable deduplication
// is the list-scoped marker check in the Shortcut itself.
let launched = false;
el("run").onclick = event => {
  if (launched) return event.preventDefault();
  launched = true;
  setTimeout(() => { launched = false; }, 3000);
};
${copyScript(zh)}
el("copy").onclick = () => copy("copy", "plain");
el("copyPrompt").onclick = () => copy("copyPrompt", "prompt");
</script>
</html>`;
}
