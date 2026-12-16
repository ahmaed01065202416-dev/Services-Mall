/**
 * ============================================================================
 * functions/api/subscription.js — Cloudflare Pages Function
 * Recurring monthly "package" services (e.g. social media management,
 * monthly site maintenance, N articles/month) using Fawaterak tokenization.
 * ============================================================================
 * ⚠️ HONEST STATUS — READ BEFORE GOING LIVE WITH REAL RECURRING CHARGES:
 *
 * The recurring CHARGE call below (createTokenizationPayRequest) is built
 * exactly per Fawaterak's published docs — request shape and HMAC signature
 * both confirmed:
 *   POST /api/v2/createTokenizationPayRequest
 *   { "order": {"amount":"1000","currency":"EGP"},
 *     "customerData": {"customer_token":"..."} }
 *   signature = HMAC-SHA256("customerUniqueId=X&customerCardToken=X", vendorKey)
 *
 * The ONE thing I could NOT confirm from public docs is the exact request
 * flag that tells Fawaterak "save this card as a token" on the very FIRST
 * (manual) payment — different gateways name this differently (save_card,
 * tokenize, enable_tokenization, etc.) and guessing wrong on a real payment
 * API is exactly the kind of thing that silently breaks billing. So:
 *
 *   subscribeAndCharge() below creates a normal one-time invoice (identical
 *   to a regular purchase) and marks the pending_payment as
 *   `awaitingTokenCapture: true`. The webhook (fawaterak-webhook.js) then
 *   checks the webhook payload for common token field names and stores
 *   whichever one Fawaterak actually sends — but until you confirm the
 *   right field with Fawaterak support/dashboard, treat the resulting
 *   subscription as "first payment collected, recurring NOT yet guaranteed
 *   to work" and check functions/api/subscription.js logs after a real test
 *   subscription before relying on this for real customers.
 *
 * Route: /api/subscription
 * ============================================================================
 */
import { verifyIdToken, fsGet, fsCreate, fsSet, fsQuery, fsCommit, writeCreate, writeUpdate } from '../_shared/gcp.js';
import { hmacHex, timingSafeEqual } from './payment.js';

import { tfetch } from '../_shared/tfetch.js';
import { bindInvoice } from '../_shared/invoice-binding.js';
function json(status, headers, obj) { return new Response(JSON.stringify(obj), { status, headers }); }
// SECURITY: ids from the request body are placed inside Firestore REST paths — only plain tokens are allowed
// (otherwise '../orders/<id>' would redirect a write to a different collection).
function safeId(v) { const s = String(v == null ? '' : v); return /^[A-Za-z0-9_\-]{1,128}$/.test(s) ? s : null; }
function getCORS(env) {
    return {
        'Access-Control-Allow-Origin': env.ALLOWED_ORIGINS || '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Token',
        'Content-Type': 'application/json',
    };
}
async function apiPost(url, body, headers = {}) {
    const res = await tfetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const text = await res.text();
    try { return JSON.parse(text); } catch (_) { return { raw: text }; }
}

