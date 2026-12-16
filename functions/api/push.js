/**
 * ============================================================================
 * functions/api/push.js — Route: POST /api/push        (Web Push for the installed app / any browser)
 * ============================================================================
 *   config       (public)  → { publicKey }            the VAPID public key the browser needs to subscribe
 *   subscribe    (login)   → store this device's subscription
 *   unsubscribe  (login)   → forget it
 *   test         (login)   → send a test push to MY devices
 *   chatPing     (login)   → "you have a new chat message" for the OTHER side of one of my orders: creates a `notifications` doc
 *                                  (so it shows in the bell AND is pushed by the next sweep). At most one per conversation per 5 minutes;
 *                                  the message text itself is never sent.
 *   sweep        (cron / admin) → push every notification created in the last 20 minutes that was not pushed yet,
 *                                  then mark it `pushed`. Called every minute by cron-worker (see its wrangler.toml).
 *
 * Why a sweep: notifications are Firestore documents written by many places (browsers AND server code). A single
 * periodic job delivers all of them without changing each writer.
 *
 * Env: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY (secret), VAPID_SUBJECT (optional), ADMIN_SECRET (for the cron call),
 *      FIREBASE_PROJECT_ID, FIREBASE_SERVICE_ACCOUNT, ADMIN_UIDS (as the other APIs).
 * ============================================================================
 */
import { verifyIdToken, fsGet, fsSet, fsDelete, fsQuery, fsCreate } from '../_shared/gcp.js';
import { sendWebPush } from '../_shared/webpush.js';

const json = (status, headers, obj) => new Response(JSON.stringify(obj), { status, headers });
const err = (status, message) => { const e = new Error(message); e.status = status; return e; };
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// The server POSTs to the endpoint a browser hands us — so only the real push services are allowed (no SSRF).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
export function validEndpoint(u) {
    try { const x = new URL(u); return x.protocol === 'https:' && String(u).length <= 700 && PUSH_HOSTS.some(r => r.test(x.hostname)); } catch (_) { return false; }
}
async function subId(endpoint) {
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint)));
    return Array.from(d).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
}
const tsEqual = (a, b) => { a = String(a || ''); b = String(b || ''); if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
async function isAdminUid(env, uid) {
    if ((env.ADMIN_UIDS || '').split(',').map(s => s.trim()).filter(Boolean).includes(uid)) return true;
    const u = await fsGet(env, `users/${uid}`).catch(() => null);
    return !!(u && u.role === 'admin');
}
const eq = (field, value) => ({ fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value } });

async function subscribe(env, auth, body) {
    const s = body.subscription || {};
    if (!validEndpoint(s.endpoint) || !s.keys || !s.keys.p256dh || !s.keys.auth) throw err(400, 'اشتراك غير صالح');
    const id = await subId(s.endpoint);
    await fsSet(env, `push_subs/${id}`, { uid: auth.uid, endpoint: s.endpoint, p256dh: String(s.keys.p256dh).slice(0, 200), auth: String(s.keys.auth).slice(0, 60),
        isAdmin: await isAdminUid(env, auth.uid), ua: clean(body.ua, 120), createdAt: new Date() }, true);
    return { ok: true };
}
async function unsubscribe(env, auth, body) {
    if (!validEndpoint(body.endpoint)) return { ok: true };
    const id = await subId(body.endpoint), cur = await fsGet(env, `push_subs/${id}`).catch(() => null);
    if (cur && cur.uid === auth.uid) await fsDelete(env, `push_subs/${id}`).catch(() => {});
    return { ok: true };
}

const asSub = s => ({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } });
const CHAT_PING_GAP = 5 * 60 * 1000;
async function chatPing(env, auth, body) {
    const orderId = String(body.orderId || '');
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(orderId)) throw err(400, 'orderId غير صالح');
    const order = await fsGet(env, `orders/${orderId}`);
    if (!order) throw err(404, 'الطلب غير موجود');
    const fromBuyer = auth.uid === order.buyerId, fromSeller = auth.uid === (order.sellerId || order.heldSellerId);
    if (!fromBuyer && !fromSeller) throw err(403, 'مش طرف في الطلب ده');
    const to = fromBuyer ? (order.sellerId || order.heldSellerId) : order.buyerId;
    if (!to || to === auth.uid || order.heldForDues) return { ok: true, skipped: true };      // nothing to tell (own order / held until dues are paid)
    const key = `chat_ping/${orderId}_${to}`;
    const prev = await fsGet(env, key).catch(() => null);
    const last = prev ? (Date.parse(prev.lastAt) || 0) : 0;
    if (last && Date.now() - last < CHAT_PING_GAP) return { ok: true, skipped: true };
    await fsSet(env, key, { orderId, to, lastAt: new Date() }, true);
    const who = clean(fromBuyer ? (order.buyerName || 'العميل') : (order.sellerName || 'التاجر'), 40);
    const note = { userId: to, type: 'chat', title: '💬 رسالة جديدة', message: `${who} بعتلك رسالة في طلب «${clean(order.serviceTitle, 50)}»`, orderId, read: false, createdAt: new Date() };
    const created = await fsCreate(env, 'notifications', note);
    const nid = created && (created.id || created.name && String(created.name).split('/').pop());
    await pushNow(env, to, { ...note, id: nid || '' });
    return { ok: true };
}

