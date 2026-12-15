const association = {
  appclips: { apps: ["FXQRBV7H58.app.vvtao.butler.Clip"] },
  applinks: {
    details: [
      {
        appIDs: ["FXQRBV7H58.app.vvtao.butler"],
        components: [{ "/": "/checklist" }],
      },
    ],
  },
};

export function applePage(request: Request) {
  if (!["GET", "HEAD"].includes(request.method)) return;
  const path = new URL(request.url).pathname;
  const head = request.method === "HEAD";
  if (
    path === "/.well-known/apple-app-site-association" ||
    path === "/apple-app-site-association"
  )
    return new Response(head ? null : JSON.stringify(association), {
      headers: {
        "content-type": "application/json",
        "cache-control": "public,max-age=3600",
      },
    });
  if (path !== "/support" && path !== "/privacy") return;
  const privacy = path === "/privacy";
  const title = privacy ? "隐私政策 · Privacy" : "使用帮助 · Support";
  const content = privacy
    ? `<p>2026-12-14 · Butler iOS / App Clip</p>
    <h2>清单和位置</h2><p>本机清单和收藏保存在设备上。移除商品、取消收藏或删除 App 可清除相应数据。只有你点击附近时才请求定位；地图、地点搜索和导航由 Apple 地图提供，Butler 服务器不会收到你在 App 中的位置。开启实时活动后，锁屏和灵动岛会显示采购数量。</p>
    <h2>家庭链接</h2><p>导入时，App 将私密令牌通过 HTTPS 发往 butler.vvtao.app，确认同步时还会发送已勾选商品的标识，从共享清单移除这些商品。链接有效期 10 分钟，令牌和导入的内容只在应用内存中使用。短信试玩由 Linq 提供，请勿发送敏感信息。服务端用化名关联共享清单，链接失效不代表删除清单。回复 STOP 可停止短信并撤销导出链接。</p>
    <p>Local lists and favorites stay on your device. Apple Maps handles optional location, searches and navigation. Live Activities display counts. Import sends a temporary access token to Butler; confirming sync sends selected item IDs to remove from your shared list. Expiry does not delete the shared list. Text STOP to revoke links and stop sandbox messages. We do not sell your data or use advertising trackers.</p><a href="/support">使用帮助 · Support</a>`
    : `<h2>清单与实时活动</h2><p>输入商品后点加号，点商品标记已买，左滑可删除。点「开始采购」后允许实时活动，可在锁屏及受支持机型的灵动岛查看进度。若未显示，请检查 iPhone 设置中的实时活动权限。</p>
    <h2>家庭清单与轻 App</h2><p>家庭链接有效期为 10 分钟。请使用最新完整链接。导入后勾选并确认同步，仅从共享清单移除已买项。未使用短信服务也可以创建本机清单。</p>
    <h2>附近超市</h2><p>点「附近」后按提示允许定位，或输入城市和店名。点星标收藏，点箭头使用 Apple 地图导航。</p>
    <p>Add items with +, tap to check off, and swipe to delete. Start a Live Activity for progress on the Lock Screen. Search by store and city if location is off. Family links expire after ten minutes.</p>
    <a href="/privacy">隐私政策 · Privacy</a>`;
  return new Response(
    head
      ? null
      : `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Butler · ${title}</title><style>body{font:17px/1.65 system-ui;max-width:40rem;margin:auto;padding:30px 20px;color:#163f37;background:#faf8f4}h2{font-size:21px}a{color:#146244}</style><a href="/">Butler</a><h1>${title}</h1>${content}</html>`,
    {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "referrer-policy": "no-referrer",
        "content-security-policy":
          "default-src 'none'; style-src 'unsafe-inline'",
      },
    },
  );
}