// ── Buyer subscribes to a recurring service (first payment = card capture) ──
async function handleSubscribe(body, env, CORS, auth) {
    const serviceId = safeId(body.serviceId);
    if (!serviceId) return json(400, CORS, { error: 'serviceId مطلوب' });
    // same rule as every other payment entry point (payment.js): a verified e-mail first
    if (!auth.emailVerified) return json(403, CORS, { error: 'لازم تفعّل بريدك الإلكتروني الأول — تحقق من صندوق الوارد بتاعك', code: 'EMAIL_NOT_VERIFIED' });

    const svc = await fsGet(env, `services/${serviceId}`);
    if (!svc) return json(404, CORS, { error: 'الخدمة غير موجودة' });
    if (svc.isAffiliate) return json(400, CORS, { error: 'المنتج ده من متجر خارجي' });
    if (!svc.recurring) return json(400, CORS, { error: 'الخدمة دي مش اشتراك شهري' });
    if (svc.active === false) return json(400, CORS, { error: 'الخدمة موقوفة حالياً' });
    if (svc.sellerId === auth.uid) return json(400, CORS, { error: 'مينفعش تشترك في خدمتك أنت' });

    const amount = Number(svc.price) || 0;
    if (amount <= 0) return json(400, CORS, { error: 'سعر غير صالح' });

    // no second subscription to the same service while one is running, and no flood of unpaid invoices (each call opens a gateway invoice)
    const mine = await fsQuery(env, { from: [{ collectionId: 'subscriptions' }], where: { compositeFilter: { op: 'AND', filters: [
        { fieldFilter: { field: { fieldPath: 'buyerId' }, op: 'EQUAL', value: { stringValue: auth.uid } } },
        { fieldFilter: { field: { fieldPath: 'serviceId' }, op: 'EQUAL', value: { stringValue: serviceId } } }] } }, limit: 20 }).catch(() => []);
    if (mine.some((s) => s.status === 'active' || s.status === 'payment_failed')) return json(409, CORS, { error: 'انت مشترك في الخدمة دي بالفعل' });
    const hourAgo = Date.now() - 3600000;
    const recentPending = mine.filter((s) => s.status === 'pending_first_payment' && (Date.parse(s.createdAt) || 0) > hourAgo).length;
    if (recentPending >= 3) return json(429, CORS, { error: 'عندك محاولات اشتراك لسه مدفوعتش — كمّل واحدة منها أو استنى ساعة' });

    const subId = crypto.randomUUID();
    await fsCreate(env, 'subscriptions', {
        buyerId: auth.uid, sellerId: svc.sellerId, serviceId,
        title: svc.title || '', amount, currency: 'EGP', interval: 'monthly',
        status: 'pending_first_payment', failedAttempts: 0,
        createdAt: new Date(),
    }, subId);

    if (!env.FAWATERAK_API_KEY) {
        // Same rule as every other payment path (payment.js, stores.js, ads.js, webhook): no gateway key means NO free activation
        // unless the operator explicitly opted in. Without this, a missing/misspelled env var in production = free paid subscriptions.
        if (env.ALLOW_SIMULATED_PAYMENTS !== 'true') {
            await fsSet(env, `subscriptions/${subId}`, { status: 'cancelled' }, true);
            return json(500, CORS, { error: 'بوابة الدفع غير مفعّلة (FAWATERAK_API_KEY ناقص)' });
        }
        // Demo mode (explicit opt-in only) — activate immediately, no real card on file.
        await fsSet(env, `subscriptions/${subId}`, {
            status: 'active', customerToken: 'DEMO_TOKEN',
            nextBillingDate: new Date(Date.now() + 30 * 86400000),
        }, true);
        return json(200, CORS, { simulated: true, subscriptionId: subId });
    }

    const base = env.FAWATERAK_BASE_URL || 'https://app.fawaterk.com';
    // ALLOWED_ORIGINS can list several origins (comma separated) — a redirect must use ONE
    const site = String(env.SITE_URL || (env.ALLOWED_ORIGINS || '').split(',')[0] || '').trim().replace(/\/+$/, '');
    const user = await fsGet(env, `users/${auth.uid}`).catch(() => ({}));
    // ⚠️ CHANGED (privacy audit): phone now lives in users/{uid}/private/contact,
    // not on the main doc — see firestore.rules and js/auth.js. Falls back to
    // user.phone for any account not yet migrated (functions/api/admin-migrate-
    // private-fields.js).
    const priv = await fsGet(env, `users/${auth.uid}/private/contact`).catch(() => ({}));
    const phone = priv.phone || user.phone || '';
    const nameParts = String(user.name || 'Buyer N/A').trim().split(' ');

    // First charge — a normal hosted invoice. We ALSO record this pending
    // payment as awaiting a card token so the webhook knows to look for one
    // (see the file header note on why we don't force a specific "save
    // card" flag here yet).
    await fsCreate(env, 'pending_payments', {
        uid: auth.uid, mode: 'subscription_first_payment', subscriptionId: subId,
        currency: 'EGP', status: 'pending', method: 'fawaterak',
        total: amount, subtotal: amount, fees: 0, createdAt: new Date(),
    }, subId);

    const resp = await apiPost(`${base}/api/v2/createInvoiceLink`, {
        cartTotal: amount, currency: 'EGP',
        customer: { first_name: nameParts[0] || 'Buyer', last_name: nameParts.slice(1).join(' ') || 'N/A', email: user.email || '', phone },
        cartItems: [{ name: `اشتراك شهري: ${svc.title || ''}`, price: amount, quantity: 1 }],
        payLoad: { subscriptionId: subId },
        redirectionUrls: {
            successUrl: `${site}/?subscription_success=true&sub_id=${subId}#wallet`,
            failUrl:    `${site}/?subscription_success=false&sub_id=${subId}#wallet`,
            webhookUrl: `${site}/api/fawaterak-webhook`,
        },
    }, { Authorization: `Bearer ${env.FAWATERAK_API_KEY}` });

    if (resp.status !== 'success' || !resp.data?.url) {
        return json(502, CORS, { error: resp.message || 'تعذر إنشاء فاتورة الاشتراك' });
    }
    await bindInvoice(env, resp.data.invoiceKey, { subscriptionId: subId });
    return json(200, CORS, { redirectUrl: resp.data.url, subscriptionId: subId });
}

