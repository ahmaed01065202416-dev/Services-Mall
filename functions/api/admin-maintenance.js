// functions/api/admin-maintenance.js — Route: /api/admin-maintenance      (ADMIN ONLY — server-verified, same check as admin-tool.js)
//
//   POST { action: 'report' }
//        → what the public site now hides / what needs the owner's decision:
//          hiddenListings      listings under the removed sections (seo / video / 3D / AI tools / translation) — NOT deleted, just not shown
//          defaultNamedStores  stores still called «متجري» (or another placeholder) — names are NOT changed, activation is blocked
//          ownerNamedStores    stores whose name equals the owner's personal display name
//
//   POST { action: 'migrateOrders', dryRun, cursor, limit }  → same for old orders (orders.sellerName → store name; backup in orders_private/{id})
//   POST { action: 'migrateIdentity', dryRun: true|false (default TRUE), cursor?: '<last service id>', limit?: ≤ 200 }
//        → makes every listing's public seller fields (sellerName / sellerAvatar) the STORE's name/logo instead of the account
//          owner's. NOTHING IS LOST: the previous values are first copied to services_private/{id} (no client rule → unreadable by
//          visitors). Returns the next cursor; call again until `done: true`. dryRun only reports what it WOULD change.
import { fsQueryStrict, fsSet, fsGet } from '../_shared/gcp.js';
import { isAdminToken } from './admin-tool.js';
import { isHiddenListing } from '../_shared/public-listings.js';
import { isDefaultStoreName, loadStoreIdentities, storeIdOf } from '../_shared/store-identity.js';

const H = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: H });

async function allDocs(env, collectionId, pageSize = 300, cap = 3000) {
    const out = []; let after = null;
    while (out.length < cap) {
        const q = { from: [{ collectionId }], orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit: pageSize };
        if (after) q.startAt = { values: [{ referenceValue: after }], before: false };
        const docs = await fsQueryStrict(env, q);
        out.push(...docs);
        if (docs.length < pageSize) break;
        after = `projects/${env.FIREBASE_PROJECT_ID || 'services-mall'}/databases/(default)/documents/${collectionId}/${docs[docs.length - 1].id}`;
    }
    return out;
}

export async function report(env) {
    const [services, stores] = await Promise.all([allDocs(env, 'services'), allDocs(env, 'stores')]);
    const hiddenListings = services.filter(isHiddenListing).map((d) => ({ id: d.id, title: d.title || '', category: d.category || '', subCategory: d.subCategory || '', active: d.active === true, storeId: storeIdOf(d) }));
    const defaultNamedStores = stores.filter((s) => isDefaultStoreName(s.name)).map((s) => ({ id: s.id, name: s.name || '', ownerId: s.ownerId || '', status: s.status || 'active' }));
    const owners = new Map();
    // One read per DISTINCT owner, 10 at a time in parallel (was: one after the other — the classic N+1 that made this report slow).
    const ownerIds = [...new Set(stores.map((s) => s.ownerId).filter(Boolean))];
    for (let i = 0; i < ownerIds.length; i += 10) {
        const chunk = ownerIds.slice(i, i + 10);
        const docs = await Promise.all(chunk.map((id) => fsGet(env, `users/${id}`).catch(() => null)));
        chunk.forEach((id, k) => owners.set(id, docs[k]));
    }
    const norm = (x) => String(x || '').trim().toLowerCase();
    const ownerNamedStores = stores.filter((s) => { const u = owners.get(s.ownerId); return u && norm(s.name) && [u.displayName, u.name].some((n) => norm(n) === norm(s.name)); })
        .map((s) => ({ id: s.id, name: s.name, ownerId: s.ownerId }));
    return { scanned: { services: services.length, stores: stores.length }, hiddenListings, defaultNamedStores, ownerNamedStores };
}

/** Pure: which service docs need their seller fields rewritten, given the store identities. */
export function planIdentity(services, map, { avatar = true } = {}) {
    const plan = [];
    for (const d of services) {
        const x = map.get(storeIdOf(d)); if (!x || isDefaultStoreName(x.storeName)) continue;   // unresolved / unnamed store: leave untouched (reported instead)
        const changed = (d.sellerName || '') !== x.storeName || (avatar && (d.sellerAvatar || '') !== x.storeLogo);
        if (changed) plan.push(avatar
            ? { id: d.id, from: { sellerName: d.sellerName || '', sellerAvatar: d.sellerAvatar || '' }, to: { sellerName: x.storeName, sellerAvatar: x.storeLogo } }
            : { id: d.id, from: { sellerName: d.sellerName || '' }, to: { sellerName: x.storeName } });
    }
    return plan;
}

export async function migrateIdentity(env, { dryRun = true, cursor = '', limit = 100, collection = 'services' } = {}) {
    const isOrders = collection === 'orders';
    if (collection !== 'services' && !isOrders) throw new Error('bad collection');
    limit = Math.max(1, Math.min(200, Number(limit) || 100));
    const q = { from: [{ collectionId: collection }], orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], limit };
    if (cursor) q.startAt = { values: [{ referenceValue: `projects/${env.FIREBASE_PROJECT_ID || 'services-mall'}/databases/(default)/documents/${collection}/${cursor}` }], before: false };
    const docs = await fsQueryStrict(env, q);
    const page = cursor ? docs.filter((d) => d.id !== cursor) : docs;
    const map = await loadStoreIdentities(env, page.map(storeIdOf));
    const plan = planIdentity(page, map, { avatar: !isOrders });
    if (!dryRun) {
        for (const p of plan) {
            const bk = `${collection}_private/${p.id}`;
            if (!(await fsGet(env, bk).catch(() => null)))   // keep the FIRST original, never overwrite a backup
                await fsSet(env, bk, { ...p.from, backedUpAt: new Date().toISOString() });
            await fsSet(env, `${collection}/${p.id}`, p.to, true);   // merge: only these two fields
        }
    }
    const last = page[page.length - 1];
    return { dryRun, scanned: page.length, changes: plan.length, sample: plan.slice(0, 5).map((p) => ({ id: p.id, from: p.from.sellerName, to: p.to.sellerName })), cursor: last ? last.id : cursor, done: docs.length < limit };
}

export async function onRequest(context) {
    const { request, env } = context;
    if (request.method !== 'POST') return json(405, { error: 'POST only' });
    const bearer = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    if (!(await isAdminToken(env, bearer))) return json(403, { error: 'Forbidden: Admin access only' });
    const body = await request.json().catch(() => ({}));
    try {
        if (body.action === 'report') return json(200, { success: true, ...(await report(env)) });
        if (body.action === 'migrateIdentity') return json(200, { success: true, ...(await migrateIdentity(env, { dryRun: body.dryRun !== false, cursor: String(body.cursor || ''), limit: body.limit })) });
        // old ORDERS keep the owner's name that was copied into them: same migration (dry-run first, backup in orders_private/{id}, nothing deleted)
        if (body.action === 'migrateOrders') return json(200, { success: true, ...(await migrateIdentity(env, { dryRun: body.dryRun !== false, cursor: String(body.cursor || ''), limit: body.limit, collection: 'orders' })) });
        return json(400, { error: 'unknown action' });
    } catch (e) { console.error('[admin-maintenance]', e && e.message); return json(500, { error: 'failed' }); }
}
