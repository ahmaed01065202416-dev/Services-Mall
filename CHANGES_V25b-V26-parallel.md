# CHANGES V25 — orders fix, store dashboard, payment wording, content policy

## Bugs
- **Orders missing from «طلباتي» / merchant** — `js/orders.js` listened on ONE side chosen by role (sellers → `sellerId` only,
  everyone else → `buyerId` only). It now listens on both and merges (admin unchanged).
- **«اطلب الآن» orders denied** — `js/request-system.js` did not set `paymentStatus:'no_payment'` in instant mode, which
  `firestore.rules` requires on create.

## Features
1. Affiliate cards: no «متجر خارجي» badge; card → details; button «اشترِ الآن» → original link.
2. Store dashboard (stores.js, tab «نظرة عامة»): store info, KPIs, orders/sales chart (7/30/90d), status donut, top listings, recent orders.
3. Display order: `stores.sortMode`, `services.sortOrder`, `services.storePin` (pin + arrows + mode select); public store page applies it.
5/6/9. Payment message (js/dues.js): cash to courier / cash to provider / owner wording / electronic numbers; merchant vs provider wording.
8. `services.priceUnit` + `priceNote` («السعر مقابل إيه؟») in the listing form, card and details.
10. Role badge (تاجر / مقدم خدمة / تسويق بالعمولة) on top of the store page, store cards and the dashboard.
11. Guarantor badge only when: platform ESCROW_BADGE_VISIBLE AND seller opted in AND seller is not collecting cash
    (`seller_pay_public/<uid>`, server-written). Cash sellers show no platform/guarantor payment text.
12. Content policy: `/content-policy/` page, terms §8, image gate `/api/moderate-image` (Gemini, fail-open) inside `uploadFile`,
    prohibited-text scan (listings, store profile, requests), «إبلاغ عن مخالفة» button → `reports`, notice in the listing form.

## Deploy
- `firebase deploy --only firestore:rules` (new: `seller_pay_public`, `priceUnit/priceNote/sortOrder/storePin`, `stores.sortMode`).
- Cloudflare: `GEMINI_API_KEY` must be set for image moderation (without it uploads are allowed, unchecked).
- Service worker cache bumped to `mall-local-v3.47-store-dashboard`.

## V26 (follow-up)
- **Permission error on «اطلب / اشتري خدمة»** (`request-system.js`): the order is now built from the LIVE listing (sellerId / price / orderMode),
  instant mode falls back to request-first if the listing is not instant, buying your own listing is blocked with a clear message, and
  permission errors show a helpful message. (The old build also lacked `paymentStatus:'no_payment'` in instant mode — fixed in V25.)
- **«مشترياتي»**: the main orders page now lists only what the account bought. Incoming orders live in the store dashboard → tab **«طلبات المتجر»**
  (filters, buyer, price, payment, shipping details, open chat).
- **Big category system** (`js/taxonomy.js`): 20 product categories / 137 sub-categories, 14 service categories / 90 sub-categories.
  Old category values are kept. Listing form has a sub-category select; browse page shows sub-category pills.
- **Digital service provider**: new store type `digital` («مقدم خدمة رقمية») + a provider block in the listing form (deliverables, what the buyer
  must provide, tools, languages, response time, post-delivery support, experience, hours, portfolio links, source files / license / NDA / call),
  shown on the details page and above the brief box in the request modal.
- Rules: `subCategory`, `isDigitalService`, `digitalInfo` on services; `digital` allowed as storeType. SW cache `mall-local-v3.48-taxonomy-digital`.