// ── Buyer/seller cancels a subscription ───────────────────────────────────────
async function handleCancel(body, env, CORS, auth) {
    const subscriptionId = safeId(body.subscriptionId);
    if (!subscriptionId) return json(400, CORS, { error: 'subscriptionId غير صالح' });
    const sub = await fsGet(env, `subscriptions/${subscriptionId}`);
    if (!sub) return json(404, CORS, { error: 'الاشتراك غير موجود' });
    if (sub.buyerId !== auth.uid && sub.sellerId !== auth.uid) return json(403, CORS, { error: 'غير مصرح' });
    await fsSet(env, `subscriptions/${subscriptionId}`, { status: 'cancelled', cancelledAt: new Date() }, true);
    return json(200, CORS, { success: true });
}

// ── Called by fawaterak-webhook.js once the FIRST payment's token arrives ────
export async function activateSubscriptionToken(env, subscriptionId, customerToken) {
    subscriptionId = safeId(subscriptionId);
    if (!subscriptionId || !customerToken) return;
    const sub = await fsGet(env, `subscriptions/${subscriptionId}`).catch(() => null);
    if (!sub) return;
    await fsSet(env, `subscriptions/${subscriptionId}`, {
        status: 'active', customerToken,
        nextBillingDate: new Date(Date.now() + 30 * 86400000),
    }, true);

    // The FIRST month was paid through this invoice, but nothing used to create the order/escrow for it — the buyer's
    // money was taken and neither the seller nor the buyer protection flow ever saw it. Create them now, once
    // (deterministic id => a re-delivered webhook can't create a second pair).
    const orderId = `${subscriptionId}_first`;
    if (!(await fsGet(env, `orders/${orderId}`).catch(() => null))) {
        await fsCommit(env, [
            writeCreate(env, `orders/${orderId}`, {
                serviceId: sub.serviceId, serviceTitle: sub.title,
                buyerId: sub.buyerId, sellerId: sub.sellerId,
                price: sub.amount, status: 'payment_held', paymentMethod: 'fawaterak', paymentStatus: 'paid',
                subscriptionId, escrowHeld: true, escrowAmount: sub.amount, currency: 'EGP',
                chatEnabled: true, filesEnabled: true,
                deliveryDeadline: new Date(Date.now() + 3 * 86400000).toISOString(),
                createdAt: new Date(), updatedAt: new Date(),
            }),
            writeCreate(env, `escrow/${orderId}`, {
                orderId, buyerId: sub.buyerId, sellerId: sub.sellerId, amount: sub.amount,
                status: 'held', method: 'fawaterak', currency: 'EGP', createdAt: new Date(),
            }),
        ]);
    }
    if (!(await fsGet(env, `escrow/${orderId}`).catch(() => null))) {
        await fsCommit(env, [writeCreate(env, `escrow/${orderId}`, {
            orderId, buyerId: sub.buyerId, sellerId: sub.sellerId, amount: sub.amount,
            status: 'held', method: 'fawaterak', currency: 'EGP', createdAt: new Date(),
        })]);
    }
}

