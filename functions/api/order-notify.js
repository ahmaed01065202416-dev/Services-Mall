/**
 * ============================================================================
 * functions/api/order-notify.js — Route: /api/order-notify
 * ============================================================================
 * The merchant's APPROVAL of an order, recorded by the server so a buyer can never forge it
 * (firestore.rules lock sellerApprovedAt / approvalSmsAt for clients), and the customer is told:
 *
 *   approve   seller of the order → sellerApprovedAt is stamped (once), the buyer gets an in-app notification
 *             (unless skipInApp) and ONE text message (SMS) to the phone on the order.
 *
 * SMS is optional: set SMS_PROVIDER (+ its keys, see .env.example). With no provider the approval still works and the
 * answer says sms.reason = 'not_configured' so the screen can tell the seller honestly.
 * ============================================================================
 */
import { verifyIdToken, fsGet, fsSet, fsCommit, writeCreate } from '../_shared/gcp.js';
import { safeError } from '../_shared/errors.js';
import { tfetch } from '../_shared/tfetch.js';

function safeId(v) { const s = String(v == null ? '' : v); return /^[A-Za-z0-9_\-]{1,128}$/.test(s) ? s : null; }
function json(status, headers, obj) { return new Response(JSON.stringify(obj), { status, headers }); }
function getCORS(request, env) {
    const origin = request.headers.get('origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    return {
        'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : (allowed[0] || '*'),
        'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Content-Type': 'application/json', 'Vary': 'Origin',
    };
}

/** Egyptian mobile → E.164 digits without '+': 01012345678 / +201012345678 / 00201012345678 → 201012345678. Anything else → '' */
export function normalizeEgPhone(raw) {
    let d = String(raw == null ? '' : raw).replace(/[^\d+]/g, '');
    d = d.replace(/^\+/, '').replace(/^00/, '');
    if (/^01[0125]\d{8}$/.test(d)) d = '2' + d;            // 01x… → 201x…
    return /^201[0125]\d{8}$/.test(d) ? d : '';
}

/** One SMS through the configured provider. Never throws: returns { sent, reason }. */
export async function sendSms(env, to, text) {
    const provider = String(env.SMS_PROVIDER || '').toLowerCase();
    if (!provider) return { sent: false, reason: 'not_configured' };
    const num = normalizeEgPhone(to);
    if (!num) return { sent: false, reason: 'bad_number' };
    try {
        if (provider === 'smsmisr') {
            if (!env.SMS_USERNAME || !env.SMS_PASSWORD || !env.SMS_SENDER) return { sent: false, reason: 'not_configured' };
            const p = new URLSearchParams({ environment: String(env.SMS_ENV || '1'), username: env.SMS_USERNAME, password: env.SMS_PASSWORD,
                language: '2', sender: env.SMS_SENDER, mobile: num, message: text });
            const r = await tfetch('https://smsmisr.com/api/SMS/?' + p.toString(), { method: 'POST' });
            const j = await r.json().catch(() => ({}));
            return (r.ok && (String(j.code) === '1901' || /success/i.test(String(j.message || '')))) ? { sent: true } : { sent: false, reason: 'provider_error' };
        }
        if (provider === 'twilio') {
            if (!env.SMS_ACCOUNT_SID || !env.SMS_AUTH_TOKEN || !env.SMS_FROM) return { sent: false, reason: 'not_configured' };
            const r = await tfetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env.SMS_ACCOUNT_SID)}/Messages.json`, {
                method: 'POST',
                headers: { 'Authorization': 'Basic ' + btoa(env.SMS_ACCOUNT_SID + ':' + env.SMS_AUTH_TOKEN), 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({ To: '+' + num, From: env.SMS_FROM, Body: text }).toString(),
            });
            return r.ok ? { sent: true } : { sent: false, reason: 'provider_error' };
        }
        if (provider === 'webhook') {
            if (!env.SMS_WEBHOOK_URL) return { sent: false, reason: 'not_configured' };
            const r = await tfetch(env.SMS_WEBHOOK_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...(env.SMS_WEBHOOK_TOKEN ? { 'Authorization': 'Bearer ' + env.SMS_WEBHOOK_TOKEN } : {}) },
                body: JSON.stringify({ to: '+' + num, message: text }),
            });
            return r.ok ? { sent: true } : { sent: false, reason: 'provider_error' };
        }
        return { sent: false, reason: 'unknown_provider' };
    } catch (e) {
        console.error('[order-notify] sms failed:', e && e.message);
        return { sent: false, reason: 'provider_error' };
    }
}

export async function onRequest(context) {
    const { request, env } = context;
    const CORS = getCORS(request, env);
    if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
    if (request.method !== 'POST') return json(405, CORS, { error: 'Method not allowed' });

    let body; try { body = await request.json(); } catch (_) { return json(400, CORS, { error: 'Invalid JSON' }); }
    const auth = await verifyIdToken((request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''), env);
    if (!auth) return json(401, CORS, { error: 'يجب تسجيل الدخول' });

    try {
        if (body.action === 'approve') return await approve(body, env, CORS, auth);
        return json(400, CORS, { error: 'Unknown action' });
    } catch (err) {
        console.error('[order-notify]', body && body.action, err && err.message);
        return json(err.status || 500, CORS, { error: safeError(err, 'Internal error') });
    }
}

const APPROVABLE = ['pending', 'accepted', 'payment_held', 'in_progress', 'revision'];

async function approve(body, env, CORS, auth) {
    const orderId = safeId(body.orderId);
    const order = orderId && await fsGet(env, `orders/${orderId}`);
    if (!order) return json(404, CORS, { error: 'الطلب غير موجود' });
    if (order.sellerId !== auth.uid) return json(403, CORS, { error: 'مش طلبك' });
    if (!APPROVABLE.includes(order.status)) return json(409, CORS, { error: 'حالة الطلب مش بتسمح بالموافقة' });

    const now = new Date(), first = !order.sellerApprovedAt;
    const patch = { updatedAt: now };
    if (first) patch.sellerApprovedAt = now;
    await fsSet(env, `orders/${orderId}`, patch, true);

    const code = orderId.slice(-8).toUpperCase();
    if (first && body.skipInApp !== true && order.buyerId) {
        await fsCommit(env, [writeCreate(env, `notifications/${crypto.randomUUID()}`, {
            userId: order.buyerId, type: 'request_accepted', title: '✅ التاجر وافق على طلبك',
            message: `"${order.serviceTitle || ''}" — رقم الطلب #${code}`, orderId, read: false, createdAt: now })]).catch(() => {});
    }

    // one SMS per order, to the phone the customer gave on the order (fallback: his profile phone)
    let sms = { sent: false, reason: first ? 'no_phone' : 'already_sent' };
    if (first || !order.approvalSmsAt) {
        let phone = order.shippingInfo && order.shippingInfo.phone || order.buyerPhone || '';
        if (!phone && order.buyerId) { const u = await fsGet(env, `users/${order.buyerId}`).catch(() => null); phone = u && u.phone || ''; }
        if (phone) {
            const site = String(env.SITE_URL || 'https://mall-services.pages.dev').replace(/\/+$/, '');
            sms = await sendSms(env, phone, `مول الخدمات: التاجر وافق على طلبك #${code}. تابع الطلب من ${site}`);
            if (sms.sent) await fsSet(env, `orders/${orderId}`, { approvalSmsAt: new Date() }, true).catch(() => {});
        }
    }
    return json(200, CORS, { success: true, approvedAt: now.toISOString(), alreadyApproved: !first, sms });
}
