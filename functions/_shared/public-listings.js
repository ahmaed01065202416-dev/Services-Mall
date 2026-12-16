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
import { fsQueryStrict } from './gcp.js';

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

/** Newest active listings (strict: a Firestore error throws). Removed sections are already filtered out. */
export async function activeListings(env, limit = 120) {
    const docs = await fsQueryStrict(env, {
        from: [{ collectionId: 'services' }],
        where: ACTIVE,
        orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
        limit,
    });
    return docs.filter(isPublic);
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
