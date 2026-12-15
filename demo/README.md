# Butler browser demo

The kitchen, shopping list and [ReturnRadar](../../demo/src/radar/README.md) share one offline app, a language picker and the existing browser-local list. The root opens Kitchen. The `/try/zh/?lang=zh`, `/shopping/?lang=zh` and `/return-radar/?lang=zh` links work directly. Use the three tabs without reloading, including when storage is disabled. The kitchen examples support eight locales. Shopping, returns and the signed-in website currently use Chinese or English.

In Kitchen, try “out of milk” using the example button. Open Shopping to assign the new item to a store, then export only that store. Checking an item changes the pending list without touching stock. Reporting a purchase through Kitchen updates the sample inventory and clears the corresponding pending product. Using all eggs reopens the entry. Reset requires confirmation and restores the kitchen and list. Family purchases reset too. Local orders stay separate. Chat history is discarded.

Open **Kitchen → Family purchases** or `/try/zh/?lang=zh#purchases`. Type “bought 12 eggs” and “bought 6 eggs” in the English kitchen. Enter the buyer, actual store and package date on each of the two records. The stock counter adds up to 18. Using four eggs changes it to 14 while both purchase records keep their original quantities. **Share purchase** from a receipt requires separate review and does not affect stock.

Try the full flow with Oat milk from Costco. Check it off, then tap **Put away**. Select it in Kitchen to record a receipt or mark it used up. **Used up · Restock** restores its original list entry, quantity and assigned store. The demo also understands the exact “Out of oat milk” pattern for a unique stocked item. If multiple batches of eggs or tomatoes come from different stores, the aggregate restock does not guess a store.

**Receipt** on a purchase and **Choose from bought items** on the Receipts tab both open the same local draft. Saving requires review. Subsequent restocks retain the shopping marker and start a new receipt. A saved order links to its current shopping row while the purchase is still on the list. Upcoming deadlines stay on the Receipts tab. Try **Receipts → Try a price match**. The sample compares $42.50 with $31.95. A $10.55 adjustment could take the purchase below the $40 minimum for a $4 card offer. Copy the draft, record a simulated submission, then record an $8 credit. Net cost is $34.50 until other credits actually post. The demo does not contact any merchant or bank. Only v2 receipt backups can be imported. Use fictional data only. Anyone using the same browser profile can see this signed-out demo.

This static package has no login, database or messaging credentials. Authenticated household data belongs to the [separate Worker login](../WEB_LOGIN.md). Do not host the demo on the service origin.

Run from `worker/` using Node 24, Python 3, Playwright for Python and Chromium. The release builder compiles the [shopping app](../../demo/) from source and preserves its local storage key. There is no separate snapshot to keep in sync.

```sh
npm ci
npm run check
npm test
node_modules/.bin/tsc -p ../demo/tsconfig.json
node --test scripts/check-trial.mjs ../demo/src/radar/scripts/*.test.mjs
python3 scripts/build-demo.py /tmp/butler-demo.zip
python3 ../demo/test_browser.py
python3 ../demo/test_release.py /tmp/butler-demo.zip
```

Keep the ZIP for local testing during Merry Shipmas. The old demo hostname now redirects to the event site. Check `/shopping/` for the shared list and try `/?lang=en` with the buy, use and inventory examples. The live messaging link clearly marks the enrollment requirement. The script preserves the list's inline code and existing Content Security Policy hashes and includes the same app at every existing language path.