// ── Cron-driven: charge every subscription due today ──────────────────────────
async function handleChargeDue(env, CORS) {
    const now = new Date();
    const due = await fsQuery(env, {
        from: [{ collectionId: 'subscriptions' }],
        where: {
            compositeFilter: {
                op: 'AND',
                filters: [
                    // 'payment_failed' must stay in the run: it used to be left out, so a failed renewal was never retried and
                    // the "3 failed attempts → cancel" rule below could never be reached.
                    { fieldFilter: { field: { fieldPath: 'status' }, op: 'IN', value: { arrayValue: { values: [{ stringValue: 'active' }, { stringValue: 'payment_failed' }] } } } },
                    { fieldFilter: { field: { fieldPath: 'nextBillingDate' }, op: 'LESS_THAN_OR_EQUAL', value: { timestampValue: now.toISOString() } } },
                ],
            },
        },
    });

    const base = env.FAWATERAK_BASE_URL || 'https://app.fawaterk.com';
    const results = [];
    for (const sub of due) {
        try {
            if (!sub.customerToken || sub.customerToken === 'DEMO_TOKEN' || sub.customerToken === 'UNCONFIRMED_NO_TOKEN_RECEIVED') {
                results.push({ id: sub.id, skipped: 'demo_or_no_token' });
                await fsSet(env, `subscriptions/${sub.id}`, { nextBillingDate: new Date(Date.now() + 30 * 86400000) }, true);
                continue;
            }
            // CLAIM this billing cycle before touching the card: push nextBillingDate forward with an updateTime precondition.
            // A concurrent/retried cron run then finds nothing due (or loses the precondition) → the card is never charged twice
            // for one cycle, even if a write after the charge fails.
            try {
                await fsCommit(env, [writeUpdate(env, `subscriptions/${sub.id}`, { nextBillingDate: new Date(Date.now() + 30 * 86400000), billingClaimedAt: now }, { updateTime: sub._updateTime })]);
            } catch (_) { results.push({ id: sub.id, skipped: 'claimed_by_another_run' }); continue; }
            const signature = await hmacHex(env.FAWATERAK_API_KEY,
                `customerUniqueId=${sub.buyerId}&customerCardToken=${sub.customerToken}`, 'SHA-256');
            const resp = await apiPost(`${base}/api/v2/createTokenizationPayRequest`, {
                order: { amount: String(sub.amount), currency: 'EGP' },
                customerData: { customer_token: sub.customerToken },
            }, { Authorization: `Bearer ${env.FAWATERAK_API_KEY}`, 'X-Signature': signature });

            if (resp.status === 'success') {
                const orderId = crypto.randomUUID();
                try {
                await fsCommit(env, [
                    writeCreate(env, `orders/${orderId}`, {
                        serviceId: sub.serviceId, serviceTitle: sub.title,
                        buyerId: sub.buyerId, sellerId: sub.sellerId,
                        price: sub.amount, status: 'payment_held', paymentMethod: 'fawaterak_recurring', paymentStatus: 'paid', currency: 'EGP',
                        subscriptionId: sub.id, escrowHeld: true, escrowAmount: sub.amount,
                        chatEnabled: true, filesEnabled: true,
                        deliveryDeadline: new Date(Date.now() + 3 * 86400000).toISOString(),
                        createdAt: new Date(), updatedAt: new Date(),
                    }),
                    writeCreate(env, `escrow/${orderId}`, {
                        orderId, buyerId: sub.buyerId, sellerId: sub.sellerId, amount: sub.amount,
                        status: 'held', method: 'fawaterak_recurring', currency: 'EGP', createdAt: new Date(),
                    }),
                ]);
                } catch (orderErr) {
                    // the card WAS charged but the order/escrow could not be written: never silent — tell the admin to fix it by hand
                    console.error('[Subscription] CHARGED but order creation failed for', sub.id, orderErr.message);
                    await fsCreate(env, 'notifications', { userId: 'ADMIN', type: 'subscription_charge_unrecorded', title: '🚨 اشتراك اتخصم من غير ما الطلب يتسجّل',
                        message: `اشتراك ${sub.id} (${sub.amount} جنيه) اتخصم بنجاح لكن الطلب/الضمان ما اتسجلوش — سجّلهم يدوياً.`, read: false, createdAt: new Date() }).catch(() => {});
                    results.push({ id: sub.id, ok: false, chargedButUnrecorded: true });
                    continue;
                }
                await fsSet(env, `subscriptions/${sub.id}`, { failedAttempts: 0, status: 'active', lastOrderId: orderId }, true);
                results.push({ id: sub.id, ok: true, orderId });
            } else {
                const failedAttempts = (sub.failedAttempts || 0) + 1;
                const cancelled = failedAttempts >= 3;
                await fsSet(env, `subscriptions/${sub.id}`, {
                    failedAttempts, status: cancelled ? 'cancelled' : 'payment_failed',
                    nextBillingDate: new Date(Date.now() + 86400000),   // retry tomorrow (the cycle was claimed above)
                    lastError: String(resp.message || 'charge failed').slice(0, 200),
                }, true);
                await fsCreate(env, 'notifications', {
                    userId: sub.buyerId, type: 'subscription_payment_failed',
                    title: cancelled ? '❌ تم إلغاء اشتراكك' : '⚠️ فشل تجديد الاشتراك',
                    message: cancelled ? 'فشلت 3 محاولات دفع — تم إلغاء الاشتراك' : 'حاول تحديث بيانات الدفع',
                    read: false, createdAt: new Date(),
                });
                results.push({ id: sub.id, ok: false, cancelled });
            }
        } catch (err) {
            console.error('[Subscription] charge error for', sub.id, err.message);
            results.push({ id: sub.id, error: err.message });
        }
    }
    return json(200, CORS, { processed: results.length, results });
}

export async function onRequest(context) {
    const { request, env } = context;
    const CORS = getCORS(env);
    if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
    if (request.method !== 'POST') return json(405, CORS, { error: 'Method not allowed' });

    let body = {};
    try { body = await request.json(); } catch (_) {}
    const { action } = body;

    if (action === 'chargeDue') {
        const adminToken = request.headers.get('X-Admin-Token');
        if (!env.ADMIN_SECRET || !timingSafeEqual(adminToken || '', String(env.ADMIN_SECRET))) return json(401, CORS, { error: 'Unauthorized' });
        return handleChargeDue(env, CORS);
    }

    const authHeader = request.headers.get('Authorization') || '';
    const idToken = authHeader.replace(/^Bearer\s+/i, '');
    const auth = await verifyIdToken(idToken, env);
    if (!auth) return json(401, CORS, { error: 'يجب تسجيل الدخول' });

    if (action === 'subscribe') return handleSubscribe(body, env, CORS, auth);
    if (action === 'cancel')    return handleCancel(body, env, CORS, auth);
    return json(400, CORS, { error: `Unknown action: ${action}` });
}