function urlFor(n) { return n.orderId ? '/#orders' : (n.type === 'dues' ? '/#dues' : '/'); }

// Deliver to a list of stored subscriptions; dead ones (404/410) are removed.
async function deliver(env, subs, payload) {
    let sent = 0;
    for (const s of subs) {
        try {
            const r = await sendWebPush(env, asSub(s), payload);
            if (r.ok) sent++; else if (r.gone) await fsDelete(env, `push_subs/${s.id}`).catch(() => {});
        } catch (e) { console.warn('[push] send failed', e.message); }
    }
    return sent;
}
async function subsOf(env, key) {
    const where = key === 'ADMIN' ? eq('isAdmin', { booleanValue: true }) : eq('uid', { stringValue: key });
    return (await fsQuery(env, { from: [{ collectionId: 'push_subs' }], where, limit: key === 'ADMIN' ? 50 : 10 }).catch(() => [])) || [];
}

async function sweep(env) {
    const cutoff = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    const rows = (await fsQuery(env, { from: [{ collectionId: 'notifications' }], where: { fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'GREATER_THAN_OR_EQUAL', value: { timestampValue: cutoff } } }, limit: 300 }).catch(() => [])) || [];
    const pending = rows.filter(n => !n.pushed && n.userId).slice(0, 120);
    const cache = {}; let sent = 0;
    for (const n of pending) {
        const key = n.userId === 'ADMIN' ? 'ADMIN' : String(n.userId);
        cache[key] = cache[key] || await subsOf(env, key);
        if (cache[key].length) sent += await deliver(env, cache[key], { title: clean(n.title, 80) || 'مول الخدمات', body: clean(n.message, 160), url: urlFor(n), tag: n.id });
        await fsSet(env, `notifications/${n.id}`, { pushed: true, pushedAt: new Date() }, true).catch(() => {});
    }
    return { ok: true, checked: pending.length, sent };
}

// Instant delivery for one notification (server code that just created it calls this; the cron sweep stays as the safety net).
export async function pushNow(env, userId, n) {
    try {
        if (!userId || !env.VAPID_PRIVATE_KEY) return 0;
        const subs = await subsOf(env, userId === 'ADMIN' ? 'ADMIN' : String(userId));
        if (!subs.length) return 0;
        const sent = await deliver(env, subs, { title: clean(n.title, 80) || 'مول الخدمات', body: clean(n.message, 160), url: urlFor(n), tag: n.tag || n.orderId || 'mall' });
        if (n.id) await fsSet(env, `notifications/${n.id}`, { pushed: true, pushedAt: new Date() }, true).catch(() => {});
        return sent;
    } catch (e) { console.warn('[push] pushNow failed', e.message); return 0; }
}

// A logged-in browser just wrote a notification (accept / deliver / …) → push the fresh ones right away instead of waiting for the cron.
let lastKick = 0;
async function kick(env) {
    if (Date.now() - lastKick < 3000) return { ok: true, skipped: true };
    lastKick = Date.now();
    return sweep(env);
}

function getCORS(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const ok = !allowed.length || allowed.includes(origin);
    return { 'Access-Control-Allow-Origin': ok && origin ? origin : (allowed[0] || '*'), 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token', 'Vary': 'Origin', 'Content-Type': 'application/json' };
}

export async function onRequest(context) {
    const { request, env } = context;
    const CORS = getCORS(request, env);
    if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
    if (request.method !== 'POST') return json(405, CORS, { error: 'Method not allowed' });
    let body; try { body = await request.json(); } catch (_) { return json(400, CORS, { error: 'Invalid JSON' }); }
    try {
        if (body.action === 'config') return json(200, CORS, { ok: true, publicKey: env.VAPID_PUBLIC_KEY || '' });
        const idToken = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
        if (body.action === 'sweep') {
            const secretOk = env.ADMIN_SECRET && tsEqual(request.headers.get('X-Admin-Token'), env.ADMIN_SECRET);
            let adminOk = false;
            if (!secretOk && idToken) { const a = await verifyIdToken(idToken, env); adminOk = !!(a && await isAdminUid(env, a.uid)); }
            if (!secretOk && !adminOk) return json(403, CORS, { error: 'Forbidden' });
            if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return json(200, CORS, { ok: false, error: 'VAPID keys not configured' });
            return json(200, CORS, await sweep(env));
        }
        const auth = await verifyIdToken(idToken, env);
        if (!auth) return json(401, CORS, { error: 'سجّل دخولك الأول' });
        switch (body.action) {
            case 'subscribe': return json(200, CORS, await subscribe(env, auth, body));
            case 'unsubscribe': return json(200, CORS, await unsubscribe(env, auth, body));
            case 'chatPing': return json(200, CORS, await chatPing(env, auth, body));
            case 'kick': return json(200, CORS, await kick(env));
            case 'test': {
                if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) throw err(503, 'الإشعارات لسه مش مفعّلة من الإدارة');
                const sent = await deliver(env, await subsOf(env, auth.uid), { title: 'مول الخدمات', body: '✅ الإشعارات شغالة على جهازك', url: '/', tag: 'test' });
                return json(200, CORS, { ok: true, sent });
            }
            default: return json(400, CORS, { error: 'إجراء غير معروف' });
        }
    } catch (e) {
        console.error('[push]', body && body.action, e.message);
        return json(e.status || 500, CORS, { error: e.status ? e.message : 'حصل خطأ — حاول تاني' });
    }
}
