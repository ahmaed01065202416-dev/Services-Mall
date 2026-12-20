/**
 * functions/_shared/public-listings.js — ONE definition of "what the public may see", shared by every public endpoint
 * (home feed, /products, /services, /c/<cat>, sitemap).
 *
 * WHY: the home feed used its own queries (active+featured, active+listingType, featuredUntil>now) through fsQuery(), which
 * answers `[]` for ANY Firestore error (quota, auth, index). The feed then replied success:true with `items: []`, the edge
 * cache kept that empty answer, and the browser never fell back to Firestore → "لا توجد خدمات" for everybody although the
 * listings page (strict query) showed the products. Everything here uses the strict query (errors THROW, never look empty)
 * and the same (active, createdAt desc) index that /api/services-list already relies on.
 */
import { fsQueryStrict, fsGetMany } from './gcp.js';

// Sections removed from the public site. The Firestore documents are NOT touched: they are only filtered out of every public
// list (mirror of js/taxonomy.js → HIDDEN_MAIN / HIDDEN_SUB — keep the two identical).
export const HIDDEN_MAIN = ['seo', 'video'];
export const HIDDEN_SUB = ['3d', 'ai-assets', 'translation', 'subtitles'];

export function isHiddenListing(d) {
    if (!d) return false;
    const c = String(d.category || '').trim();
    const s = String(d.subCategory || '').trim();
    return HIDDEN_MAIN.includes(c) || (!!s && HIDDEN_SUB.includes(s) && (c === 'digital' || c === 'writing' || c === 'video'));
}
export const isProduct = (d) => String(d.listingType || 'service').trim() === 'product';
export const isDigital = (d) => String(d.category || '').trim() === 'digital';
/** A real, publicly listable item: active, not one of the removed sections. */
export const isPublic = (d) => !!d && d.active === true && !isHiddenListing(d);

const ACTIVE = { fieldFilter: { field: { fieldPath: 'active' }, op: 'EQUAL', value: { booleanValue: true } } };

// A listing document carries up to 5 photos (base64) — tens of MB for one batch of 48-120 documents, which the Worker then has to
// download and parse only to throw away. So listing queries ask Firestore for just the fields they decide with (`select`):
//   LIGHT_FIELDS — what "is it public / which section / in which order" needs (the filters in this file and in services-list.js).
//   SEO_FIELDS   — what the server-rendered home / list pages print (id, title, price, category, store); no photos are used there.
// The full documents (with photos) are then fetched ONLY for the handful of listings that are actually shown (hydrateListings).
// tests/select-guard.test.mjs fails if a renderer starts reading a field that is not listed here.
export const LIGHT_FIELDS = ['active', 'createdAt', 'category', 'subCategory', 'listingType', 'featured'];
export const SEO_FIELDS = [...LIGHT_FIELDS, 'title', 'description', 'price', 'storeId', 'sellerId'];
export const selectOf = (fields) => ({ fields: fields.map((fieldPath) => ({ fieldPath })) });

/** Newest active listings (strict: a Firestore error throws). Removed sections are already filtered out.
 *  `fields` (optional): only these fields are read — pass LIGHT_FIELDS / SEO_FIELDS; omit it for complete documents. */
export async function activeListings(env, limit = 120, fields = null) {
    const docs = await fsQueryStrict(env, {
        from: [{ collectionId: 'services' }],
        where: ACTIVE,
        orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
        ...(fields ? { select: selectOf(fields) } : {}),
        limit,
    });
    return docs.filter(isPublic);
}

/** Light documents (from a `select` query) → the COMPLETE documents, same order, in one request. A listing that was deleted or hidden
 *  in the meantime is dropped. */
export async function hydrateListings(env, lightDocs) {
    const ids = (lightDocs || []).map((d) => d && d.id).filter(Boolean);
    if (!ids.length) return [];
    const full = await fsGetMany(env, ids.map((id) => `services/${id}`));
    return full.filter((d) => d && isPublic(d));
}

/** Newest stores (strict). Paused stores are left out; featured ones (featuredUntil in the future) come first. */
export async function listStores(env, limit = 60, now = Date.now()) {
    const docs = await fsQueryStrict(env, {
        from: [{ collectionId: 'stores' }],
        orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
        limit,
    });
    return rankStores(docs, now);
}

/** Pure (unit-testable). */
export function rankStores(docs, now = Date.now()) {
    const featuredMs = (s) => { const t = Date.parse(typeof s.featuredUntil === 'string' ? s.featuredUntil : ''); return Number.isFinite(t) ? t : 0; };
    const ok = (docs || []).filter((s) => s && s.name && String(s.status || 'active') !== 'paused');
    const feat = ok.filter((s) => featuredMs(s) > now).sort((a, b) => (Number(b.planRank) || 0) - (Number(a.planRank) || 0));
    const rest = ok.filter((s) => !(featuredMs(s) > now));
    return { featured: feat, rest };
}

/** Pure (unit-testable): the homepage sections out of one batch of listings. */
export function pickHomeSections(listings) {
    const l = (listings || []).filter(isPublic);
    const services = l.filter((d) => !isProduct(d));
    const products = l.filter(isProduct);
    const featured = services.filter((d) => d.featured === true);
    const servicePick = [...featured, ...services.filter((d) => d.featured !== true)].slice(0, 6);
    return { services: servicePick, products: products.slice(0, 8) };
}
