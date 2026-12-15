# 采购清单导出 · Shopping list export

去商店时也可以[私聊查看本店清单、主动认领采购或设置到店提醒](STORE_TRIPS.md)。

## 在短信中选择

请私聊 Butler。每个菜单有效 5 分钟，点投票选项或回复对应数字，第一次有效选择生效。没有投票时直接回复数字。重新发送导出指令会替换未完成的菜单。

| 发送 | English | 结果 |
| --- | --- | --- |
| 导出采购清单 | export shopping list | 回复 1 导出全部，回复 2 再选一家店。 |
| 按类目导出采购清单 | export shopping list by category | 导出全部未买项，无法分类的保留在「未分类」。 |
| 按商店导出采购清单 | export shopping list by store | 从清单中已指定的店铺里选择。按新菜单上的数字回复，店铺从 3 开始，0 取消。 |
| 按商店导出采购清单：街角超市 | export grocery list for Corner Market | 仅包含指定给该店的未买项。没有匹配时返回空清单。 |
| 设置商店 牛奶 = 街角超市 | set store milk = Corner Market | 给当前家庭清单上的一个未买项设置归属。用 `-` 代替店名即可清除。 |

商店归属属于本次采购条目，家人共享。按清单里的商品名设置，重名或找不到时不改动。店名最长 40 字符，英文大小写不敏感。没有指定的商品只出现在整张清单中。买完后再添加是新条目，需要重新指定。设置不发起下单，不改变库存。

点击私有链接，选择「查看未买项」，然后复制纯文本或展开 JSON。链接从生成起有效 10 分钟，持有者可读取，请勿转发。刷新丢失令牌后可从原短信重新打开，过期后请发新指令。

## iPhone 首次设置

当前分支提供[快捷指令源码](scripts/shortcut.mjs)和手机手动创建入口。尚未使用 Apple 签名或在真机上安装。无需等待签名即可用以下手动流程。先建立一个空的测试列表，使用虚构商品核对结果。

