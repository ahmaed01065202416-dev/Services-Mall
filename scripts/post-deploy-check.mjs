#!/usr/bin/env node
// Post-deploy acceptance check — runs as an ANONYMOUS visitor against the live site.
//   node scripts/post-deploy-check.mjs https://mall-services.pages.dev [--owner-name "Ahmed Hamed"]
// Prints PASS/FAIL per acceptance criterion. Exit code 1 if anything failed.
const base = (process.argv[2] || 'https://mall-services.pages.dev').replace(/\/$/, '');
const oi = process.argv.indexOf('--owner-name'); const owner = oi > 0 ? process.argv[oi + 1] : '';
let failed = 0;
const rep = (ok, name, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); };
const get = (p, o = {}) => fetch(base + p, { redirect: 'manual', headers: { 'user-agent': 'post-deploy-check' }, ...o });

const home = await (await get('/')).text();
rep(/\/service\/[A-Za-z0-9_-]+/.test(home), '1. homepage HTML (view-source) contains real product/service links');
rep(/\/s\/[A-Za-z0-9_-]+/.test(home), '1. homepage HTML contains real store links');
const banned = ['escrow', 'توليد مقال', 'أدوات SEO', 'ملفات 3D', 'بوتات AI', 'فيديو وأنيميشن', 'SEO واستشارات', 'بنك المواضيع'];
const hit = banned.filter((w) => home.toLowerCase().includes(w.toLowerCase()));
rep(hit.length === 0, '2. view-source has none of the removed/admin/escrow wording (escrow switch must be OFF)', hit.join(', '));
rep(/<title>[^<]*منصة عربية لبيع وشراء المنتجات والخدمات الرقمية في مصر/.test(home), 'title is the new marketing title');
rep((home.match(/<h1\b/g) || []).length === 1, 'exactly one <h1>');
if (owner) rep(!home.includes(owner), '7. owner name is not in the homepage HTML', owner);

const feed = await (await get('/api/home-feed?section=bundle')).json().catch(() => null);
const sec = feed && feed.sections || {};
rep(['services', 'products', 'stores'].every((k) => sec[k] && sec[k].items && sec[k].items.length > 0), '1. /api/home-feed: services, products and stores are non-empty', JSON.stringify(Object.fromEntries(Object.entries(sec).map(([k, v]) => [k, (v.items || []).length]))));
const feedText = JSON.stringify(feed || {});
rep(!/"(sellerEmail|ownerName|email|phone)"/.test(feedText), '7. feed payload has no owner personal fields');
if (owner) rep(!feedText.includes(owner), '7. owner name is not in the feed', owner);
const list = await (await get('/api/services-list?listingType=product')).text();
if (owner) rep(!list.includes(owner), '7. owner name is not in /api/services-list', owner);

for (const [from, to] of [['/c/seo', '/c/marketing'], ['/c/video', '/c/design']]) {
    const r = await get(from);
    rep(r.status === 301 && (r.headers.get('location') || '').endsWith(to), `6. ${from} → 301 ${to}`, `${r.status} ${r.headers.get('location') || ''}`);
}
const sm = await (await get('/api/sitemap-dynamic')).text().catch(() => '');
rep(!/\/c\/(seo|video)\b/.test(sm) && sm.includes('<loc>'), '6. sitemap has no removed categories');
rep(!/escrow-payment-protection/.test(sm), 'sitemap omits the escrow article while escrow is OFF');
const robots = await (await get('/robots.txt')).text();
rep(/Disallow: \/admin/.test(robots) && /Sitemap:/.test(robots), 'robots.txt blocks admin and lists the sitemap');

// admin tools never reach an anonymous visitor
for (const p of ['/admin-tools/admin-ai.js', '/admin-tools/blog-admin.html', '/admin-tools/admin-users.js', '/js/seo-admin.js', '/api/admin-tool?name=admin-dashboard.js', '/api/admin-tool?name=admin-ai.js&ticket=x'])
    { const r = await get(p); rep(r.status === 403 || r.status === 404, `4. anonymous cannot fetch ${p}`, String(r.status)); }
for (const a of ['report', 'migrateIdentity']) {
    const r = await get('/api/admin-maintenance', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: a }) });
    rep(r.status === 403, `4. anonymous cannot call admin-maintenance (${a})`, String(r.status));
}
{ const r = await get('/api/admin-users', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'search', q: 'test' }) });
  rep(r.status === 403, '4. anonymous cannot call admin-users', String(r.status)); }
{ const r = await get('/api/agency-hook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'article', ts: Date.now(), payload: {} }) });
  rep(r.status === 401 || r.status === 503, '4. unsigned request to the marketing-agent webhook is refused (401, or 503 if no secret is set)', String(r.status)); }
const eb = await get('/blog/escrow-payment-protection/');
rep(eb.status === 301, 'escrow article redirects to the blog while escrow is OFF', String(eb.status));
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
console.log('Still manual: Lighthouse SEO ≥ 95 on the homepage; toggle escrow in the admin panel and re-run (escrow wording must come back within ~30 s).');
process.exit(failed ? 1 : 0);
