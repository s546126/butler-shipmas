import { script } from "./shortcut-prompt";

export function storesPage(zh: boolean, nonce: string) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const strings = {
    rename: t("修改简称", "Rename"),
    remove: t("移除", "Remove"),
    enable: t("配对 iPhone", "Pair iPhone"),
    rotate: t("重新配对", "Replace key"),
    revoke: t("撤销我的授权", "Revoke my key"),
    empty: t(
      "还没有常用门店。可先添加一家。",
      "Add your first favorite store below.",
    ),
    error: t(
      "操作未完成。请检查名称是否重复或重新发送「常用门店」。",
      "Check for duplicate names or text “favorite stores” for a fresh link.",
    ),
    confirm: t(
      "从全家常用门店移除并撤销此门店的所有新配对？原采购清单保持不变。",
      "Remove this favorite and revoke everyone's linked list shortcuts for it? Groceries are unchanged.",
    ),
    consent: t(
      "允许我的手机在 90 天内读取此店未买清单并请求离店拍照提醒？此店的旧配对将失效。",
      "Allow this phone to read this store’s list and request a departure reminder for 90 days? This replaces your previous key for this favorite.",
    ),
    done: t("已更新", "Updated"),
    active: t("我已配对", "Paired"),
    auth: t("授权标头", "Authorization"),
  };
  return `<!doctype html>
<html lang="${t("zh-Hans", "en")}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Butler · ${t("常用门店", "Favorite stores")}</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;background:#faf8f4;color:#1c1c1e;font:16px/1.5 system-ui,sans-serif}
main{max-width:640px;margin:auto;padding:24px 16px 48px}header{color:#875e12;letter-spacing:2px;font-weight:700;font-size:13px}
h1{margin:8px 0;font-size:28px}h2{font-size:19px;margin:0 0 6px}p{margin:6px 0 14px}
article,form,details,#recipe{padding:18px;border:1px solid #e6e2dc;border-radius:20px;background:white;margin:14px 0}
button,input{font:inherit;border:1px solid #d4d4db;padding:9px 13px;border-radius:14px;min-height:44px;background:white;color:inherit}
input{display:block;width:100%;margin:5px 0 12px}button{border-radius:24px;color:#006ad7;cursor:pointer;font-size:15px;font-weight:600}
button.primary{background:#006ad7;color:white;border-color:#006ad7}button.danger{color:#ae3226}
button:focus-visible,input:focus-visible{outline:2px solid #006ad7;outline-offset:2px}
article div{display:flex;gap:6px;flex-wrap:wrap}button:disabled{opacity:.55}summary{font-weight:600;cursor:pointer}
li{margin-block:10px}ol{padding-inline-start:22px}code{overflow-wrap:anywhere}#status{color:#875e12}h2,p{overflow-wrap:anywhere}
</style></head><body><main>
<header>BUTLER</header>
<h1>${t("常用门店", "Favorite stores")}</h1>
<p>${t("全家共用门店，手机单独配对。位置只在 iPhone 设置。请勿转发此页。", "Stores are shared with your household. Pair each phone separately. Locations stay on iPhone. Keep this link private.")}</p>
<button class="primary" id="open">${t("打开家庭门店", "Open household stores")}</button>
<p id="status" role="status"></p>
<section id="manage" hidden>
<div id="stores"></div>
<form id="add" autocomplete="off">
<h2>${t("添加门店", "Add a store")}</h2>
<label>${t("采购清单中的商店名", "Store on the shopping list")}<input id="store" list="ideas" maxlength="40" placeholder="Costco" required></label>
<datalist id="ideas"><option value="Trader Joe's"><option value="Costco"><option value="Whole Foods"></datalist>
<label>${t("门店简称（可选）", "Branch label (optional)")}<input id="label" maxlength="40" placeholder="${t("例如 Costco 北店", "e.g. Costco North")}"></label>
<p>${t("只匹配明确指定的商店。多家分店可共用同一商店清单。改简称不会改变归属。", "Only explicitly assigned groceries appear. Branches may share a list. Changing a label leaves assignments intact.")}</p>
<button class="primary">${t("添加到家庭门店", "Add to favorites")}</button>
</form>
<section id="recipe" hidden>
<h2 id="heading"></h2>
<p>${t("密钥只显示一次，只能粘贴到自己的快捷指令。请勿分享或粘贴给 AI。", "Shown once. Paste the key only into your own shortcut. Never share it or put it in an AI prompt.")}</p>
<label>Authorization<input id="auth" readonly autocomplete="off"></label>
<label>storeId<input id="storeId" readonly></label>
<label>${t("到达", "Arrive")}<input id="arrive" readonly></label>
<label>${t("离开", "Leave")}<input id="leave" readonly></label>
<ol>
<li>${t("在快捷指令为此门店分别创建「到达」和「离开」个人自动化。选同一家分店，在地图上调整范围。", "Create separate Arrive and Leave personal automations for this branch in Shortcuts. Choose the same place and adjust its radius.")}</li>
<li>${t("各添加「获取 URL 内容」，选对应网址，使用 POST。添加上方 Authorization 标头，JSON 正文仅填文本字段 storeId。不要传位置、图片或自动化输入。", "For each, Get Contents of URL using the matching URL, POST, the Authorization header and a JSON body with just the text field storeId. No location, images or shortcut input.")}</li>
<li>${t("仅当返回词典的 notify 为真时执行。到达时从同一词典取 list 并「显示结果」。离开时取 message 并「显示通知」。建议启用运行前确认并隐藏通知预览。", "Only if notify is true, use Show Result with list on arrival or Show Notification with message on departure. Use the same response dictionary. Confirm before running and hide lock-screen previews.")}</li>
</ol>
<button id="hide">${t("隐藏并清除密钥", "Hide and clear key")}</button>
</section>
<details><summary>${t("离店后如何拍照记录", "How to save a photo after leaving")}</summary>
<p>${t("手动新建「采购拍照」快捷指令。用「从菜单中选取」选择商品、小票或取消。商品和小票分支各用「拍照」，保留相机预览，再「存储到相簿」。取消则停止。收到提醒后，解锁手机，安全停下再主动运行。", "Create a separate Grocery Photo shortcut with Choose from Menu for Product, Receipt or Cancel. For either photo choice, use Take Photo with preview, then Save to Photo Album. Cancel stops. When notified, stop somewhere safe, unlock and run it yourself.")}</p>
<p>${t("照片由系统照片 App 保存，可能按你的 iCloud 设置同步。Butler 不接收照片，不自动记账或报买。", "Photos may sync according to your iCloud settings. Butler receives no photos and records no purchase.")}</p></details>
</section>
</main>
<script nonce="${nonce}">
const $=id=>document.getElementById(id);
const t=JSON.parse(${script(JSON.stringify(strings))});
const key=location.hash.slice(1);
history.replaceState(null,"",location.pathname);
window.addEventListener("hashchange",()=>location.reload());
let clearTimer;
function clearKey(){
  clearTimeout(clearTimer);
  $("auth").value="";$("recipe").hidden=true;
}
$("hide").onclick=clearKey;
window.addEventListener("pagehide",clearKey);
for(const field of document.querySelectorAll("input[readonly]"))field.onclick=()=>field.select();
async function api(body){
  const response=await fetch("/stores",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+key},body:JSON.stringify(body)});
  if(!response.ok)throw Error();
  return response.json();
}


function render(stores){
 $("open").hidden=true;$("manage").hidden=false;
 $("stores").textContent=stores.length?"":t.empty;
 for(const item of stores){
   const {id,label,store,enabled}=item;
   const row=document.createElement("article");
   const title=document.createElement("h2");
   const caption=document.createElement("p");
   title.textContent=label;
   caption.textContent=store+(enabled?" · "+t.active:"");
   const bar=document.createElement("div");
   function button(text,fn,css=""){
     const b=document.createElement("button");
     b.textContent=text;b.className=css;b.onclick=fn;bar.append(b);
   }
   button(enabled?t.rotate:t.enable,()=>{
     if(confirm(t.consent))update({action:"enable",id,scope:"store-list-and-photo-reminder"},label);
   },"primary");
   if(enabled) button(t.revoke,()=>update({action:"revoke",id}));
   button(t.rename,()=>{
     const name=prompt(t.rename,label);
     if(name&&name!==label)update({action:"rename",id,label:name});
   });
   button(t.remove,()=>{if(confirm(t.confirm))update({action:"remove",id})},"danger");
   row.append(title,caption,bar);$("stores").append(row);
 }
}
let busy=false;
async function update(body,label){
 if(busy)return;
 busy=true;
 $("status").textContent="";
 clearKey();
 try{
   const result=await api(body);
   if(body.action==="enable"){
     $("heading").textContent=label;
     $("auth").value="Bearer "+result.credential;
     $("storeId").value=result.storeId;
     for(const path of ["arrive","leave"])$(path).value=location.origin+"/stores/"+path;
     clearTimer=setTimeout(clearKey,600000);
     $("recipe").hidden=false;$("recipe").scrollIntoView();
   }
   if(body.action==="add")$("add").reset();
   render(body.action==="list"?result.stores:(await api({action:"list"})).stores);
   if(body.action!=="list")$("status").textContent=t.done;
 }catch{
   $("status").textContent=t.error;
   $("status").scrollIntoView();
 }finally{busy=false}
}
$("open").onclick=()=>update({action:"list"});
$("add").onsubmit=e=>{
 e.preventDefault();
 const store=$("store").value.trim();
 update({action:"add",store,label:$("label").value.trim()||store});
};
</script></body></html>`;
}
