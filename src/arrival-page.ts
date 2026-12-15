import { copyScript, script } from "./shortcut-prompt";

// Placeholders are filled in by the page after pairing, so the credential never
// appears in the HTML. Only the browser that confirmed pairing sees it.
export function prompt(zh: boolean) {
  return zh
    ? `创建一个名为「Butler 到店 · {store}」的快捷指令：
1. 用「获取 URL 内容」向 {url} 发送 POST 请求。
2. 添加请求头 Authorization，值为：{auth}
3. 请求体为 JSON，包含文本字段 storeId，值为：{storeId}
4. 从返回的词典中获取 notify；仅当 notify 为真时，用「显示通知」展示同一词典中的 message。notify 不为真时什么都不做。
5. 不要发送位置或其他任何信息。
我会再为它配置一个「到达 {store}」个人自动化来运行它。`
    : `Create a shortcut named "Butler Arrival · {store}":
1. Use Get Contents of URL to send a POST request to {url}.
2. Add the header Authorization with the value: {auth}
3. Use a JSON body with the text field storeId set to: {storeId}
4. Get notify from the response dictionary. Only if notify is true, use Show Notification to display message from the same dictionary. Do nothing if notify is not true.
5. Don't send location or any other data.
I'll run it from an "Arrive at {store}" personal automation.`;
}

// No store, token or device credential in the HTML or preview request.
export function arrivalPage(zh: boolean, nonce: string) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  return `<!doctype html>
<html lang="${t("zh", "en")}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Butler · ${t("到店提醒", "Arrival alerts")}</title>
<style nonce="${nonce}">
body{margin:0;background:#faf8f4;color:#1c1c1e;font:16px/1.55 system-ui,sans-serif}
main{max-width:34rem;margin:auto;padding:7vh 22px;overflow-wrap:anywhere}
b{color:#875e12;letter-spacing:.1em}h1{margin:8px 0;line-height:1.2}
li{margin:16px 0}ol{padding-left:1.4em}
button{background:#006ad7;color:white;border:0;border-radius:12px;font:inherit;font-weight:600;padding:12px 18px}
button:disabled{opacity:.6}button[hidden],[hidden]{display:none}
.run{display:inline-block;text-decoration:none;border-radius:12px;font-weight:600;padding:12px 18px;color:white;background:#1c1c1e}
button,.run{margin:6px 0}.steps li{margin:14px 0}.warn{color:#8a3b12;font-weight:600}
textarea{box-sizing:border-box;display:block;width:100%;font:15px/1.5 system-ui,sans-serif;padding:12px;margin:12px 0;border:1px solid #ccc;border-radius:12px;resize:vertical}
details{margin:16px 0;border-top:1px solid #dedbd4;padding-top:12px}summary{font-weight:600;cursor:pointer}
input{box-sizing:border-box;display:block;width:100%;font-size:16px;padding:10px;margin:8px 0;border:1px solid #ccc;border-radius:10px}
</style>
<main>
<b>BUTLER</b><h1>${t("到店提醒", "Arrival alerts")}</h1>
<p>${t("仅允许查询一家店的待买数量，有效期 90 天。位置范围由 iPhone 判断。手机只向 Butler 发送商店 ID 和授权信息。", "Grant 90 days of access to the item count for one store. Your iPhone checks the location and sends only a store ID and authorization to Butler.")}</p>
<p>${t("请勿分享密钥或快捷指令。可随时私聊「关闭到店提醒」撤销授权。", "Keep the key and shortcut private. Text “disable arrival alerts” to revoke access anytime.")}</p>
<button id="pair">${t("确认并生成密钥", "Confirm and generate key")}</button>
<p role="status" id="status"></p>
<section id="recipe" hidden>
<h2 id="store"></h2>
<p class="warn">${t("密钥只显示一次，已写入下面的描述。请勿转发描述、密钥或快捷指令。", "The key is shown once and is included in the description below. Don’t forward the description, key or shortcut.")}</p>
<ol class="steps">
<li>${t("复制快捷指令描述。", "Copy the shortcut description.")}<br><button id="copyPrompt">${t("复制 Prompt", "Copy prompt")}</button></li>
<li>${t("打开新建快捷指令，粘贴到「描述快捷指令」并生成。先手动运行一次，允许访问网站与通知。", "Open a new shortcut, paste into “Describe a shortcut” and generate it. Run it once manually and allow website access and notifications.")}<br><a class="run" href="shortcuts://create-shortcut">${t("打开新建快捷指令", "Open new shortcut")}</a></li>
<li id="automation"></li>
</ol>
<textarea readonly rows="6" id="prompt" autocomplete="off" aria-label="${t("快捷指令描述 Prompt", "Shortcut description prompt")}"></textarea>
<details>
<summary>${t("手动填写字段（备用）", "Manual fields (fallback)")}</summary>
<p>${t("轻点字段选中后复制。", "Tap a field to select and copy it.")}</p>
<ol>
<li>${t("新建快捷指令，添加「获取 URL 内容」。方法选 POST。", "Create a shortcut. Add Get Contents of URL with method POST.")}<input id="url" aria-label="URL" readonly>
<label>${t("标头", "Header")} · Authorization<input id="auth" readonly autocomplete="off"></label>
<label>JSON · storeId ${t("（文本）", "(Text)")}<input id="storeId" readonly></label></li>
<li>${t("从返回词典获取 notify，仅为真时用「显示通知」展示同一词典的 message。", "Get notify from the response dictionary. Only if true, Show Notification using message from the same dictionary.")}</li>
<li>${t("添加「到达」自动化，在手机上选定同一家店与范围。先手动运行并允许访问网站与通知。", "Add an Arrive automation. Choose this store and radius on your phone. Run manually first and allow website access and notifications.")}</li>
</ol>
</details>
<p id="command"></p>
</section>
</main>
<script nonce="${nonce}">
const el = id => document.getElementById(id);
const token = location.hash.slice(1);
history.replaceState(null,"",location.pathname);
window.addEventListener("hashchange", () => location.reload());
${copyScript(zh)}
el("copyPrompt").onclick = () => copy("copyPrompt", "prompt");
el("pair").onclick = async () => {
  el("pair").disabled = true;
  try {
    const response = await fetch("/arrive/setup",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token})});
    if (!response.ok) throw Error();
    const data = await response.json();
    el("pair").hidden = true;
    el("store").textContent = data.store;
    el("url").value = location.origin + "/arrive";
    el("auth").value = "Bearer " + data.credential;
    el("storeId").value = data.storeId;
    el("command").textContent = "${t("查看、认领或导出时，请私聊 Butler「我到 ", "To view, claim or export, text Butler “I’m at ")}" + data.store + "${t(" 了」。", "”.")}";
    const fill = {store: data.store, url: location.origin + "/arrive", auth: "Bearer " + data.credential, storeId: data.storeId};
    el("prompt").value = ${script(prompt(zh))}.replace(/\\{(\\w+)\\}/g, (_, key) => fill[key]);
    el("automation").textContent = "${t("在「自动化」中新建「到达 ", "In Automation, add an “Arrive at ")}" + data.store + "${t("」个人自动化，选定位置与范围，运行这个快捷指令，并设为立即运行。", "” personal automation, choose the location and radius, run this shortcut and set it to run immediately.")}";
    document.querySelectorAll("input, textarea").forEach(input => input.onclick=()=>input.select());
    el("recipe").hidden = false;
  } catch {
    el("status").textContent = "${t("链接已失效或无法连接。请重新发送开启指令。", "Link unavailable or expired. Text the enable command again.")}";
  }
};
</script>
</html>`;
}