1. 在导出页展开「首次设置 Apple 提醒事项」，点「新建快捷指令」。命名为 **Butler Shopping**。它通过[快捷指令 URL 方案](https://support.apple.com/guide/shortcuts/apd624386f42/ios)接收文本令牌。只运行自己创建或核对过的同名指令。
2. 加入「获取 URL 内容」，固定填入页面显示的 Butler HTTPS 地址，路径为 `/export`。方法选 POST，请求体选 JSON。增加文本字段 `token`，值用魔法变量「快捷指令输入」。不要把某次链接写死在指令里。
3. 从 URL 内容获取词典值 `version`。仅值为 1 时继续。从**原 URL 内容**获取 `items`，选择「对每一项重复」。[Apple 的列表处理说明](https://support.apple.com/guide/shortcuts/apd9ba41d21b/ios)介绍了如何读取每个词典的值。
4. 在循环内分别从「重复项目」读取 `title` 和 `marker`。加入「查找提醒事项」，匹配**所有**条件。列表等于目标列表，备注包含 `marker` 变量。保留已完成的提醒事项参与查找。
5. 仅当查找结果为空时，加入「添加新提醒事项」。标题选 `title`，备注选 `marker`，列表选**同一目标列表**。关闭执行时显示。结束条件和循环。
6. 回到导出页面点「运行已设置的快捷指令」，首次按提示允许访问 Butler 和提醒事项。以后可直接运行。更换目标列表时同步修改查找和添加两处。

每次导入按所选列表和稳定备注标记跳过已有项。请保留备注。标题、数量、类目、导出方式和链接变化不会触发重复创建，已导入的标题也不会自动更新。中途停止可重新运行补齐缺项。删除提醒事项或删除标记后再导入会重新创建。等一次运行结束再重试，两台设备同时写入同一列表时，原生的查找与添加没有跨设备原子保证。完成状态、列表内容和目标列表名不会回传 Butler。

## 在 Mac 上生成待签名的快捷指令

在 `worker/` 下运行。默认使用仓库配置的 Butler 域名。第二个参数可以指定自己的 HTTPS 测试站点。命令只生成本地文件，使用虚构的列表名称，签名前先检查内容。

```sh
node scripts/shortcut.mjs "Shopping" https://example.invalid > /tmp/butler-workflow.json
plutil -convert binary1 -o "/tmp/Butler Shopping.unsigned.shortcut" /tmp/butler-workflow.json
plutil -lint "/tmp/Butler Shopping.unsigned.shortcut"
```

上面的测试域名不能联网导入。准备真机验证时，改为实际已配置的 HTTPS 站点并重新生成。以下命令只供在 Mac 上手动签名时使用。[Apple 签名说明](https://support.apple.com/guide/shortcuts-mac/apd455c82f02/mac)指出签名时 Apple 会收到指令副本用于验证。文件含目标站点和预填的列表名，不含购物数据、链接令牌或账户凭据。

```sh
shortcuts sign --mode anyone --input "/tmp/Butler Shopping.unsigned.shortcut" --output "/tmp/Butler Shopping.shortcut"
```

将签名后的文件私下传到 iPhone 打开，按提示选择列表。验证「查找提醒事项」和「添加新提醒事项」指向同一列表，且备注包含正确的魔法变量。Apple 的导入格式可能因系统版本而异。若签名、导入或列表绑定失败，请使用上面的手机步骤。未签名文件不能作为已安装的指令使用。

## Worker configuration and contract

- Apply `migrations/0003_shopping_export.sql` after 0002, then 0004 for store trips. Migration 0003 backfills a random ID for each existing shopping row and generates one on future inserts, including legacy imports. No Python changes are needed.
- Set `EXPORT_ORIGIN` to a trusted HTTPS origin serving this Worker. It defaults to the existing Butler origin, or `https://localhost:8787` in isolated mock mode. Match it in the Shortcut. The Worker never constructs private links from inbound Host headers.
- Numbers work without any poll configuration. To enable native polls on a compatible account, first include `poll.vote.added` in the existing signed Linq **2026-02-03** webhook subscription and set `LINQ_EXPORT_POLLS=true`. No account or subscription changes are made by this code. [Protocol selection](https://docs.linqapp.com/channel/imessage/guides/messaging/protocol-selection/) and [capability checks](https://docs.linqapp.com/channel/imessage/guides/chats/capability-checks/) gate polls to direct iMessage chats. Availability cannot establish the recipient's OS version.
- A numbered question goes out first. [Linq polls](https://docs.linqapp.com/channel/imessage/guides/messaging/polls/) return 202 on acceptance. Failure, missing capability, SMS and RCS leave the text flow usable. Only [inbound added votes](https://docs.linqapp.com/channel/imessage/guides/webhooks/events/) matching the sender, chat, poll message ID and original option ID can select. A conditional D1 delete lets one event claim each menu. Updating, removing, replaying or adding further votes cannot repeat that choice.
- The URL fragment contains a random 256-bit bearer token. D1 stores its SHA-256 digest. The message log redacts the fragment. GET/HEAD serve a generic shell without checking or consuming the token. The explicit view action and Shortcut send `POST /export` with `Content-Type: application/json` and body `{"token":"…"}`. Invalid, expired or revoked access returns 410. Each successful read rechecks the issuer’s current membership and opt-out, then reads the live unbought rows with the original store filter. A purchase between preview and import can change the result.
- JSON v1 has `version`, `mode` (`category` or `store`), `store` (nullable), `text` and flat `items`. Each item includes `id`, original stored `name`, nullable numeric `quantity`, nullable canonical `unit`, `category`, nullable `store`, formatted `title` and stable `marker`. Category headings appear only in plain text. Empty results have `items: []` and empty text.

## Local verification

From `worker/` use Node 24, `npm ci`, `npm run check` and `npm test`. The tests use SQLite, Miniflare/workerd with local D1, signed synthetic events, mocked Linq requests and a small interpreter for the generated Shortcut actions. No production probe or SMS is needed. Device acceptance still requires a signed import or manual setup, real permission prompts, a repeated run against a test list, a different target list and a compatible iMessage client for native voting.
