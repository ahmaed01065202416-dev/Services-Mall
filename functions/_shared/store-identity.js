/**
 * functions/_shared/store-identity.js — who a listing "belongs to" in PUBLIC output.
 *
 * Visitors must see the STORE (name + logo + link), never the account owner's personal name/photo/e-mail.
 * Authoritative source: stores/{storeId}. A listing's storeId is its `storeId` field, falling back to its sellerId
 * (the first store's id equals the owner's uid). Public payload = storeId, storeName, storeLogo, storeSlug only.
 * `sellerName` / `sellerAvatar` are still emitted (older client code reads them) but carry the STORE's values — and are EMPTY when the
 * store cannot be resolved: an owner name is never used as a fallback.
 */
import { fsQueryStrict } from './gcp.js';

const DEFAULT_NAMES = new Set(['متجري', 'متجرى', 'متجر', 'متجر جديد', 'my store', 'mystore', 'my shop', 'store', 'new store', 'shop']);
/** Pure: a placeholder store name the owner never chose. */
export function isDefaultStoreName(name) {
    const n = String(name == null ? '' : name).replace(/[\u064B-\u065F\u0640]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
    return !n || DEFAULT_NAMES.has(n);
}

export const storeIdOf = (d) => String((d && (d.storeId || d.sellerId)) || '');
const SAFE = /^[A-Za-z0-9_-]{1,128}$/;

/** Pure: the public identity of one store document. */
export function identityOf(store) {
    if (!store || !store.id) return null;
    const logo = String(store.logo || '');
    return { storeId: String(store.id), storeName: String(store.name || '').slice(0, 60), storeLogo: /^https:\/\//i.test(logo) || /^data:image\//i.test(logo) ? logo : '', storeSlug: String(store.id) };
}

/** Loads the identities of the given store ids (≤ 30 per Firestore `in`, chunked). A failed read throws (never "looks empty"). */
export async function loadStoreIdentities(env, ids) {
    const uniq = [...new Set((ids || []).map(String).filter((x) => SAFE.test(x)))];
    const project = env.FIREBASE_PROJECT_ID || 'services-mall';
    const map = new Map();
    for (let i = 0; i < uniq.length; i += 30) {
        const chunk = uniq.slice(i, i + 30);
        const docs = await fsQueryStrict(env, {
            from: [{ collectionId: 'stores' }],
            where: { fieldFilter: { field: { fieldPath: '__name__' }, op: 'IN', value: { arrayValue: { values: chunk.map((id) => ({ referenceValue: `projects/${project}/databases/(default)/documents/stores/${id}` })) } } } },
            limit: 30,
        });
        for (const s of docs) { const x = identityOf(s); if (x) map.set(x.storeId, x); }
    }
    return map;
}

/** Pure: returns a COPY of the item whose seller fields are the store's (or empty) — never the owner's. */
export function withStore(item, map) {
    const id = storeIdOf(item);
    const x = (map && map.get(id)) || null;
    const out = { ...item };
    out.storeId = id;
    out.storeName = x ? x.storeName : '';
    out.storeLogo = x ? x.storeLogo : '';
    out.storeSlug = x ? x.storeSlug : id;
    out.sellerName = out.storeName;
    out.sellerAvatar = out.storeLogo;
    return out;
}

/** Convenience for handlers: resolve + apply to a list. If the lookup fails the list is returned with EMPTY seller fields. */
export async function applyStoreIdentity(env, items) {
    let map = new Map();
    try { map = await loadStoreIdentities(env, (items || []).map(storeIdOf)); } catch (e) { console.error('[store-identity]', e && e.message); }
    return (items || []).map((it) => withStore(it, map));
}
