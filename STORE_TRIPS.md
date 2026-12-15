# 到店采购 · Store trips

## 用短信查看、认领或导出

家人照常添加商品，明确指定到哪一家店采购。到店后私聊 Butler，不需要 iMessage。用以下虚构清单即可试用。

| 中文 | English | 结果 |
| --- | --- | --- |
| 要买两袋大米 | need 2 bags of rice | 添加未买项。 |
| 设置商店 大米 = Trader Joe’s | set store rice = Trader Joe’s | 只给大米指定商店。 |
| 我到 Trader Joe’s 了 | I'm at Trader Joe’s | 仅回复这家店的未买项和数量。家人不会收到消息。 |
| 1 | 1 | 菜单标明「认领采购」时，主动认领这家店的采购。 |
| 2 | 2 | 在到店菜单中获取[本店私有导出链接](SHOPPING_EXPORT.md)，可复制或手动运行 Apple 提醒事项快捷指令。 |
| 取消认领 Trader Joe’s | cancel trip at Trader Joe’s | 仅认领人可取消。也可以再次到店查询，按菜单回复 0。 |
| 买了两袋大米 | bought 2 bags of rice | 通过原有报买流程更新库存并移除未买项。 |

- 商店按明确归属匹配。英文忽略大小写，弯引号和直引号等价。Trader Joe’s、Trader Joes、TJ’s、TJs 和缺德舅指同一家店。其他店名使用设置时的名称。门店需区分时，可自行使用不同名字，例如 `Market North` 与 `Market South`。
- 未指定的商品不出现在到店结果里。没有匹配时，Butler 提示核对名称或指定商店，不猜测归属。买完后再次添加的商品需重新指定。
- 按当前菜单操作，数字或投票选项在 5 分钟内首次有效。认领后，家人再查该店能看到「家人已认领」，看不到认领人电话。到店查询、认领和导出都不会群发、下单、勾选或改库存。要认领后再导出，可发送 `按商店导出 Trader Joe’s`。
- 同一家庭同一商店只有一人能认领，重复点击不续期。默认 2 小时后释放。取消、该店已无待买项、认领人退出家庭或退订也会释放。

## 常用门店后台与 iPhone 到离店自动化

此功能需要 Worker 与迁移 0005。静态试玩站只使用虚构数据，没有管理权限。原有单店数量提醒不自动升级。

1. 在一对一短信发送 **常用门店** 或 **manage favorite stores**，十分钟内打开私有链接。新链接立即取代旧链接。任何当前家庭成员都能维护家庭门店，只有本人可以为自己配对手机。链接相当于临时管理权限，请勿转发。
2. 点「打开家庭门店」，添加商店名与可选的分店简称。可以从 Trader Joe’s、Costco、Whole Foods 三个建议里选，也可以输入自己的商店。不会自动添加商店或推断商品归属。
3. 例如「Costco 北店」与「Costco 南店」的商店名都填 Costco，可共用明确分配给 Costco 的同一张清单。若要分开采购，分别填不同的商店名并用「设置商店 大米 = Costco 北店」明确分配。改简称不修改匹配条件。移除家庭门店会同时撤销该门店全部新版配对，不删除商品。原单店提醒可单独按下文停用。
4. 在每家店点「配对 iPhone」，确认授权读取本店未买清单及请求离店提醒。为每个成员、每家店独立配对。密钥有效 90 天，仅显示一次。重新配对仅替换本人该分店的密钥。请勿转发密钥、快捷指令或将其交给 AI。完成后清除密钥，关闭网页。

### iPhone 设置

