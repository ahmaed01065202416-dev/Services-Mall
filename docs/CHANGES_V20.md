# V20 — store-delete fix + cleanup (Dec 11 2026)

## Store deleted from the dashboard but still listed
Cause: the home "stores" list comes from /api/home-feed, which is edge-cached (5 min fresh + 15 min stale-while-revalidate) and the
old delete only cleared this browser's sessionStorage. The delete also moved only listings of the store's own type, and could leave
listings pointing at a store that no longer existed.
- js/stores.js deleteStore(): moves ALL listings, refuses to delete the only store while it has listings, warns if the store is featured,
  verifies on the server that the doc is gone, hides it in this browser for 30 min, clears the in-page feed, asks the server to purge.
- functions/api/stores.js: new action `purge` (only works when the store doc is really gone) + functions/_shared/edge-cache.js `purgeEdge()`.
- js/constants.js: `window.resetHomeFeedCache()`.
- Other visitors can still see it until their edge copy expires (<= ~5 min): the Cache API is per Cloudflare location.
- tests/store-delete.test.mjs (new).
## Other fixes
- index.html: escrow journey block now carries `if-escrow` (hidden when Escrow is off); footer states direct payment / platform not a party;
  removed chips, links, keywords and JSON-LD entries of the removed categories (video, SEO, 3D, AI bots).
- js/stores.js + js/auth.js: repaired garbled Arabic text (mojibake).
- Removed 5 duplicate garbled blog folders and blog/paymob-instapay-guide (301 already in _redirects).
- Asset versions bumped (index.html ?v=, sw.js cache name).
- tests/escrow-switch.test.mjs: ignore the `escrow-badge-hidden` marker class on <html> (not user-visible wording).
## Still open (needs a decision) — tests still red: admin-isolation, public-listings "pre-rendered homepage"
- Admin AI-article panel markup is inside the public index.html.
- index.html ships several full home designs (navy / mint / v4 / B), only one visible: 2 x <h1>, ~127 KB HTML.

## desloppify (added)
- Installed desloppify 1.0, per-project Claude skill in .claude/skills/desloppify/SKILL.md, eslint.config.mjs, .gitignore entry. See DESLOPPIFY.md.
- BUG FIXED: functions/api/subscription.js activated paid subscriptions for free when FAWATERAK_API_KEY was missing (no ALLOW_SIMULATED_PAYMENTS guard, unlike every other payment path). Test added; it fails on the old code.
- fawaterak-webhook.js no longer logs the whole payload. ai-generate.js: -165 lines of dead code. Unused imports removed.
