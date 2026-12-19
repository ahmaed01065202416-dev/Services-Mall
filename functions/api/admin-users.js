/**
 * functions/api/admin-users.js — Route: POST /api/admin-users            (ADMIN ONLY)
 *
 *   { action: 'search',  q }     → up to 15 users matching the name prefix / exact e-mail / exact uid
 *   { action: 'profile', uid }   → one user's activity summary: stores, listings, sales, purchases, risk flags
 *
 * Privacy rules (enforced here, not in the UI):
 *   • the caller is verified as an admin on EVERY call (ADMIN_UIDS or users/{uid}.role == 'admin');
 *   • only an explicit allow-list of fields is returned — never message contents, KYC documents, phone numbers,
 *     bank / wallet numbers, tokens, or raw documents;
 *   • every profile view is written to `admin_actions` BEFORE the data is returned (fail closed: no log, no data);
 *   • all queries are bounded (limits below) so one request stays far under the Workers subrequest budget.
 */
import { fsGet, fsQuery, fsAggregate, fsCreate } from '../_shared/gcp.js';
import { isAdminToken } from './admin-tool.js';

const H = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff' };
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: H });

const UID_RE = /^[A-Za-z0-9_-]{6,128}$/;
const LIMITS = { services: 200, stores: 20, recent: 10, search: 15 };

const eq = (field, value) => ({ fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: String(value) } } });
const and = (...filters) => ({ compositeFilter: { op: 'AND', filters } });
const from = (c) => ({ from: [{ collectionId: c }] });
const ms = (v) => { const t = v && v.toDate ? v.toDate().getTime() : new Date(v).getTime(); return Number.isFinite(t) ? t : 0; };
const iso = (v) => { const t = ms(v); return t ? new Date(t).toISOString() : ''; };
const str = (v, n = 120) => String(v == null ? '' : v).slice(0, n);
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const bump = (m, k) => { m[k] = (m[k] || 0) + 1; };

function userCard(u) {                                    // the ONLY user fields that ever leave this file
    return { uid: u.id, name: str(u.name || u.displayName, 80), email: str(u.email, 120), role: str(u.role || 'user', 20), avatar: str(u.avatar, 300), createdAt: iso(u.createdAt) };
}

async function search(env, qRaw) {
    const q = str(qRaw, 60).trim();
    if (q.length < 2) return [];
    const jobs = [
        fsQuery(env, { ...from('users'), where: and({ fieldFilter: { field: { fieldPath: 'name' }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: q } } }, { fieldFilter: { field: { fieldPath: 'name' }, op: 'LESS_THAN_OR_EQUAL', value: { stringValue: q + '\uf8ff' } } }), limit: LIMITS.search }).catch(() => []),
    ];
    if (q.includes('@')) jobs.push(fsQuery(env, { ...from('users'), where: eq('email', q.toLowerCase()), limit: 5 }).catch(() => []));
    if (UID_RE.test(q)) jobs.push(fsGet(env, `users/${q}`).then((u) => (u ? [{ id: q, ...u }] : [])).catch(() => []));
    const seen = new Set(), out = [];
    for (const list of await Promise.all(jobs)) for (const u of list) if (u && u.id && !seen.has(u.id)) { seen.add(u.id); out.push(userCard(u)); }
    return out.slice(0, LIMITS.search);
}

async function recentOrders(env, field, uid) {            // newest first; falls back to an in-memory sort if the composite index is not deployed yet
    const base = { ...from('orders'), where: eq(field, uid) };
    let rows = await fsQuery(env, { ...base, orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }], limit: LIMITS.recent }).catch(() => []);
    if (!rows.length) rows = (await fsQuery(env, { ...base, limit: 100 }).catch(() => [])).sort((a, b) => ms(b.createdAt) - ms(a.createdAt)).slice(0, LIMITS.recent);
    return rows;
}
const orderRow = (o, party) => ({ id: o.id, title: str(o.serviceTitle, 100), price: num(o.price), status: str(o.status, 24), at: iso(o.createdAt), kind: str(o.listingType, 20), [party]: str(party === 'seller' ? o.sellerName : o.buyerName, 60) });

const sums = (env, field, uid) => Promise.all([
    fsAggregate(env, { ...from('orders'), where: eq(field, uid) }, [{ alias: 'n', count: {} }, { alias: 'sum', sum: { field: { fieldPath: 'price' } } }]).catch(() => null),
    fsAggregate(env, { ...from('orders'), where: and(eq(field, uid), eq('status', 'completed')) }, [{ alias: 'n', count: {} }, { alias: 'sum', sum: { field: { fieldPath: 'price' } } }]).catch(() => null),
]).then(([all, done]) => ({ orders: num(all && all.n), orderValue: num(all && all.sum), completed: num(done && done.n), completedValue: num(done && done.sum) }));

