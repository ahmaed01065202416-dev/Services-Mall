/**
 * functions/_shared/listing-page.js — shared by /products and /services.
 * The browse page of the app draws its cards with JavaScript, so a visitor or crawler that does not run scripts used to see
 * an empty page. These two routes serve the same app shell with the first page of REAL listings as crawlable links
 * (title, price, category) + ItemList JSON-LD, and open the matching tab inside the app.
 *   Firestore error → 503 · nothing to list → served noindex (thin content)
 */
import { fsQueryStrict } from './gcp.js';
import { isHiddenListing, SEO_FIELDS, selectOf } from './public-listings.js';
import { edgeCached } from './edge-cache.js';
import { CATEGORIES, isCategory } from './catalog.js';
import { BRAND, SAFE_ID, esc, clip, siteUrl, readAsset, unavailable, htmlResponse, buildShell } from './seo-shell.js';

export const LIST_SIZE = 40;
const COPY = {
    product: { path: '/products', h1: 'المنتجات', title: 'المنتجات — منتجات من متاجر البائعين', other: { path: '/services', label: 'الخدمات' } },
    service: { path: '/services', h1: 'الخدمات', title: 'الخدمات — خدمات من مقدّمي الخدمة', other: { path: '/products', label: 'المنتجات' } },
};

/** Pure (unit-testable): the listings that belong on this page, newest first (digital products have their own page). */
export function pickItems(docs, type) {
    return (docs || []).filter((d) => d && SAFE_ID.test(String(d.id || ''))
        && String(d.category || '').trim() !== 'digital' && !isHiddenListing(d)
        && String(d.listingType || 'service').trim() === type).slice(0, LIST_SIZE);
}

/** Pure (unit-testable). */
export function buildListingPage(html, { type, items, site, q = '' }) {
    const c = COPY[type];
    const url = `${site}${c.path}`;
    const list = items || [];
    const desc = clip(list.length
        ? `تصفّح أحدث ${c.h1} على ${BRAND}: ${list.slice(0, 3).map((x) => x.title).filter(Boolean).join('، ')} وغيرها، من تجار ومقدّمي خدمة في مصر.`
        : `تصفّح ${c.h1} على ${BRAND}، منصة عربية للخدمات والمنتجات في مصر.`, 155);
    const cats = Object.keys(CATEGORIES);
    const ld = { '@context': 'https://schema.org', '@type': 'CollectionPage', name: `${c.h1} | ${BRAND}`, description: desc, url,
        mainEntity: { '@type': 'ItemList', itemListElement: list.map((x, i) => ({ '@type': 'ListItem', position: i + 1, url: `${site}/service/${encodeURIComponent(x.id)}`, name: clip(x.title || '', 90) })) } };
    const bc = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: BRAND, item: site + '/' }, { '@type': 'ListItem', position: 2, name: c.h1, item: url }] };
    const li = (x) => {
        const price = Number(x.price);
        const cat = isCategory(String(x.category || '').trim()) ? CATEGORIES[String(x.category).trim()] : '';
        return `<li><a tabindex="-1" href="/service/${encodeURIComponent(x.id)}">${esc(clip(x.title || '', 90))}</a>${Number.isFinite(price) && price > 0 ? ` — ${esc(String(price))} ج.م` : ''}${cat ? ` — ${esc(cat)}` : ''}</li>`;
    };
    const seoHtml = `<h1>${esc(c.h1)}</h1><p>${esc(desc)}</p>${list.length ? `<ul>${list.map(li).join('')}</ul>` : ''}`
        + `<p>${cats.map((k) => `<a tabindex="-1" href="/c/${k}">${esc(CATEGORIES[k])}</a>`).join(' · ')}</p>`
        + `<p><a tabindex="-1" href="${c.other.path}">${esc(c.other.label)}</a> · <a tabindex="-1" href="/">${BRAND}</a></p>`;
    return buildShell(html, {
        title: `${c.title} | ${BRAND}`, desc, url,
        image: `${site}/icons/og-cover.png`,   // lists and categories share the brand card, not the first product's photo
        ld: [ld, bc], seoHtml, noindex: list.length === 0 || !!q,   // a search result page is never indexed (canonical stays the plain list)
        boot: q ? { k: 'list', v: type, q } : { k: 'list', v: type },
    });
}

async function render(context, type) {
    const { request, env } = context;
    let docs;
    try {
        // Uses the existing (active, createdAt desc) index — no new composite index needed. 120 newest, filtered here.
        docs = await fsQueryStrict(env, {
            from: [{ collectionId: 'services' }],
            where: { fieldFilter: { field: { fieldPath: 'active' }, op: 'EQUAL', value: { booleanValue: true } } },
            orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
            select: selectOf(SEO_FIELDS),   // the page prints title / price / category only — no photos (see tests/select-guard.test.mjs)
            limit: 120,
        });
    } catch (e) {
        console.error('[listing-page]', type, e && e.message);
        return unavailable();
    }
    const tpl = await readAsset(env, new URL(request.url).origin, '/');
    if (!tpl || !tpl.ok) return unavailable();
    const q = cleanQuery(new URL(request.url).searchParams.get('q'));
    let items = pickItems(docs, type);
    if (q) { const n = q.toLowerCase(); items = items.filter((x) => `${x.title || ''} ${x.description || ''}`.toLowerCase().includes(n)); }
    return htmlResponse(buildListingPage(await tpl.text(), { type, items, site: siteUrl(env), q }));
}

/** Pure (unit-testable): a safe search term (?q=) — max 60 chars, no control characters. */
export const cleanQuery = (v) => String(v || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

export const listingHandler = (type) => (context) => edgeCached(context, { params: ['q'], cap: 120, limit: 40, swr: 180 }, () => render(context, type));