每个实际地点创建两条[个人自动化](https://support.apple.com/guide/shortcuts/add-automations-apdfbdbd7123/ios)。分别选择[到达和离开](https://support.apple.com/en-ge/guide/shortcuts/apd8ebfc4e8e/ios)，在手机地图上选同一分店，调整半径和时段。后台不下发坐标，新增或换分店后需要本人在手机上设置。

- 两条自动化分别添加[获取 URL 内容](https://support.apple.com/en-il/guide/shortcuts/apd58d46713f/ios)。复制网页中对应的到达或离开网址，方法 POST，Authorization 标头复制整行 Bearer 值。JSON 正文只加一个文本字段 storeId，值取自该分店。不要传入自动化输入、位置、时间或照片。
- 把返回的词典存到变量「响应」。获取 notify，仅在它为真时执行下一步。到达时从「响应」取 list，用「显示结果」查看带数量和单位的商品。离开时从「响应」取 message，用「显示通知」提醒拍照。不要使用「包含 notify」作为条件。请求失败或空响应时结束。
- 另外手动创建一条「采购拍照」快捷指令，用[从菜单中选取](https://support.apple.com/en-asia/guide/shortcuts/apdd7bf369da/ios)提供商品、小票、取消。前两项各使用「拍照」并保留相机预览，确认后「存储到相簿」，可分别存到两个自建相簿。取消分支用「停止此快捷指令」。可加入主屏幕。收到提醒后安全停下、解锁再手动运行。照片由系统照片 App 管理，可能按 iCloud 设置同步，Butler 不接收或识别图片。
- 首次在解锁时手动测试，按需允许定位、访问 Butler、显示通知。仅拍照指令需要相机和照片权限。建议先用运行前确认并隐藏锁屏预览。锁屏时「显示结果」可能要求解锁。空清单静默，非空清单一小时内只展示一次，到达后最多三小时内可提醒一次离店拍照。即使已经明确报买清空清单，仍可收到这一次离店提醒。
- 管理页可按店撤销自己的配对。私聊「关闭到店提醒」或「disable arrival alerts」会撤销本人单店及多店授权和管理链接。换家庭或退订也会撤销。手机里的自动化需自行停用。路过门店、停车场重叠、离线、定位延迟和专注模式都可能造成误触或漏报。请在真机检查权限、两次进出、重复抑制、锁屏及两类照片保存。

### 运行与验证

仅在经授权的独立环境按顺序应用 0001 至 0005，再运行 Worker。本次开发未操作线上数据库。POST /stores 校验私有会话和在籍状态。POST /stores/arrive 和 /stores/leave 仅接受配对授权。D1 只留授权、下一次提醒时间和短时离店有效期，不建立轨迹或事件历史。服务器仍能从请求推断到离店时间。不会发送家庭消息、认领、导出、下单或更改库存。

从 worker 目录运行 npm run check 和 npm test。另用可选的 playwright-core 和 Chrome 运行 node scripts/check-stores-ui.mjs，或将 CHROMIUM 指向可用浏览器。测试在本地模拟短信和 D1，不接触真实位置和相册。

## 旧版单店提醒（仅数量）

自动化只在手机上判断位置，按需显示本地通知。它不会自动发短信、认领、导出或写提醒事项。一个成员可配置一家店。家人可分别选择。

1. 确认本店至少有一项已指定的未买商品。私聊 `开启到店提醒 Trader Joe’s` 或 `enable arrival alerts for Trader Joe’s`。新的有效设置会立即替换此前授权。不要把链接转发给他人。
2. 在 10 分钟内打开短信中的设置链接，点「确认并生成密钥」。只有首次确认会显示密钥。页面提供三个可点选复制的字段。密钥仅可用于该成员本家庭这一家店的数量提醒，90 天后失效。不要分享包含密钥的快捷指令或截图。
3. 在「快捷指令」新建一个单独的到店提醒指令。按 [Apple 获取 URL 内容说明](https://support.apple.com/guide/shortcuts/apd58d46713f/ios)，添加「获取 URL 内容」，复制页面的固定 HTTPS 地址，展开更多选项，方法选 POST。按下表填入其余两项。

| 字段 | 填写内容 |
| --- | --- |
| 标头 `Authorization` | 复制页面的整个值，包括 `Bearer` 和空格。 |
| 请求体 JSON | 只加一个文本字段 `storeId`，粘贴页面的商店 ID。不要添加位置、地址、设备名、触发时间或「快捷指令输入」。 |

4. 从「URL 内容」获取词典值 `notify`。加入「如果」，明确比较布尔值为真。仅此分支从**同一个返回词典**取 `message` 并「显示通知」。不要只判断字段存在，静默结果也有 `notify` 字段。失败、缺少字段或值为假时直接结束。
5. 先在解锁时手动运行，按提示允许访问该 Butler 站点和显示通知。一次有效测试也会占用 60 分钟的防重复窗口。空清单不会占用窗口，重复触发不会延长窗口。
6. 为指令[添加自动化](https://support.apple.com/guide/shortcuts/add-automations-apdfbdbd7123/ios)，选[到达](https://support.apple.com/guide/shortcuts/apd8ebfc4e8e/ios)，只在手机上选择同一家店、调整范围与时段。按系统提示允许定位。先选运行前确认，验证后再决定是否允许自动和锁屏运行。建议隐藏锁屏通知预览。
7. 收到待买数量后，再主动私聊 `我到 Trader Joe’s 了` 查看清单和操作选项。密钥没有读取商品明细、生成导出或认领的权限。
8. 撤销时私聊 `关闭到店提醒` 或 `disable arrival alerts`，再停用手机自动化并移除密钥。换家庭、退订、重新配对都会使旧密钥失效，恢复短信不会恢复授权。

**真机验收**需要确认定位、网络、通知、锁屏与专注模式的实际表现。路过附近道路也可能触发，定位延迟、范围过小或离线可能漏报。用测试店验证进入、短时离开再进入、无待买项、两人同时认领和撤销后的行为。云端测试不包含真实定位、个人设备权限或 Apple 提醒事项写入。

## Worker notes

Apply `migrations/0004_store_trips.sql` after 0003. It normalizes the documented aliases on existing assignments, adds per-household store claims and stores at most one setup or device grant per member. Use the trusted HTTPS `EXPORT_ORIGIN` already configured for shopping exports.

- Signed, private SMS opens the existing single-use menu. A conditional insert or expired-row update in D1 admits only one claimant per household and store. Other members can still export.
- `GET /arrive/setup` serves a generic shell. An explicit confirmation posts the fragment token to the same path. The Worker atomically exchanges it for a separate random bearer credential. D1 retains only a digest. Neither family codes, phone numbers nor export tokens authorize the device.
- `POST /arrive` accepts the HTTP authorization header and exactly one JSON field, `storeId`. It checks the credential, store, membership, opt-out and expiry. A transaction counts assigned unbought rows and reserves the next notification time. A successful response contains `notify`, `count` and `message`. Empty and duplicate checks return only `{"notify":false}`. Revoked grants return 401.
- No device check-in history, item details or location are sent to family members. Device checks do not write to SMS, event or shopping logs. The service can infer the selected store and request time. It keeps only the current authorization and cooldown for device checks. SMS setup and check-in bodies are redacted in the message log. Hourly cleanup in the scheduled handler prunes expired state when scheduling is enabled. Expiry checks work even with cron off.

Run `npm run check` and `npm test` from `worker/`. Tests cover signed webhook delivery with mock replies, local workerd and D1 races, and the exact JSON exchange with synthetic stores. No actual SMS or location trigger is needed.