async function profile(env, uid) {
    const user = await fsGet(env, `users/${uid}`).catch(() => null);
    if (!user) return null;
    const [stores, services, sell, buy, soldRows, boughtRows, dues, trust, wallet, dBuyer, dSeller] = await Promise.all([
        fsQuery(env, { ...from('stores'), where: eq('ownerId', uid), limit: LIMITS.stores }).catch(() => []),
        fsQuery(env, { ...from('services'), where: eq('sellerId', uid), limit: LIMITS.services }).catch(() => []),
        sums(env, 'sellerId', uid), sums(env, 'buyerId', uid),
        recentOrders(env, 'sellerId', uid), recentOrders(env, 'buyerId', uid),
        fsGet(env, `seller_dues/${uid}`).catch(() => null), fsGet(env, `trust/${uid}`).catch(() => null), fsGet(env, `wallets/${uid}`).catch(() => null),
        fsAggregate(env, { ...from('disputes'), where: eq('buyerId', uid) }, [{ alias: 'n', count: {} }]).catch(() => null),
        fsAggregate(env, { ...from('disputes'), where: eq('sellerId', uid) }, [{ alias: 'n', count: {} }]).catch(() => null),
    ]);

    const byType = {}, byCategory = {};
    let active = 0;
    for (const s of services) { bump(byType, str(s.listingType || 'service', 20)); if (s.category) bump(byCategory, str(s.category, 40)); if (s.active !== false) active++; }
    const top = (m, n) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, count]) => ({ name, count }));
    const listings = [...services].sort((a, b) => num(b.views) - num(a.views)).slice(0, 10)
        .map((s) => ({ id: s.id, title: str(s.title, 100), price: num(s.price), type: str(s.listingType || 'service', 20), category: str(s.category, 40), active: s.active !== false, views: num(s.views) }));
    const storeCards = stores.map((st) => ({ id: st.id, name: str(st.name, 80), status: str(st.status || 'active', 20), listings: services.filter((s) => s.storeId === st.id).length, categories: (Array.isArray(st.categories) ? st.categories : []).slice(0, 5).map((c) => str(c, 30)) }));

    const sold = soldRows.map((o) => ({ ...orderRow(o, 'buyer'), dir: 'sold' }));
    const bought = boughtRows.map((o) => ({ ...orderRow(o, 'seller'), dir: 'bought' }));
    return {
        user: { ...userCard({ id: uid, ...user }), blocked: !!(user.banned || user.blocked || user.disabled) },
        stores: { count: storeCards.length, items: storeCards },
        selling: { listings: { count: services.length, active, truncated: services.length >= LIMITS.services, byType: top(byType, 6), byCategory: top(byCategory, 8), top: listings }, ...sell, recent: sold },
        buying: { ...buy, recent: bought },
        timeline: [...sold, ...bought].sort((a, b) => ms(b.at) - ms(a.at)).slice(0, 15),
        risk: { disputesAsBuyer: num(dBuyer && dBuyer.n), disputesAsSeller: num(dSeller && dSeller.n), sellerBlocked: !!(trust && trust.sellerBlocked), duesOwed: num(dues && dues.owed), walletBalance: num(wallet && wallet.balance) },
        limits: LIMITS,
    };
}

export async function onRequest({ request, env }) {
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
    const bearer = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    const adminUid = await isAdminToken(env, bearer);
    if (!adminUid) return json(403, { error: 'forbidden' });
    let b; try { b = await request.json(); } catch (_) { return json(400, { error: 'bad_request' }); }

    if (b && b.action === 'search') return json(200, { users: await search(env, b.q) });
    if (b && b.action === 'profile') {
        const uid = String(b.uid || '');
        if (!UID_RE.test(uid)) return json(400, { error: 'bad_uid' });
        try { await fsCreate(env, 'admin_actions', { action: 'view_user_profile', targetUid: uid, performedBy: adminUid, createdAt: new Date().toISOString() }); }
        catch (e) { console.error('[admin-users] audit log failed — refusing to return data'); return json(500, { error: 'audit_failed' }); }
        const p = await profile(env, uid);
        return p ? json(200, p) : json(404, { error: 'not_found' });
    }
    return json(400, { error: 'unknown_action' });
}
