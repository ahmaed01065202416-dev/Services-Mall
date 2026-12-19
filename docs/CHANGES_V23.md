# V23 — direct-sale commission ("dues"), click packages, device notifications, admin regroup

## What changed
1. **Search box**: the typed text no longer hides under the icon (`css/csp.css`).
2. **Blog list**: falls back to a simple query + client-side sort when the indexed query fails (`js/blog-engine.js`).
3. **Direct-sale commission** (`functions/api/dues.js`, `functions/_shared/dues.js`, `js/dues.js`, `css/dues.css`, page `#dues`
   + admin tab «المستحقات والعمولة»):
   - the customer pays the merchant directly; the site books a commission per order (percent or fixed, per products / services);
   - when the unpaid commission reaches the limit (default 100 EGP) NEW orders are stored but hidden from the merchant
     (the order's `sellerId` is blanked, the real one kept in `heldSellerId`) until the admin approves a payment proof;
   - payment methods (Fawry / Vodafone Cash / InstaPay / bank) are chosen and filled by the admin;
   - cancelling / declining an order takes its commission back; direct orders have their own status machine
     (seller delivers → buyer confirms → review enabled).
4. **Admin switches** (`settings/duesConfig`): dues on/off · show the site checkout (gateway) · show the Escrow badge.
   Defaults: checkout and Escrow badge HIDDEN. Static HTML uses `.if-escrow / .if-no-escrow / .if-online / .if-no-online`.
5. **Click packages** for link-marketing stores: plans have `days` (weekly = 7, monthly = 30) + `clicks` quota (0 = unlimited);
   free plan once per period; paid plans are paid by transfer + proof (no gateway needed).
6. **«تاجر موثّق»** is now real: written to `verified_sellers/{uid}` when a KYC application is approved. Admin → المستحقات →
   نظرة عامة → «مزامنة علامة التوثيق» marks merchants approved earlier.
7. **Device notifications** (Web Push, no third party): `functions/api/push.js`, `functions/_shared/webpush.js`, `js/push.js`,
   `sw.js`. A cron sweep (every minute) pushes new notification documents.
8. **Admin dashboard tabs** grouped into 5 sections (`js/dashboard.js`, `css/dues.css`).

## Deploy checklist
- [ ] Deploy `firestore.rules` (new collections: seller_dues, dues_orders, dues_proofs, dues_adjustments, seller_pay_info,
      verified_sellers, push_subs; orders keep the dues fields server-only; settings/duesPayMethods is admin-only).
- [ ] Push `functions/`, `js/`, `css/`, `sw.js`, `index.html`, `blog/index.html` (CSS bundles are NOT affected).
- [ ] Admin → المستحقات والعمولة → الإعدادات: enable the payment methods you want, set commission + limit, Save.
- [ ] Admin → المستحقات والعمولة → نظرة عامة → «مزامنة علامة التوثيق» (once).
- [ ] Notifications: `node scripts/gen-vapid.mjs`, then add `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (secret) to the Pages project
      (optional `VAPID_SUBJECT=mailto:you@example.com`), and redeploy the cron worker: `cd cron-worker && npx wrangler deploy`
      (it now has an every-minute trigger; `ADMIN_SECRET` must already be set there).
- [ ] Link-marketing plans: edit each plan in Admin → التسويق بالرابط and set the click quota.

## Known limits (be aware)
- Commission accrues when the order is **placed** and is taken back on cancel/decline — not on completion.
- Digital products are no longer delivered automatically after payment in direct mode; the seller delivers from the order page.
- The cart's site checkout is hidden while online payment is hidden; each product is ordered from its own page.
- Push needs the cron worker; iPhone users must install the site to the home screen first.
- Stats counters that were fed by escrow release (e.g. seller completed-orders totals) do not count direct orders.
