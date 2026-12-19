/**
 * functions/api/delivery-followup.js — Route: /api/delivery-followup
 * ============================================================================
 * Delivery follow-up with the BUYER (never for affiliate / commission-marketing items):
 *
 *   action 'sweep'   (cron, X-Admin-Token = ADMIN_SECRET)
 *       For every paid, not-yet-completed order whose merchant-set delivery period (order.deliveryDays) has passed:
 *         1st message  → "did it arrive?"                (order.deliveryAsk1At)
 *         2nd message  → one day later, only if the buyer has NOT answered "received" (order.deliveryAsk2At)
 *       Then it stops. Nothing here moves money or changes the order status.
 *   action 'answer'  (signed-in buyer)   { orderId, received: true|false }
 *       received:true  → stops the reminders; if the order is already «delivered» the app opens the normal
 *                         confirm-receipt (+ rating) flow, otherwise the seller is asked to mark it delivered.
 *       received:false → the 2nd reminder still goes out tomorrow.
 */
import { verifyIdToken, fsGet, fsQuery, fsCommit, writeUpdate, writeCreate } from '../_shared/gcp.js';
import { timingSafeEqual } from './payment.js';

const DAY = 86400000;
const OPEN = ['payment_held', 'in_progress', 'revision', 'delivered'];
const json = (status, headers, obj) => new Response(JSON.stringify(obj), { status, headers });
const safeId = (v) => { const s = String(v == null ? '' : v); return /^[A-Za-z0-9_\-]{1,128}$/.test(s) ? s : null; };
const toMs = (v) => { if (!v) return 0; const t = typeof v === 'string' ? Date.parse(v) : (v.seconds ? v.seconds * 1000 : (v instanceof Date ? +v : +v)); return Number.isFinite(t) ? t : 0; };
function getCORS(request, env) {
    const origin = request.headers.get('origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    return {
        'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : (allowed[0] || '*'),
        'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token',
        'Content-Type': 'application/json', 'Vary': 'Origin',
    };
}
const note = (env, userId, title, message, orderId) => writeCreate(env, `notifications/${crypto.randomUUID()}`,
    { userId, type: 'delivery_check', title, message, orderId, read: false, createdAt: new Date() });

function isAffiliateOrder(o) { return !!(o.isAffiliate || o.affiliate || o.listingType === 'affiliate' || o.paymentMode === 'affiliate'); }

async function sweep(env) {
    const now = Date.now();
    const orders = await fsQuery(env, {
        from: [{ collectionId: 'orders' }],
        where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'IN', value: { arrayValue: { values: OPEN.map(s => ({ stringValue: s })) } } } },
        limit: 1000,
    });
    let first = 0, second = 0;
    for (const o of orders) {
        try {
            if (!o.buyerId || isAffiliateOrder(o)) continue;
            const days = Math.max(0, Math.min(90, Number(o.deliveryDays) || 0));
            if (!days) continue;
            const anchor = toMs(o.shippedAt) || toMs(o.paidAt) || toMs(o.createdAt);
            if (!anchor || now < anchor + days * DAY) continue;
            if (o.deliveryAnswer === 'received') continue;
            const title = String(o.serviceTitle || o.title || '').slice(0, 80);
            if (!o.deliveryAsk1At) {
                await fsCommit(env, [
                    writeUpdate(env, `orders/${o.id}`, { deliveryAsk1At: new Date() }),
                    note(env, o.buyerId, '📦 هل وصلك طلبك؟', `انتهت مدة التسليم المتفق عليها لطلب "${title}". أكّد لنا لو استلمته.`, o.id),
                ]);
                first++;
            } else if (!o.deliveryAsk2At && now >= toMs(o.deliveryAsk1At) + DAY) {
                await fsCommit(env, [
                    writeUpdate(env, `orders/${o.id}`, { deliveryAsk2At: new Date() }),
                    note(env, o.buyerId, '📦 تذكير: هل استلمت طلبك؟', `لسه منتظرين تأكيدك على طلب "${title}". لو وصلك أكّد الاستلام وقيّم المتجر.`, o.id),
                ]);
                second++;
            }
        } catch (e) { console.error('[delivery-followup] order failed', o.id, e && e.message); }
    }
    return { scanned: orders.length, first, second };
}

async function answer(env, auth, body) {
    const orderId = safeId(body.orderId);
    if (!orderId) return { status: 400, out: { error: 'bad order id' } };
    const o = await fsGet(env, `orders/${orderId}`);
    if (!o || o.buyerId !== auth.uid) return { status: 403, out: { error: 'Forbidden' } };
    if (isAffiliateOrder(o) || !OPEN.includes(o.status)) return { status: 409, out: { error: 'not applicable' } };
    const received = body.received === true;
    const title = String(o.serviceTitle || o.title || '').slice(0, 80);
    const writes = [writeUpdate(env, `orders/${orderId}`, { deliveryAnswer: received ? 'received' : 'not_yet', deliveryAnswerAt: new Date() })];
    if (received && o.status !== 'delivered' && o.sellerId) {
        writes.push(note(env, o.sellerId, '✅ العميل أكّد الاستلام', `العميل بيقول إنه استلم "${title}". لو سلّمته فعلاً اضغط «تم التسليم» ليتم إقفال الطلب.`, orderId));
    }
    if (!received && o.sellerId) {
        writes.push(note(env, o.sellerId, '⏳ العميل لسه ما استلمش', `العميل لسه ما استلمش "${title}" بعد انتهاء مدة التسليم. من فضلك تابع الشحن.`, orderId));
    }
    await fsCommit(env, writes);
    return { status: 200, out: { success: true, status: o.status, received } };
}

export async function onRequest(context) {
    const { request, env } = context;
    const CORS = getCORS(request, env);
    if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
    if (request.method !== 'POST') return json(405, CORS, { error: 'Method not allowed' });
    let body = {}; try { body = await request.json(); } catch (_) {}
    try {
        if (body.action === 'sweep') {
            const sent = request.headers.get('X-Admin-Token') || '';
            if (!env.ADMIN_SECRET || !timingSafeEqual(sent, String(env.ADMIN_SECRET))) return json(401, CORS, { error: 'Unauthorized' });
            return json(200, CORS, { success: true, ...(await sweep(env)) });
        }
        if (body.action === 'answer') {
            const auth = await verifyIdToken((request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''), env);
            if (!auth) return json(401, CORS, { error: 'Unauthorized' });
            const r = await answer(env, auth, body);
            return json(r.status, CORS, r.out);
        }
        return json(400, CORS, { error: 'Unknown action' });
    } catch (e) {
        console.error('[delivery-followup]', e && e.message);
        return json(500, CORS, { error: 'Server error' });
    }
}
