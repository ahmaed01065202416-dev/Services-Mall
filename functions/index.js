/**
 * functions/index.js — Route: GET /   (the homepage)
 * The homepage draws its sections with JavaScript, so a crawler (or a visitor without JS) used to get an empty shell.
 * This serves the SAME index.html with the first 12 products, 12 services and 12 stores written into the page as real,
 * crawlable links (+ an ItemList JSON-LD for each), so Google sees real content without running any script.
 *
 *   Firestore error → the plain static index.html is served untouched (the page itself never goes down because of this).
 *   Only public fields are used: title, price, category, store name. No account-owner name, e-mail or personal data.
 */
import { activeListings, listStores, isProduct, isDigital, SEO_FIELDS } from './_shared/public-listings.js';
import { CATEGORIES, isCategory } from './_shared/catalog.js';
import { BRAND, SAFE_ID, esc, clip, siteUrl, readAsset, htmlResponse, buildShell } from './_shared/seo-shell.js';
import { edgeCached } from './_shared/edge-cache.js';

export const HOME_TITLE = 'مول الخدمات | سوق المنتجات والخدمات الرقمية في مصر';
export const HOME_DESC = 'افتح متجرك أو تسوّق من متاجر موثّقة: منتجات رقمية جاهزة، منتجات مادية، وخدمات تصميم وبرمجة وتسويق. ابدأ البيع مجاناً على مول الخدمات.';
const N = 12;

/** Pure (unit-testable): the three homepage lists out of the raw documents. */
export function pickHome(listings, storeLists) {
    const l = (listings || []).filter((d) => d && SAFE_ID.test(String(d.id || '')));
    const stores = [...((storeLists && storeLists.featured) || []), ...((storeLists && storeLists.rest) || [])].filter((s) => SAFE_ID.test(String(s.id || ''))).slice(0, N);
    const byId = new Map(stores.map((s) => [s.id, s]));
    return {
        products: l.filter(isProduct).slice(0, N),
        services: l.filter((d) => !isProduct(d) && !isDigital(d)).slice(0, N),
        stores,
        storeName: (d) => { const s = byId.get(d.storeId || d.sellerId); return s ? clip(s.name || '', 60) : ''; },
    };
}

/** Pure (unit-testable). */
export function buildHomePage(html, { listings, storeLists, site }) {
    const h = pickHome(listings, storeLists);
    const itemUrl = (d) => `${site}/service/${encodeURIComponent(d.id)}`;
    const list = (items) => ({ '@type': 'ItemList', itemListElement: items.map((d, i) => ({ '@type': 'ListItem', position: i + 1, url: itemUrl(d), name: clip(d.title || '', 90) })) });
    const ld = [];
    if (h.products.length) ld.push({ '@context': 'https://schema.org', ...list(h.products), name: 'أحدث المنتجات' });
    if (h.services.length) ld.push({ '@context': 'https://schema.org', ...list(h.services), name: 'خدمات رقمية مميزة' });
    if (h.stores.length) ld.push({ '@context': 'https://schema.org', '@type': 'ItemList', name: 'متاجر على مول الخدمات', itemListElement: h.stores.map((s, i) => ({ '@type': 'ListItem', position: i + 1, url: `${site}/s/${encodeURIComponent(s.id)}`, name: clip(s.name || '', 70) })) });
    const li = (d) => {
        const price = Number(d.price);
        const cat = isCategory(String(d.category || '').trim()) ? CATEGORIES[String(d.category).trim()] : '';
        const sn = h.storeName(d);
        return `<li><a tabindex="-1" href="/service/${encodeURIComponent(d.id)}">${esc(clip(d.title || '', 90))}</a>${Number.isFinite(price) && price > 0 ? ` — ${esc(String(price))} ج.م` : ''}${cat ? ` — ${esc(cat)}` : ''}${sn ? ` — من متجر ${esc(sn)}` : ''}</li>`;
    };
    const seoHtml = `<h2>${esc(BRAND)}: منصة عربية لعرض وبيع المنتجات والخدمات الرقمية ومتاجر البائعين في مصر</h2><p>${esc(HOME_DESC)}</p>`
        + (h.products.length ? `<h2>أحدث المنتجات</h2><ul>${h.products.map(li).join('')}</ul><p><a tabindex="-1" href="/products">كل المنتجات</a></p>` : '')
        + (h.stores.length ? `<h2>متاجر على ${esc(BRAND)}</h2><ul>${h.stores.map((s) => `<li><a tabindex="-1" href="/s/${encodeURIComponent(s.id)}">${esc(clip(s.name || '', 70))}</a></li>`).join('')}</ul>` : '')
        + (h.services.length ? `<h2>خدمات رقمية مميزة</h2><ul>${h.services.map(li).join('')}</ul><p><a tabindex="-1" href="/services">كل الخدمات</a></p>` : '')
        + `<p>${Object.keys(CATEGORIES).map((k) => `<a tabindex="-1" href="/c/${k}">${esc(CATEGORIES[k])}</a>`).join(' · ')}</p>`;
    return buildShell(html, {
        title: HOME_TITLE, desc: HOME_DESC, url: `${site}/`,
        image: `${site}/icons/og-cover.png`,   // the site link always previews the brand card, never a product photo
        ld, seoHtml, twitterCard: 'summary_large_image',
    });
}

async function render(context) {
    const { request, env } = context;
    let listings, storeLists;
    try {
        [listings, storeLists] = await Promise.all([activeListings(env, 120, SEO_FIELDS), listStores(env, 60)]);
    } catch (e) {
        console.error('[home-page]', e && e.message);
        return null;   // → plain static page
    }
    const tpl = await readAsset(env, new URL(request.url).origin, '/');
    if (!tpl || !tpl.ok) return null;
    const res = htmlResponse(buildHomePage(await tpl.text(), { listings, storeLists, site: siteUrl(env) }));
    res.headers.set('Cache-Control', 'public, max-age=0, must-revalidate, s-maxage=300');   // fresh 5 min …
    return res;
}

export const onRequestGet = async (context) => {
    // … then an expired copy is still served INSTANTLY for 6 h while one background refresh renews it (PageSpeed measured ~2.5 s to the
    // first byte on a cold render: token + two Firestore queries). The crawlable lists are only an SEO shell — the app draws the live ones.
    const res = await edgeCached(context, { params: [], cap: 600, limit: 40, swr: 21600 }, async () => (await render(context)) || new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } }));
    if (res.status === 503) return context.next();   // Firestore unavailable → the static homepage, exactly as before
    return res;
};
export const onRequestHead = onRequestGet;
