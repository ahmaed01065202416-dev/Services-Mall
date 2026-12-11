/**
 * ============================================================================
 * functions/api/payment.js — Cloudflare Pages Function
 * Handles payment SERVER-SIDE (keys never exposed to frontend)
 * Gateway: Fawaterak ONLY (all other gateways removed per product decision).
 * ============================================================================
 * ⚠️  SECURITY MODEL:
 *   The browser NEVER decides what an order costs and NEVER writes a "paid"
 *   order to Firestore directly. It only sends WHICH services it wants to buy.
 *   This server looks up the real price in Firestore, computes the real total,
 *   and is the only thing allowed to create an order marked as paid — only
 *   once Fawaterak's server-to-server webhook confirms the transaction
 *   (see functions/api/fawaterak-webhook.js).
 * ============================================================================
 * ⚠️  ADD YOUR KEYS IN CLOUDFLARE DASHBOARD → Pages → Settings → Environment Variables
 *   FAWATERAK_API_KEY, FAWATERAK_BASE_URL (optional)
 * Route: /api/payment
 * ============================================================================
 */
import { escrowFromSettings } from '../_shared/escrow-flag.js';
import { verifyIdToken, getAccessToken, fsGet, fsCreate, fsSet, fsCommit, fsQuery, writeIncrement, writeUpdate, writeCreate } from '../_shared/gcp.js'
import { assertDropshipPurchasable, computeSplit, getDropshipSettings, syncListings } from '../_shared/dropship.js';
import { getDisputeCfg, recordFault } from '../_shared/trust.js';
import { priceWithCoupons, normCode, REASON_AR, r2 as _r2 } from '../_shared/coupons.js';
import { loadCouponsForPayment, recordCouponUses } from '../_shared/coupons-store.js';

// IDs coming from the browser are interpolated into Firestore REST paths
// (`services/${id}`) — without validation an id like "../users/xyz" or one
// containing "?" / "#" would walk out of the intended collection.
function safeId(v) {
    const s = String(v == null ? '' : v);
    return /^[A-Za-z0-9_\-]{1,128}$/.test(s) ? s : null;
}

// ALLOWED_ORIGINS may be a comma-separated list (getCORS treats it as one) —
// using it raw as a redirect base broke payment return URLs as soon as a
// second origin was added. Always build redirect URLs from ONE origin.
function siteUrl(env) {
    const first = (env.SITE_URL || (env.ALLOWED_ORIGINS || '').split(',')[0] || 'https://mall-services.pages.dev').trim();
    return first.replace(/\/+$/, '');
}

// Constant-time check of the cron/admin shared secret.
function isAdminSecret(request, env) {
    const sent = request.headers.get('X-Admin-Token') || '';
    return !!env.ADMIN_SECRET && timingSafeEqual(sent, String(env.ADMIN_SECRET));
}

// ── Web Crypto helpers (Node's `crypto`/`https` don't exist in Workers) ──────
async function hmacHex(secret, message, hash = 'SHA-512') {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
    return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function timingSafeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
}

async function apiPost(url, bodyData, extraHeaders = {}) {
    const isString = typeof bodyData === 'string';
    const payload = isString ? bodyData : JSON.stringify(bodyData);
    const headers = {
        'Content-Type': isString ? 'application/x-www-form-urlencoded' : 'application/json',
        ...extraHeaders,
    };
    const res = await fetch(url, { method: 'POST', headers, body: payload });
    const text = await res.text();
    try { return JSON.parse(text); } catch (_) { return { raw: text }; }
}

// ── CORS ───────────────────────────────────────────────────────────────────
function getCORS(request, env) {
    const origin = request.headers.get('origin') || request.headers.get('Origin') || '';
    const allowedOrigins = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const allowedOrigin = allowedOrigins.includes(origin) ? origin : (allowedOrigins[0] || '*');
    return {
        'Access-Control-Allow-Origin': allowedOrigin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Content-Type': 'application/json',
        'Vary': 'Origin',
    };
}

function json(statusCode, headers, obj) {
    return new Response(JSON.stringify(obj), { status: statusCode, headers });
}

// ── Simple fixed-window rate limiter (1-minute buckets, stored in Firestore) ─
async function _checkRateLimit(env, key, maxPerMinute) {
    const bucket = Math.floor(Date.now() / 60000);
    const docId = `${key}_${bucket}`;
    try {
        const existing = await fsGet(env, `rate_limits/${docId}`);
        if (!existing) {
            await fsCreate(env, 'rate_limits', { count: 1, createdAt: new Date() }, docId).catch(() => {});
            return true;
        }
        if ((existing.count || 0) >= maxPerMinute) return false;
        await fsCommit(env, [writeIncrement(env, `rate_limits/${docId}`, 'count', 1)]);
        return true;
    } catch (e) {
        console.warn('[RateLimit] check failed, allowing request:', e.message);
        return true; // fail open — don't block real payments over a rate-limit bug
    }
}

// ── Main entry point (Cloudflare Pages Functions) ────────────────────────────
export async function onRequest(context) {
    const { request, env } = context;
    const CORS = getCORS(request, env);

    if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
    if (request.method !== 'POST') return json(405, CORS, { error: 'Method not allowed' });

    let body;
    try {
        body = await request.json();
    } catch (_) {
        return json(400, CORS, { error: 'Invalid JSON' });
    }

    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const { action } = body;
    console.log(`[Payment] Action: ${action} | IP: ${ip}`);

    // Actions that touch money/orders require a verified Firebase ID token.
    const AUTH_REQUIRED = new Set(['fawaterakPay', 'kashierPay', 'previewPricing', 'releaseEscrow', 'requestWithdrawal', 'resolveDispute']);
    let auth = null;
    if (AUTH_REQUIRED.has(action)) {
        const authHeader = request.headers.get('Authorization') || '';
        const idToken = authHeader.replace(/^Bearer\s+/i, '');
        auth = await verifyIdToken(idToken, env);
        if (!auth) return json(401, CORS, { error: 'يجب تسجيل الدخول لإتمام الدفع' });
        if (!auth.emailVerified) {
            return json(403, CORS, { error: 'لازم تفعّل بريدك الإلكتروني الأول — تحقق من صندوق الوارد بتاعك', code: 'EMAIL_NOT_VERIFIED' });
        }

        const overIp = !(await _checkRateLimit(env, `ip_${ip.replace(/[:.]/g, '_')}`, 20));
        const overUser = !(await _checkRateLimit(env, `uid_${auth.uid}`, 20));
        if (overIp || overUser) {
            return json(429, CORS, { error: 'محاولات كتير في وقت قصير — استنى دقيقة وحاول تاني' });
        }
    }

    try {
        switch (action) {
            case 'previewPricing': return await handlePreviewPricing(body, env, CORS, auth);
            case 'fawaterakPay':   return await handleFawaterak(body, env, CORS, auth);
            case 'kashierPay':     return await handleKashier(body, env, CORS, auth);
            case 'releaseEscrow':  return await handleReleaseEscrow(body, env, CORS, auth);
            case 'resolveDispute': return await handleResolveDispute(body, env, CORS, auth);
            case 'requestWithdrawal': return await handleRequestWithdrawal(body, env, CORS, auth);
            case 'checkKeys': {
                // ⚠️ FIXED: was fully public and echoed project id + raw Firestore /
                // auth error strings to anyone. Now admin-only (cron secret OR a
                // signed-in admin's ID token).
                let ok = isAdminSecret(request, env);
                if (!ok) {
                    const tok = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
                    const a = tok ? await verifyIdToken(tok, env) : null;
                    const u = a ? await fsGet(env, `users/${a.uid}`) : null;
                    ok = !!(u && u.role === 'admin');
                }
                if (!ok) return json(403, CORS, { error: 'Forbidden' });
                return await handleCheckKeys(env, CORS);
            }
            case 'autoFlagStaleDeliveries': {
                // Cron-only (mirrors subscription.js chargeDue) — not in AUTH_REQUIRED
                // because cron has no Firebase user, just the admin secret.
                if (!isAdminSecret(request, env)) return json(401, CORS, { error: 'Unauthorized' });
                return await handleAutoFlagStaleDeliveries(env, CORS);
            }
            default:
                return json(400, CORS, { error: `Unknown action: ${action}` });
        }
    } catch (err) {
        console.error(`[Payment] Error in ${action}:`, err.message);
        return json(500, CORS, { error: err.message || 'Internal server error' });
    }
}

// ── Price resolution: NEVER trust an amount coming from the browser. ─────────
async function resolveOrderItems(items, env, auth) {
    if (!Array.isArray(items) || items.length === 0) throw new Error('لا يوجد عناصر للدفع');
    const resolved = [];
    let subtotal = 0;
    for (const it of items) {
        const sid = it && safeId(it.serviceId);
        if (!sid) throw new Error('عنصر غير صالح في السلة');
        const svc = await fsGet(env, `services/${sid}`);
        if (!svc) throw new Error('الخدمة غير موجودة');
        if (svc.active === false || svc.status === 'inactive' || svc.status === 'deleted') throw new Error('الخدمة دي مش متاحة حالياً');
        if (auth && svc.sellerId === auth.uid) throw new Error('مينفعش تشتري خدمتك أنت');
        // Dropship products need the buyer's shipping address, which only the direct "buy now" flow collects.
        if (svc.isAffiliate) throw new Error('المنتج ده من متجر خارجي — الشراء بيتم من صفحة المتجر الأصلي');
        if (svc.dropship) throw new Error('منتجات الدروبشيبنج بتتشترى مباشرة من صفحة المنتج (اضغط اشتري الآن)');
        // Orders/escrow are created one-per-item at `price` (no quantity
        // concept anywhere downstream). Honouring quantity>1 here charged the
        // buyer price×qty but only ever escrowed/delivered ONE unit.
        const qty = 1;
        const price = Number(svc.price) || 0;
        subtotal = Number((subtotal + price * qty).toFixed(2));
        resolved.push({
            serviceId: sid,
            title: svc.title || '',
            image: svc.image || (svc.images && svc.images[0]) || '',
            price, quantity: qty,
            deliveryDays: svc.deliveryDays || 3,
            sellerId: svc.sellerId || '',
            sellerName: svc.sellerName || '',
        });
    }
    const cfg = await getPlatformConfig(env);
    const fees = buyerFee(subtotal, cfg);
    const total = Number((subtotal + fees).toFixed(2));
    if (total <= 0) throw new Error('قيمة الطلب غير صحيحة');
    return { resolved, subtotal, fees, total };
}

// ── Pay for an EXISTING order (custom request flow) ──────────────────────────
async function resolveExistingOrder(orderId, auth, env) {
    orderId = safeId(orderId);
    if (!orderId) throw new Error('رقم الطلب غير صالح');
    const order = await fsGet(env, `orders/${orderId}`);
    if (!order) throw new Error('الطلب غير موجود');
    if (order.buyerId !== auth.uid) throw new Error('غير مصرح لك بدفع هذا الطلب');
    if (order.status !== 'accepted') throw new Error('لسه البائع مايوافقش على الطلب ده');
    if (order.paymentStatus && order.paymentStatus !== 'no_payment') throw new Error('تم دفع هذا الطلب بالفعل');

    const svcId = safeId(order.serviceId);
    const svc = svcId ? await fsGet(env, `services/${svcId}`) : null;
    if (!svc) throw new Error('الخدمة غير موجودة');
    if (svc.sellerId === auth.uid) throw new Error('مينفعش تشتري خدمتك أنت');
    if (svc.isAffiliate) throw new Error('المنتج ده من متجر خارجي — الشراء بيتم من صفحة المتجر الأصلي');
    if (svc.dropship) {
        // Re-checked on the server at payment time: supplier active, in stock, price still above wholesale + minimum margin.
        await assertDropshipPurchasable(env, svc);
        if (!order.shippingInfo || !order.shippingInfo.address) throw new Error('عنوان الشحن مطلوب لمنتجات الدروبشيبنج');
    }
    const price = Number(svc.price) || 0;
    // Shipping set by the SELLER on the listing (read from the service doc — never from the browser):
    //   online → added to the amount paid now and held in escrow with the price
    //   cod    → NOT charged here; the buyer pays the courier on delivery (outside escrow)
    const shipFee = (svc.listingType === 'product' && svc.category !== 'digital') ? Math.max(0, Math.min(2000, Number(svc.shippingFee) || 0)) : 0;
    const shipMode = svc.shippingMode === 'cod' ? 'cod' : 'online';
    const shipOnline = shipMode === 'online' ? shipFee : 0;
    const cfg = await getPlatformConfig(env);
    const fees = buyerFee(price, cfg);              // platform fee on the product price only
    const total = Number((price + shipOnline + fees).toFixed(2));
    if (total <= 0) throw new Error('قيمة الطلب غير صحيحة');

    // ⚠️ SECURITY FIX (audit finding — critical): this used to trust
    // `order.sellerId` (a field written by the BUYER's own client when the
    // order document was first created — firestore.rules' orders `create`
    // rule never cross-checks sellerId against the service doc). A buyer
    // could hand-craft an order write with `serviceId` pointing at a real,
    // expensive service but `sellerId` set to an account THEY control, then
    // pay through this endpoint — the escrow (and the eventual payout) would
    // go to the attacker's wallet instead of the real service owner's,
    // because svc.sellerId was never consulted here (resolveOrderItems(),
    // used by the cart/items checkout path, already did this correctly —
    // only this "existing order" / custom-request path had the gap).
    // Now sellerId always comes from the service document itself, which is
    // the one thing on this path a buyer can never write to (see
    // firestore.rules match /services — only the seller who owns it, or an
    // admin, can ever change sellerId, and in practice sellerId is never
    // even in the update rule's editable-fields allow-list, so it's
    // permanently fixed at creation). If the order's own sellerId disagrees
    // with the service's real owner, something is already wrong (tampering,
    // or the service changed hands) — the safe move is to refuse the
    // payment outright rather than silently paying whoever the order
    // happened to name.
    if (order.sellerId && order.sellerId !== svc.sellerId) {
        throw new Error('تعارض في بيانات الطلب — تواصل مع الدعم الفني');
    }

    return {
        mode: 'existing_order', orderId,
        item: {
            serviceId: order.serviceId, title: svc.title || order.serviceTitle || '',
            image: svc.image || (svc.images && svc.images[0]) || order.image || '',
            price, deliveryDays: svc.deliveryDays || order.deliveryDays || 3,
            sellerId: svc.sellerId || '', sellerName: svc.sellerName || order.sellerName || '',
            shippingFee: shipFee, shippingMode: shipMode, shippingOnline: shipOnline,
            // seller's own return window for a PHYSICAL product (0 = no returns): read from the listing here, snapshotted on the order at payment
            ...((svc.listingType === 'product' && svc.category !== 'digital') ? { returnDays: Math.max(0, Math.min(90, Math.round(Number(svc.returnDays) || 0))) } : {}),
            ...(svc.dropship ? { dropship: true } : {}),
        },
        subtotal: Number((price + shipOnline).toFixed(2)), fees, total,
    };
}

async function resolvePaymentTarget(body, env, auth, opts = {}) {
    let target;
    if (body.existingOrderId) target = await resolveExistingOrder(body.existingOrderId, auth, env);
    else {
        const { resolved, subtotal, fees, total } = await resolveOrderItems(body.items, env, auth);
        target = { mode: 'items', resolved, subtotal, fees, total };
    }
    return await applyDiscounts(target, body, env, auth, !!opts.preview);
}

// ── Coupons / discounts (see functions/_shared/coupons.js for the money model) ───────────────────────────
// Store coupons & automatic store discounts lower the item price (the merchant bears them); a platform coupon is paid
// from the platform's commission. EVERYTHING is decided here from Firestore — the browser only sends the code text.
async function applyDiscounts(target, body, env, auth, preview) {
    const cfg = await getPlatformConfig(env);
    const code = String(body.couponCode || '').trim();
    const isItems = target.mode === 'items';
    const lines = isItems
        ? target.resolved.map((it, i) => ({ key: i, sellerId: it.sellerId, price: it.price, shipOnline: 0 }))
        : [{ key: 0, sellerId: target.item.sellerId, price: target.item.price, shipOnline: Number(target.item.shippingOnline) || 0, dropship: !!target.item.dropship }];
    const listSum = _r2(lines.reduce((a, l) => a + l.price, 0));
    const disc = { enabled: cfg.COUPONS_ENABLED !== false, applied: [], listSum, storeDiscount: 0, platformDiscount: 0, error: null };
    target.discount = disc;
    const fail = (msg) => { if (preview) { disc.error = msg; return false; } throw new Error(msg); };

    if (!disc.enabled) { if (code) fail(REASON_AR.disabled_all); return target; }
    const found = await loadCouponsForPayment(env, { code, sellerIds: lines.map((l) => l.sellerId), uid: auth.uid });
    if (code && found.error) fail(found.error);
    const res = priceWithCoupons({
        lines, storeCoupons: found.storeCoupons, platformCoupon: found.platformCoupon,
        fees: { buyerFee: (a) => buyerFee(a, cfg) },
    });
    if (code && !found.error && !res.applied.some((a) => a.code && normCode(a.code) === normCode(code))) {
        fail(res.notes.includes('min_order') ? REASON_AR.min_order : 'الكوبون ده مش هيدّي خصم على الطلب ده');
    }

    if (isItems) {
        target.resolved.forEach((it, i) => {
            const l = res.lines[i];
            it.listPrice = l.listPrice; it.price = l.price; it.storeDiscount = l.storeDiscount;
            it.platformDiscount = l.platformDiscount;
        });
        target.subtotal = res.priceSum;
    } else {
        const l = res.lines[0];
        Object.assign(target.item, { listPrice: l.listPrice, price: l.price, storeDiscount: l.storeDiscount, platformDiscount: l.platformDiscount });
        target.subtotal = _r2(res.priceSum + res.shipSum);
    }
    target.fees = res.buyerFee;
    target.total = res.total;
    Object.assign(disc, { applied: res.applied, storeDiscount: res.storeDiscount, platformDiscount: res.platformDiscount });
    if (target.total <= 0) throw new Error('قيمة الطلب غير صحيحة');
    return target;
}

// What the checkout page shows BEFORE the buyer pays — computed by the very same function that computes the real charge.
async function handlePreviewPricing(body, env, CORS, auth) {
    const target = await resolvePaymentTarget(body, env, auth, { preview: true });
    const d = target.discount || {};
    return json(200, CORS, {
        success: true, enabled: d.enabled !== false, error: d.error || null,
        listSubtotal: d.listSum, ship: target.mode === 'items' ? 0 : (Number(target.item.shippingOnline) || 0),
        storeDiscount: d.storeDiscount || 0, platformDiscount: d.platformDiscount || 0,
        subtotal: target.subtotal, fees: target.fees, total: target.total,
        applied: (d.applied || []).map((a) => ({ scope: a.scope, code: a.code, title: a.title, auto: a.auto, amount: a.amount, cappedByCommission: !!a.cappedByCommission })),
    });
}

function buildPendingPaymentDoc(target, auth, currency, method) {
    const base = { uid: auth.uid, currency, status: 'pending', method, createdAt: new Date(), mode: target.mode };
    const d = target.discount || {};
    const discount = { applied: d.applied || [], listSum: d.listSum || 0, storeDiscount: d.storeDiscount || 0, platformDiscount: d.platformDiscount || 0 };
    if (target.mode === 'existing_order') {
        return Object.assign(base, { orderId: target.orderId, item: target.item, subtotal: target.subtotal, fees: target.fees, total: target.total, discount });
    }
    return Object.assign(base, { items: target.resolved, subtotal: target.subtotal, fees: target.fees, total: target.total, discount });
}

async function getPlatformConfig(env) {
    const doc = await fsGet(env, 'settings/platform').catch(() => null);
    return Object.assign({ FEE_TYPE: 'percent', FEE_PERCENT: 5, FEE_FIXED: 0, FEE_MIN: 0, FEE_MAX: 0, TIERS_ENABLED: false, TIERS: [],
        // Who pays the platform fee — each side can be switched on/off from the admin panel, and each can have its own
        // percentage (null = use the main fee settings above). Defaults keep the previous behaviour (both sides charged).
        FEE_BUYER_ENABLED: true, FEE_SELLER_ENABLED: true, BUYER_FEE_PERCENT: null, SELLER_FEE_PERCENT: null,
        // global switch for ALL coupons & discounts (admin) — see functions/_shared/coupons.js
        COUPONS_ENABLED: true,
        // old escrow system (online payment held by the platform): OFF unless an admin switches it on
        LEGACY_ESCROW_ENABLED: false, escrow_enabled: false }, doc || {});
}
// ⚠️ FIXED (found in audit): the client's calcPlatformFee() (js/constants.js)
// has supported commission Tiers for a while — but this server function,
// which computes the REAL amount that gets charged and recorded, silently
// ignored TIERS_ENABLED/TIERS and always used the flat FEE_PERCENT/FEE_FIXED.
// Turning tiers on in the admin panel changed the price shown to the buyer
// on the checkout preview but not what they were actually charged — a real
// quote-vs-charge mismatch. Now mirrors the client's tier logic exactly.
function calcFee(amount, cfg) {
    if (cfg.TIERS_ENABLED && Array.isArray(cfg.TIERS) && cfg.TIERS.length) {
        const tier = cfg.TIERS.find(t => amount >= (t.minAmount || 0) && amount <= (t.maxAmount != null ? t.maxAmount : Infinity));
        if (tier) {
            const pct   = (tier.feePercent || 0) * amount / 100;
            const fixed = tier.feeFixed || 0;
            return Number((pct + fixed).toFixed(2));
        }
    }
    let fee;
    if (cfg.FEE_TYPE === 'fixed') fee = cfg.FEE_FIXED || 0;
    else if (cfg.FEE_TYPE === 'both') fee = (cfg.FEE_PERCENT || 0) * amount / 100 + (cfg.FEE_FIXED || 0);
    else fee = (cfg.FEE_PERCENT || 0) * amount / 100;
    if (cfg.FEE_MIN) fee = Math.max(fee, cfg.FEE_MIN);
    if (cfg.FEE_MAX && cfg.FEE_MAX > 0) fee = Math.min(fee, cfg.FEE_MAX);
    return Number(fee.toFixed(2));
}

// Platform fee for ONE side of a deal.
//   buyer  → added on top of the price at checkout
//   seller → deducted from the seller's payout when the escrow is released
// A side that is switched off pays 0. A side with its own percentage (BUYER_FEE_PERCENT / SELLER_FEE_PERCENT) uses
// that percentage only; otherwise it uses the main fee settings (type / percent / fixed / min / max / tiers).
function sideFee(amount, cfg, side) {
    const on = side === 'buyer' ? cfg.FEE_BUYER_ENABLED : cfg.FEE_SELLER_ENABLED;
    if (on === false) return 0;
    const raw = side === 'buyer' ? cfg.BUYER_FEE_PERCENT : cfg.SELLER_FEE_PERCENT;
    if (raw !== null && raw !== undefined && raw !== '' && Number.isFinite(Number(raw)) && Number(raw) >= 0) {
        return Number(((Number(raw) * amount) / 100).toFixed(2));
    }
    return calcFee(amount, cfg);
}
const buyerFee  = (amount, cfg) => sideFee(amount, cfg, 'buyer');
const sellerFee = (amount, cfg) => sideFee(amount, cfg, 'seller');

function genOrderId() {
    return 'MS_' + Date.now().toString(36).toUpperCase() + '_' + crypto.randomUUID().slice(0, 8).toUpperCase();
}

// Discount info copied onto the order / escrow at payment time (read from the server-built pending doc, never the browser).
function discountFields(item, pending) {
    const store = Number(item.storeDiscount) || 0, plat = Number(item.platformDiscount) || 0;
    if (store <= 0 && plat <= 0) return {};
    const codes = ((pending.discount && pending.discount.applied) || []).map((a) => a.code || a.title).filter(Boolean).join(', ');
    return {
        originalPrice: Number(item.listPrice) || item.price, storeDiscount: store, platformDiscount: plat,
        couponCodes: codes,
    };
}

// Once a real payment is confirmed (webhook), this is the ONLY place that
// creates the actual paid `orders` documents. Idempotent.
async function finalizePendingPayment(pendingId, env, { paymentId, method }) {
    pendingId = safeId(pendingId);
    if (!pendingId) return { ok: false, reason: 'not_found' };
    const pending = await fsGet(env, `pending_payments/${pendingId}`);
    if (!pending) return { ok: false, reason: 'not_found' };
    if (pending.status === 'processed') return { ok: true, alreadyProcessed: true, orderIds: pending.orderIds || [] };

    // ⚠️ FIXED (double-payout race): "processed" is only written at the very end,
    // after many network calls. Payment gateways retry webhooks aggressively, so
    // two deliveries could both pass the check above and — in the cart path,
    // where order ids were random — create DUPLICATE orders + DUPLICATE escrows
    // for one payment (seller paid twice). Claim the pending doc atomically first
    // (Firestore precondition on updateTime): exactly one worker wins; the other
    // gets a precondition failure and backs off. A claim older than 2 minutes is
    // treated as a crashed worker and can be retaken (all steps below are
    // idempotent for that case).
    if (pending.status === 'processing') {
        const claimedAt = pending.claimedAt ? Date.parse(pending.claimedAt) : 0;
        if (Date.now() - claimedAt < 120000) return { ok: true, alreadyProcessing: true };
    }
    try {
        await fsCommit(env, [writeUpdate(env, `pending_payments/${pendingId}`,
            { status: 'processing', claimedAt: new Date() }, { updateTime: pending._updateTime })]);
    } catch (_) {
        return { ok: true, alreadyProcessing: true };
    }

    if (pending.mode === 'existing_order') {
        const orderId = pending.orderId;
        const item = pending.item;

        // DUPLICATE PAYMENT GUARD: the buyer can open two invoices for the same order and pay both. The second
        // one must not touch the order/escrow again (it would overwrite paymentId) — flag it so the admin
        // can refund it from the gateway dashboard, and mark this pending as handled.
        const curOrder = await fsGet(env, `orders/${orderId}`).catch(() => null);
        if (curOrder && curOrder.paymentStatus === 'paid' && curOrder.merchantOrderId && curOrder.merchantOrderId !== pendingId) {
            await fsSet(env, `pending_payments/${pendingId}`, {
                status: 'duplicate_paid', paymentId: String(paymentId), duplicateOf: curOrder.merchantOrderId,
                processedAt: new Date(),
            }, true);
            await fsCreate(env, 'notifications', {
                userId: 'ADMIN', type: 'duplicate_payment',
                title: '⚠️ دفع مكرر لنفس الطلب',
                message: `طلب ${orderId} اتدفع مرتين. الدفعة المكررة: ${String(paymentId)} — رجّع المبلغ للعميل من لوحة البوابة.`,
                orderId, read: false, createdAt: new Date(),
            }).catch(() => {});
            console.error('[payment] DUPLICATE payment for paid order', orderId, 'paymentId', String(paymentId));
            return { ok: true, duplicate: true, orderIds: [orderId] };
        }

        // ⚠️ ADDED: products (listingType: 'product') are ready-made digital
        // items — no seller approval or manual delivery step. As soon as
        // payment clears, auto-attach the seller's digital delivery content
        // and mark the order 'delivered' immediately (instead of leaving it
        // at 'payment_held' waiting for the seller to do something). This
        // still goes through the exact same confirm-receipt / 7-day
        // auto-dispute safety net as a normal delivery — only the "seller
        // manually delivers" step is skipped, not the buyer-protection path.
        let productDelivery = null;
        let stockLimitedSvc = null;
        try {
            const svc = await fsGet(env, `services/${item.serviceId}`);
            if (svc && svc.listingType === 'product' && svc.digitalDelivery) {
                productDelivery = svc.digitalDelivery;
                if (svc.stockLimit != null) stockLimitedSvc = svc;
            }
        } catch (_) { /* if this lookup fails, fall back to the normal service flow below */ }

        // shipping chosen by the seller (server-resolved at payment time): the online part is escrowed with the price
        const shipOnline = Number(item.shippingOnline) || 0;
        const shipExtra = {
            shippingFee: Number(item.shippingFee) || 0, shippingMode: item.shippingMode === 'cod' ? 'cod' : 'online',
            codAmount: item.shippingMode === 'cod' ? (Number(item.shippingFee) || 0) : 0,
            ...(item.returnDays !== undefined && item.returnDays !== null ? { returnDays: Math.max(0, Math.min(90, Math.round(Number(item.returnDays) || 0))) } : {}),
        };
        const orderUpdate = productDelivery
            ? {
                status: 'delivered', paymentMethod: method, paymentId: String(paymentId),
                merchantOrderId: pendingId, paymentStatus: 'paid', currency: pending.currency,
                escrowHeld: true, escrowAmount: Number((item.price + shipOnline).toFixed(2)), price: item.price, ...shipExtra, ...discountFields(item, pending),
                chatEnabled: true, filesEnabled: true, updatedAt: new Date(),
                listingType: 'product', deliveredAt: new Date(), autoDelivered: true,
                digitalDelivery: productDelivery,
            }
            : {
                status: 'payment_held', paymentMethod: method, paymentId: String(paymentId),
                merchantOrderId: pendingId, paymentStatus: 'paid', currency: pending.currency,
                escrowHeld: true, escrowAmount: Number((item.price + shipOnline).toFixed(2)), price: item.price, ...shipExtra, ...discountFields(item, pending),
                chatEnabled: true, filesEnabled: true, updatedAt: new Date(),
            };
        await fsSet(env, `orders/${orderId}`, orderUpdate, true);

        // Dropshipping: the supplier + cost of record come from supplier_products (server-side), NEVER from the order doc.
        let dsInfo = null;
        if (item.dropship) {
            const dsSvc = await fsGet(env, `services/${item.serviceId}`);
            const live = await assertDropshipPurchasable(env, dsSvc).catch(e => { console.error('[dropship] finalize check failed (paid anyway — flagged):', e.message); return null; });
            const sp = live ? live.sp : (dsSvc && dsSvc.supplierProductId ? await fsGet(env, `supplier_products/${dsSvc.supplierProductId}`) : null);
            if (sp) dsInfo = { sp, svc: dsSvc, flagged: !live };
        }

        const escrowAlready = !!(await fsGet(env, `escrow/${orderId}`));
        if (!escrowAlready) await fsCreate(env, 'escrow', {
            orderId, buyerId: pending.uid, sellerId: item.sellerId, amount: Number((item.price + shipOnline).toFixed(2)),
            status: 'held', paymentId: String(paymentId), method, currency: pending.currency,
            createdAt: new Date(),
            ...(dsInfo ? { supplierId: dsInfo.sp.supplierId, supplierAmount: Number(dsInfo.sp.wholesalePrice) || 0 } : {}),
        }, orderId);

        if (dsInfo && !escrowAlready) {
            const ordDoc = await fsGet(env, `orders/${orderId}`).catch(() => null);
            await fsCreate(env, 'dropship_orders', {
                orderId, supplierId: dsInfo.sp.supplierId, resellerId: item.sellerId, buyerId: pending.uid,
                supplierProductId: dsInfo.sp.id, serviceId: item.serviceId, title: item.title,
                image: item.image || '', unitCost: Number(dsInfo.sp.wholesalePrice) || 0, sellingPrice: item.price, quantity: 1,
                shippingInfo: (ordDoc && ordDoc.shippingInfo) || null, selectedFields: (ordDoc && ordDoc.selectedFields) || null,
                status: 'processing', createdAt: new Date(),
                ...(dsInfo.flagged ? { needsAttention: true } : {}),
            }, orderId);
            await fsSet(env, `orders/${orderId}`, { dropship: true, supplierId: dsInfo.sp.supplierId, supplierName: dsInfo.sp.supplierName || '' }, true);
            // stock: decrement the supplier's real stock and mirror it to every reseller listing (best effort, like the existing stockLimit logic)
            const newStock = Math.max(0, (Number(dsInfo.sp.stock) || 0) - 1);
            await fsSet(env, `supplier_products/${dsInfo.sp.id}`, { stock: newStock, soldCount: (Number(dsInfo.sp.soldCount) || 0) + 1 }, true);
            try {
                const dsCfg = await getDropshipSettings(env);
                await syncListings(env, dsInfo.sp.id, { ...dsInfo.sp, stock: newStock }, dsCfg, (uid, title, message, extra) =>
                    fsCreate(env, 'notifications', { userId: uid, type: 'dropship', title, message, read: false, createdAt: new Date(), ...extra }).catch(() => {}));
            } catch (e) { console.error('[dropship] listing sync failed:', e.message); }
            await fsCreate(env, 'notifications', {
                userId: dsInfo.sp.supplierId, type: 'dropship_order', title: '📦 طلب جديد للشحن',
                message: `اشحن "${item.title}" للمشتري وسجّل رقم التتبع من تبويب الدروبشيبنج.`, orderId, read: false, createdAt: new Date(),
            });
        }

        // ⚠️ ADDED: decrement stock for a stock-limited product. Best-effort,
        // not a transaction — under a genuine race between two simultaneous
        // last-unit buyers the count could briefly go negative by one; given
        // the low concurrency expected here, that tradeoff is accepted rather
        // than adding transaction complexity for it. Auto-deactivates the
        // listing once stock hits zero so it stops appearing as purchasable.
        if (stockLimitedSvc && !escrowAlready) {
            const newStock = Math.max(0, (stockLimitedSvc.stockLimit || 0) - 1);
            const stockUpdate = { stockLimit: newStock };
            if (newStock === 0) stockUpdate.active = false;
            await fsSet(env, `services/${item.serviceId}`, stockUpdate, true);
        }

        if (item.sellerId) {
            await fsCreate(env, 'notifications', {
                userId: item.sellerId, type: 'payment_confirmed', title: '💰 تم الدفع!',
                message: productDelivery ? `تم بيع منتج تلقائيًا: ${item.title}` : `المشتري دفع طلب: ${item.title}`,
                orderId, read: false, createdAt: new Date(),
            });
        }
        await fsCreate(env, 'notifications', {
            userId: pending.uid, type: productDelivery ? 'product_delivered' : 'payment_confirmed',
            title: productDelivery ? '📦 منتجك جاهز!' : '✅ تم الدفع',
            message: productDelivery ? `منتجك "${item.title}" جاهز للتحميل الآن` : `تم دفع طلب: ${item.title}`,
            orderId, read: false, createdAt: new Date(),
        });

        await recordCouponUses(env, pendingId, pending.uid, pending.discount && pending.discount.applied);
        await fsSet(env, `pending_payments/${pendingId}`, { status: 'processed', paymentId: String(paymentId), processedAt: new Date(), orderIds: [orderId] }, true);
        return { ok: true, orderIds: [orderId] };
    }

    const orderIds = [];
    for (const [idx, item] of pending.items.entries()) {
        // Deterministic id (was random) → a retried/duplicate finalize can never
        // mint a second order for the same paid line item.
        const orderId = `${pendingId}_${idx}`;
        if (await fsGet(env, `orders/${orderId}`)) {
            // A previous attempt may have crashed AFTER creating the order but BEFORE creating its escrow.
            // Skipping blindly would leave the buyer's money paid-but-unreachable (seller never gets paid,
            // buyer can't release/refund). Create the missing escrow now (idempotent: fixed id = orderId).
            if (!(await fsGet(env, `escrow/${orderId}`))) {
                await fsCreate(env, 'escrow', {
                    orderId, buyerId: pending.uid, sellerId: item.sellerId, amount: item.price,
                    status: 'held', paymentId: String(paymentId), method, currency: pending.currency,
                    createdAt: new Date(),
                }, orderId);
            }
            orderIds.push(orderId); continue;
        }

        // ⚠️ ADDED: cart checkout used to always create orders at
        // 'payment_held' and wait for the seller to manually deliver — but a
        // cart item can be a listingType:'product' just as easily as the
        // single-item "buy now" flow (resolveOrderItems doesn't distinguish).
        // Without this, a product bought through the cart would NOT
        // auto-deliver, unlike the exact same product bought via "buy now" —
        // an inconsistency, not a deliberate difference. Mirrors the
        // existing_order branch above exactly.
        let productDelivery = null;
        let stockLimitedSvc = null;
        try {
            const svc = await fsGet(env, `services/${item.serviceId}`);
            if (svc && svc.listingType === 'product' && svc.digitalDelivery) {
                productDelivery = svc.digitalDelivery;
                if (svc.stockLimit != null) stockLimitedSvc = svc;
            }
        } catch (_) { /* fall back to the normal service flow below */ }

        await fsCreate(env, 'orders', {
            serviceId: item.serviceId, serviceTitle: item.title, image: item.image,
            price: item.price, deliveryDays: item.deliveryDays,
            buyerId: pending.uid, sellerId: item.sellerId, sellerName: item.sellerName,
            status: productDelivery ? 'delivered' : 'payment_held',
            paymentMethod: method, paymentId: String(paymentId),
            merchantOrderId: pendingId,
            currency: pending.currency, escrowHeld: true, escrowAmount: item.price, ...discountFields(item, pending),
            chatEnabled: true, filesEnabled: true, buyerFiles: [],
            deliveryDeadline: new Date(Date.now() + (item.deliveryDays || 3) * 86400000).toISOString(),
            createdAt: new Date(), updatedAt: new Date(),
            ...(productDelivery ? {
                listingType: 'product', deliveredAt: new Date(), autoDelivered: true,
                digitalDelivery: productDelivery,
            } : {}),
        }, orderId);

        await fsCreate(env, 'escrow', {
            orderId, buyerId: pending.uid, sellerId: item.sellerId, amount: item.price,
            status: 'held', paymentId: String(paymentId), method, currency: pending.currency,
            createdAt: new Date(),
        }, orderId);

        if (stockLimitedSvc) {
            const newStock = Math.max(0, (stockLimitedSvc.stockLimit || 0) - 1);
            const stockUpdate = { stockLimit: newStock };
            if (newStock === 0) stockUpdate.active = false;
            await fsSet(env, `services/${item.serviceId}`, stockUpdate, true);
        }

        if (item.sellerId) {
            await fsCreate(env, 'notifications', {
                userId: item.sellerId, type: 'new_order',
                title: productDelivery ? '💰 تم بيع منتج!' : '🛒 طلب جديد!',
                message: productDelivery ? `تم بيع منتج تلقائيًا: ${item.title}` : `طلب خدمة: ${item.title}`,
                orderId, serviceId: item.serviceId,
                read: false, createdAt: new Date(),
            });
        }
        if (productDelivery) {
            await fsCreate(env, 'notifications', {
                userId: pending.uid, type: 'product_delivered', title: '📦 منتجك جاهز!',
                message: `منتجك "${item.title}" جاهز للتحميل الآن`,
                orderId, read: false, createdAt: new Date(),
            });
        }
        orderIds.push(orderId);
    }

    await recordCouponUses(env, pendingId, pending.uid, pending.discount && pending.discount.applied);
    await fsSet(env, `pending_payments/${pendingId}`, {
        status: 'processed', paymentId: String(paymentId), processedAt: new Date(), orderIds,
    }, true);

    return { ok: true, orderIds };
}

// ── Fawaterak (the ONLY payment gateway) ──────────────────────────────────────
// Price is validated server-side (resolvePaymentTarget). Order is only ever
// marked "paid" once functions/api/fawaterak-webhook.js verifies the payment
// signature server-to-server — see that file for the HMAC check.
async function handleFawaterak(body, env, CORS, auth) {
    {   // old escrow system switched off by the admin → no NEW online escrow payments (server-side, not just hidden buttons)
        const _cfg = await getPlatformConfig(env);
        if (!escrowFromSettings(_cfg)) return json(403, CORS, { error: 'الدفع بنظام حجز الفلوس متوقف حالياً من إدارة الموقع' });
    }
    const { customerData = {} } = body;
    const target = await resolvePaymentTarget(body, env, auth);
    const { total } = target;
    const orderId = genOrderId();
    await fsCreate(env, 'pending_payments', buildPendingPaymentDoc(target, auth, 'EGP', 'fawaterak'), orderId);

    if (!env.FAWATERAK_API_KEY) {
        // ⚠️ CRITICAL SAFETY GATE (found in audit): this used to fall into
        // "demo mode" — marking the order paid and releasing it — on the sole
        // condition that FAWATERAK_API_KEY was unset, with NO way to tell an
        // intentional local test apart from a production deploy that simply
        // forgot to set the env var. A missing key in production would have
        // silently made every purchase on the site free while still creating
        // real paid orders. Demo mode now also requires an explicit
        // ALLOW_SIMULATED_PAYMENTS=true env var — so it stays available for
        // local/staging testing but a bare missing key in production fails
        // loudly instead of quietly giving away the store.
        if (env.ALLOW_SIMULATED_PAYMENTS !== 'true') {
            throw new Error('Payment gateway is not configured (FAWATERAK_API_KEY missing). Refusing to simulate a real charge.');
        }
        const result = await finalizePendingPayment(orderId, env, { paymentId: 'DEMO_' + orderId, method: 'fawaterak' });
        return json(200, CORS, { redirectUrl: `${siteUrl(env)}/?payment_success=true&order_id=${orderId}&method=fawaterak#orders`, simulated: true, orderId, orderIds: result.orderIds });
    }

    const base = env.FAWATERAK_BASE_URL || 'https://app.fawaterk.com';
    const nameParts = String(customerData.name || 'Buyer N/A').trim().split(' ');
    const resp = await apiPost(`${base}/api/v2/createInvoiceLink`, {
        cartTotal: total, currency: 'EGP',
        customer: {
            first_name: nameParts[0] || 'Buyer', last_name: nameParts.slice(1).join(' ') || 'N/A',
            email: customerData.email || '', phone: customerData.phone || '',
        },
        cartItems: [{ name: 'Mall Services Order', price: total, quantity: 1 }],
        payLoad: { orderId },
        redirectionUrls: {
            successUrl: `${siteUrl(env)}/?payment_success=true&order_id=${orderId}&method=fawaterak#orders`,
            failUrl:    `${siteUrl(env)}/?payment_success=false&order_id=${orderId}&method=fawaterak#payment`,
            pendingUrl: `${siteUrl(env)}/?payment_success=pending&order_id=${orderId}&method=fawaterak#orders`,
            webhookUrl: `${siteUrl(env)}/api/fawaterak-webhook`,
        },
        sendEmail: false, sendSMS: false,
    }, { 'Authorization': `Bearer ${env.FAWATERAK_API_KEY}` });

    if (resp.status !== 'success' || !resp.data?.url) {
        throw new Error(resp.message || 'Fawaterak invoice creation failed');
    }

    return json(200, CORS, { redirectUrl: resp.data.url, orderId, invoiceKey: resp.data.invoiceKey, simulated: false });
}

// ── Kashier — ⚠️ SCAFFOLD, NOT VERIFIED ──────────────────────────────────────
// This mirrors handleFawaterak's structure (same resolvePaymentTarget /
// pending_payments / finalizePendingPayment pipeline) so wiring it in is a
// small diff once it's real. The endpoint path, request body shape, and
// response field names below are placeholders — I don't have access to
// Kashier's real API reference (it's behind a merchant login), so guessing
// exact values here would risk the same silent-failure bug we found and
// fixed in ai-generate.js earlier. Before enabling KASHIER_API_KEY:
//   1. Log into the Kashier merchant dashboard → Developer/API docs.
//   2. Replace `base`, the request path, and the request body fields below
//      with what their "create payment"/hosted-checkout docs actually show.
//   3. Confirm the response field that holds the redirect/checkout URL.
//   4. Do the same for functions/api/kashier-webhook.js (signature method +
//      field names — do NOT assume HMAC-SHA256 or any field name below).
// Until then this throws instead of silently no-oping, so a half-wired
// integration fails loudly in testing rather than looking done.
async function handleKashier(body, env, CORS, auth) {
    {   // old escrow system switched off by the admin → no NEW online escrow payments (server-side, not just hidden buttons)
        const _cfg = await getPlatformConfig(env);
        if (!escrowFromSettings(_cfg)) return json(403, CORS, { error: 'الدفع بنظام حجز الفلوس متوقف حالياً من إدارة الموقع' });
    }
    const { customerData = {}, currency = 'EGP' } = body;
    const target = await resolvePaymentTarget(body, env, auth);
    const { total } = target;
    const orderId = genOrderId();
    await fsCreate(env, 'pending_payments', buildPendingPaymentDoc(target, auth, currency, 'kashier'), orderId);

    if (!env.KASHIER_API_KEY) {
        // See the matching gate in handleFawaterak() above — same reasoning.
        if (env.ALLOW_SIMULATED_PAYMENTS !== 'true') {
            throw new Error('Payment gateway is not configured (KASHIER_API_KEY missing). Refusing to simulate a real charge.');
        }
        const result = await finalizePendingPayment(orderId, env, { paymentId: 'DEMO_' + orderId, method: 'kashier' });
        return json(200, CORS, { redirectUrl: `${siteUrl(env)}/?payment_success=true&order_id=${orderId}&method=kashier#orders`, simulated: true, orderId, orderIds: result.orderIds });
    }

    throw new Error(
        'Kashier integration is a scaffold — fill in the real endpoint/body/response ' +
        'fields in handleKashier() (functions/api/payment.js) from your Kashier ' +
        'merchant dashboard docs before enabling KASHIER_API_KEY.'
    );

    // Once real, this will look roughly like:
    // const base = env.KASHIER_BASE_URL || 'https://TODO-confirm-real-host';
    // const resp = await apiPost(`${base}/TODO-real-path`, {
    //     amount: total, currency,
    //     customer: { name: customerData.name || '', email: customerData.email || '', phone: customerData.phone || '' },
    //     merchantOrderId: orderId,
    //     redirectUrl: `${siteUrl(env)}/?payment_success=true&order_id=${orderId}&method=kashier#orders`,
    //     webhookUrl: `${env.SITE_URL || env.ALLOWED_ORIGINS}/api/kashier-webhook`,
    // }, { 'Authorization': `Bearer ${env.KASHIER_API_KEY}` });
    // return json(200, CORS, { redirectUrl: resp.TODO_real_url_field, orderId, simulated: false });
}

// ── Two-tier affiliate commission ─────────────────────────────────────────────
// Pays the referrer a % of the PLATFORM'S OWN FEE (never an extra charge on
// the buyer or seller) — capped at the referred user's first 5 sales/purchases,
// and capped in total so both a referred-buyer + referred-seller payout on the
// same order can never exceed the platform fee actually collected on it.
// Off by default (settings/platform.AFFILIATE_ENABLED) until an admin sets it.
async function _creditAffiliateCommission(env, cfg, platformFee, buyerId, sellerId, orderId) {
    if (!cfg.AFFILIATE_ENABLED) return;
    const pct = Number(cfg.AFFILIATE_COMMISSION_PERCENT) || 0;
    if (pct <= 0 || platformFee <= 0) return;

    let remainingFee = platformFee;
    for (const referredUid of [buyerId, sellerId]) {
        if (!referredUid || remainingFee <= 0) break;
        const referredUser = await fsGet(env, `users/${referredUid}`).catch(() => null);
        if (!referredUser || !referredUser.referredBy) continue;
        if (referredUser.referredBy === referredUid) continue; // can't refer yourself

        const priorCount = Number(referredUser.referralCommissionCount) || 0;
        if (priorCount >= 5) continue; // cap: first 5 sales/purchases only

        const referrerUid = referredUser.referredBy;
        const referrer = await fsGet(env, `users/${referrerUid}`).catch(() => null);
        if (!referrer) continue; // referrer account no longer exists — skip silently

        const commission = Number(Math.min(remainingFee, platformFee * pct / 100).toFixed(2));
        if (commission <= 0) continue;

        await fsCommit(env, [
            writeIncrement(env, `wallets/${referrerUid}`, 'balance', commission),
            writeIncrement(env, `users/${referredUid}`, 'referralCommissionCount', 1),
            writeCreate(env, `transactions/${crypto.randomUUID()}`, {
                userId: referrerUid, type: 'affiliate_commission', amount: commission,
                orderId, referredUserId: referredUid,
                description: 'عمولة برنامج التسويق بالعمولة', status: 'completed', createdAt: new Date(),
            }),
            writeCreate(env, `notifications/${crypto.randomUUID()}`, {
                userId: referrerUid, type: 'affiliate_commission', title: '🎉 عمولة إحالة جديدة!',
                message: `حصلت على ${commission} ج.م من عمولة إحالة`, orderId, read: false, createdAt: new Date(),
            }),
        ]).catch(err => console.error('[Affiliate] commission credit failed:', err.message));

        remainingFee -= commission;
    }
}

// ── Shared: pay the seller out of a held escrow ───────────────────────────────
// Used by a buyer's manual "confirm receipt" (handleReleaseEscrow) and a
// dispute resolved in the seller's favor (handleResolveDispute's pay_seller
// branch) — one guarded path for every way money can leave escrow to a seller.
// (The stale-delivery timeout, handleAutoFlagStaleDeliveries below, does NOT
// use this — it opens a dispute instead of paying automatically.)
// The buyer confirmed receipt and the money went out → the order can no longer be returned. A return request that was
// still waiting for the seller is closed so nobody approves a refund that can't be paid from escrow any more.
async function _closePendingReturns(env, orderId) {
    try {
        const rows = await fsQuery(env, { from: [{ collectionId: 'returns' }], where: { compositeFilter: { op: 'AND', filters: [
            { fieldFilter: { field: { fieldPath: 'orderId' }, op: 'EQUAL', value: { stringValue: orderId } } },
            { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'pending' } } } ] } }, limit: 20 });
        for (const r of rows) {
            await fsSet(env, `returns/${r.id}`, { status: 'rejected', autoClosed: true, sellerNote: 'تم إغلاق الطلب تلقائياً: العميل أكّد الاستلام وتم تحويل المبلغ', updatedAt: new Date(), resolvedAt: new Date() }, true);
        }
    } catch (e) { console.error('[payment] closing pending returns failed:', e.message); }
}

async function _releaseEscrowToSeller(env, orderId, order, escrow, cfg, buildNotice) {
    const dsCfg = escrow.supplierId ? await getDropshipSettings(env) : null;
    const { platformFee, sellerAmount, supplierAmount } = computeSplit(escrow, cfg, dsCfg, sellerFee);
    const { title, message, description } = buildNotice(sellerAmount);
    const txId = crypto.randomUUID();

    await fsCommit(env, [
        ...(supplierAmount > 0 ? [
            writeIncrement(env, `wallets/${escrow.supplierId}`, 'balance', supplierAmount),
            writeCreate(env, `transactions/${crypto.randomUUID()}`, {
                userId: escrow.supplierId, type: 'earning', amount: supplierAmount, platformFee: 0, orderId,
                description: 'سعر الجملة — طلب دروبشيبنج مكتمل', status: 'completed', createdAt: new Date(),
            }),
            writeCreate(env, `notifications/${crypto.randomUUID()}`, {
                userId: escrow.supplierId, type: 'payment_received', title: '💰 وصلك سعر الجملة',
                message: `تم تحويل ${supplierAmount} لمحفظتك`, orderId, read: false, createdAt: new Date(),
            }),
            writeUpdate(env, `dropship_orders/${orderId}`, { status: 'completed', completedAt: new Date() }),
        ] : []),
        writeIncrement(env, `wallets/${escrow.sellerId}`, 'balance', sellerAmount),
        writeUpdate(env, `escrow/${orderId}`, { status: 'released', releasedAt: new Date() }, { updateTime: escrow._updateTime }),
        writeUpdate(env, `orders/${orderId}`, { status: 'completed', completedAt: new Date(), escrowReleased: true, updatedAt: new Date() }),
        writeCreate(env, `transactions/${txId}`, {
            userId: escrow.sellerId, type: 'earning', amount: sellerAmount, platformFee, orderId,
            description, status: 'completed', createdAt: new Date(),
        }),
        writeCreate(env, `notifications/${crypto.randomUUID()}`, {
            userId: escrow.sellerId, type: 'payment_received', title, message, orderId, read: false, createdAt: new Date(),
        }),
    ]);

    await _creditAffiliateCommission(env, cfg, platformFee, order.buyerId, escrow.sellerId, orderId);
    await _closePendingReturns(env, orderId);
    return { sellerAmount, platformFee, supplierAmount };
}

async function handleReleaseEscrow(body, env, CORS, auth) {
    const orderId = safeId(body.orderId);
    if (!orderId) return json(400, CORS, { error: 'orderId مطلوب' });

    const order = await fsGet(env, `orders/${orderId}`);
    if (!order) return json(404, CORS, { error: 'الطلب غير موجود' });

    const user = await fsGet(env, `users/${auth.uid}`);
    const isAdmin = user && user.role === 'admin';
    if (order.buyerId !== auth.uid && !isAdmin) return json(403, CORS, { error: 'غير مصرح لك بتأكيد استلام هذا الطلب' });

    const escrow = await fsGet(env, `escrow/${orderId}`);
    if (!escrow || escrow.status !== 'held') {
        return json(409, CORS, { error: 'تم تحويل هذه الأموال بالفعل أو لا يوجد ضمان لهذا الطلب' });
    }

    const cfg = await getPlatformConfig(env);
    const { sellerAmount, platformFee, supplierAmount } = await _releaseEscrowToSeller(env, orderId, order, escrow, cfg, (amount) => ({
        title: 'تم استلام الأموال!',
        message: `تم تحويل ${amount} لمحفظتك`,
        description: 'أرباح من طلب مكتمل',
    }));

    return json(200, CORS, { success: true, sellerAmount, platformFee, supplierAmount });
}

// ── Auto-flag stale deliveries → opens a DISPUTE, does NOT auto-pay ──────────
// ⚠️ CHANGED (per Ahmed's feedback): this used to auto-*release* the money to
// the seller after AUTO_DISPUTE_DAYS of silence. That's wrong for anything
// that isn't instant — e.g. a physical product can still legitimately be in
// transit to the buyer past the deadline, so silently paying the seller out
// could pay for something the buyer never actually received. Now it opens a
// system-raised DISPUTE for admin review instead — the seller still gets a
// guaranteed outcome (it doesn't sit forever), but a human decides refund vs.
// pay instead of the clock deciding "pay" by default. See js/order-workspace.js
// for the matching banner text change. A dispute already open (by either
// party) freezes the escrow and takes the order out of this query, so this
// never fires twice on the same order.
async function handleAutoFlagStaleDeliveries(env, CORS) {
    const AUTO_DISPUTE_DAYS = 7; // keep in sync with js/constants.js AUTO_DISPUTE_DAYS
    const cutoff = new Date(Date.now() - AUTO_DISPUTE_DAYS * 24 * 60 * 60 * 1000);

    const staleOrders = await fsQuery(env, {
        from: [{ collectionId: 'orders' }],
        where: {
            compositeFilter: {
                op: 'AND',
                filters: [
                    { fieldFilter: { field: { fieldPath: 'status' },     op: 'EQUAL',        value: { stringValue: 'delivered' } } },
                    { fieldFilter: { field: { fieldPath: 'deliveredAt' }, op: 'LESS_THAN_OR_EQUAL', value: { timestampValue: cutoff.toISOString() } } },
                ],
            },
        },
        limit: 200,
    });

    const results = [];
    for (const order of staleOrders) {
        try {
            const escrow = await fsGet(env, `escrow/${order.id}`);
            // Skip anything not cleanly "still held" — a dispute already froze it,
            // or it was released/refunded through some other path in the meantime.
            if (!escrow || escrow.status !== 'held') continue;

            const disputeId = crypto.randomUUID();
            await fsCommit(env, [
                writeCreate(env, `disputes/${disputeId}`, {
                    orderId: order.id,
                    buyerId: order.buyerId || null, sellerId: escrow.sellerId || null,
                    raisedBy: 'system', raisedByName: 'نظام تلقائي', raisedByRole: 'system',
                    reason: `لم يتفاعل العميل خلال ${AUTO_DISPUTE_DAYS} أيام من التسليم — تم فتح النزاع تلقائيًا للمراجعة بدل تحويل المبلغ مباشرة (فقد يكون المنتج لا يزال في الطريق للعميل).`,
                    status: 'open', adminNotes: '', resolution: null,
                    createdAt: new Date(), updatedAt: new Date(),
                }),
                writeUpdate(env, `escrow/${order.id}`, { status: 'frozen', frozenAt: new Date() }, { updateTime: escrow._updateTime }),
                writeUpdate(env, `orders/${order.id}`, { status: 'disputed', updatedAt: new Date() }),
                writeCreate(env, `notifications/${crypto.randomUUID()}`, {
                    userId: order.buyerId, type: 'auto_disputed', title: '⚠️ تم فتح نزاع تلقائي على طلبك',
                    message: `مضى ${AUTO_DISPUTE_DAYS} أيام على التسليم بدون رد منك، فتم تحويل الطلب لمراجعة الإدارة. لو استلمت الخدمة بالفعل، أكّد الاستلام في أقرب وقت.`,
                    orderId: order.id, read: false, createdAt: new Date(),
                }),
                writeCreate(env, `notifications/${crypto.randomUUID()}`, {
                    userId: escrow.sellerId, type: 'auto_disputed', title: '⚠️ تم فتح نزاع تلقائي على طلبك',
                    message: `العميل لم يتفاعل خلال ${AUTO_DISPUTE_DAYS} أيام من التسليم، فتم تحويل الطلب لمراجعة الإدارة بدل غلقه تلقائيًا.`,
                    orderId: order.id, read: false, createdAt: new Date(),
                }),
            ]);
            results.push({ orderId: order.id, disputeId });
        } catch (err) {
            console.error('[autoFlagStaleDeliveries] failed for order', order.id, err.message);
        }
    }

    return json(200, CORS, { success: true, flagged: results.length, orders: results });
}

// ── Admin: resolve a dispute (refund the buyer OR pay the seller) ────────────
// ⚠️ FIXED: this used to be js/escrow.js EscrowManager.resolveDispute() writing
// directly from the admin's browser via a Firestore batch — with NO check that
// the escrow hadn't already been resolved (no double-payout guard, unlike
// handleReleaseEscrow above), no transaction record, no affiliate commission,
// and a fee computed client-side while the server's calcFee() didn't match it
// (calcFee() is now tier-aware too, so this is no longer a divergence — see
// the fix note above getPlatformConfig()/calcFee()). Moved server-side so it
// goes through the exact same guarded path as a normal escrow release.
async function handleResolveDispute(body, env, CORS, auth) {
    const { resolution } = body;
    const disputeId = safeId(body.disputeId), orderId = safeId(body.orderId);
    if (!disputeId || !orderId) return json(400, CORS, { error: 'disputeId و orderId مطلوبين' });
    if (!['refund_buyer', 'refund_minus_shipping', 'pay_seller'].includes(resolution)) {
        return json(400, CORS, { error: 'resolution لازم يكون refund_buyer أو refund_minus_shipping أو pay_seller' });
    }

    const user = await fsGet(env, `users/${auth.uid}`);
    if (!user || user.role !== 'admin') return json(403, CORS, { error: 'غير مصرح لك بحل النزاعات' });

    const dispute = await fsGet(env, `disputes/${disputeId}`);
    if (!dispute) return json(404, CORS, { error: 'النزاع غير موجود' });
    if (dispute.status !== 'open') return json(409, CORS, { error: 'تم حل هذا النزاع بالفعل' });
    // The dispute and the escrow being moved must belong to the SAME order.
    if (dispute.orderId !== orderId) return json(400, CORS, { error: 'النزاع ده مش تابع للطلب ده' });

    const escrow = await fsGet(env, `escrow/${orderId}`);
    if (!escrow || (escrow.status !== 'frozen' && escrow.status !== 'held')) {
        return json(409, CORS, { error: 'لا يوجد ضمان قابل للحل لهذا الطلب (اتحل قبل كده أو مفيش ضمان أصلاً)' });
    }

    const disputeWrites = [
        writeUpdate(env, `disputes/${disputeId}`, {
            status: 'resolved', resolution, resolvedAt: new Date(), resolvedBy: auth.uid,
        }, { updateTime: dispute._updateTime }),
    ];

    let responsePayload;
    const dcfg = await getDisputeCfg(env);

    if (resolution === 'refund_minus_shipping') {
        // Buyer at fault (changed mind / no real defect): the buyer gets the money back minus the shipping cost,
        // and the shipping amount goes to whoever shipped (the supplier on dropship orders, otherwise the seller).
        const fee = Math.min(Number(dispute.shippingDeduction) || dcfg.RETURN_SHIPPING_FEE, Number(escrow.amount) || 0);
        const refund = Number(((Number(escrow.amount) || 0) - fee).toFixed(2));
        const shipperId = escrow.supplierId || escrow.sellerId;
        disputeWrites[0] = writeUpdate(env, `disputes/${disputeId}`, {
            status: 'resolved', resolution, resolvedAt: new Date(), resolvedBy: auth.uid,
            shippingCharged: fee, refundedAmount: refund, faultParty: 'buyer',
        }, { updateTime: dispute._updateTime });
        await fsCommit(env, [
            ...disputeWrites,
            ...(refund > 0 ? [writeIncrement(env, `wallets/${escrow.buyerId}`, 'balance', refund)] : []),
            ...(fee > 0 && shipperId ? [
                writeIncrement(env, `wallets/${shipperId}`, 'balance', fee),
                writeCreate(env, `transactions/${crypto.randomUUID()}`, { userId: shipperId, type: 'earning', amount: fee, platformFee: 0, orderId,
                    description: 'تعويض مصاريف الشحن — مرتجع الخطأ فيه على المشتري', status: 'completed', createdAt: new Date() }),
            ] : []),
            writeUpdate(env, `escrow/${orderId}`, { status: 'refunded', resolvedAt: new Date() }, { updateTime: escrow._updateTime }),
            writeUpdate(env, `orders/${orderId}`, { status: 'refunded', updatedAt: new Date() }),
            writeCreate(env, `transactions/${crypto.randomUUID()}`, {
                userId: escrow.buyerId, type: 'refund', amount: refund, orderId,
                description: `استرداد بعد حل نزاع (بعد خصم الشحن ${fee})`, status: 'completed', createdAt: new Date(),
            }),
            writeCreate(env, `notifications/${crypto.randomUUID()}`, {
                userId: escrow.buyerId, type: 'dispute_resolved', title: '↩️ تم استرداد جزء من أموالك',
                message: `تم استرداد ${refund} بعد خصم مصاريف الشحن (${fee}) لأن الخطأ على المشتري`, orderId, read: false, createdAt: new Date(),
            }),
            writeCreate(env, `notifications/${crypto.randomUUID()}`, {
                userId: escrow.sellerId, type: 'dispute_resolved', title: '✅ تم حل النزاع',
                message: `المنتج رجع والمشتري اتحمّل مصاريف الشحن (${fee})`, orderId, read: false, createdAt: new Date(),
            }),
        ]);
        await recordFault(env, dcfg, { outcome: 'buyer_fault', buyerId: escrow.buyerId, sellerId: escrow.sellerId });
        responsePayload = { refundedAmount: refund, shippingCharged: fee };
    } else if (resolution === 'refund_buyer') {
        const txId = crypto.randomUUID();
        const refundAmt = escrow.amount;
        await fsCommit(env, [
            ...disputeWrites,
            writeIncrement(env, `wallets/${escrow.buyerId}`, 'balance', refundAmt),
            writeUpdate(env, `escrow/${orderId}`, { status: 'refunded', resolvedAt: new Date() }, { updateTime: escrow._updateTime }),
            writeUpdate(env, `orders/${orderId}`, { status: 'refunded', updatedAt: new Date() }),
            writeCreate(env, `transactions/${txId}`, {
                userId: escrow.buyerId, type: 'refund', amount: refundAmt, orderId,
                description: 'استرداد بعد حل نزاع', status: 'completed', createdAt: new Date(),
            }),
            writeCreate(env, `notifications/${crypto.randomUUID()}`, {
                userId: escrow.buyerId, type: 'dispute_resolved', title: '↩️ تم استرداد أموالك',
                message: `تم حل النزاع لصالحك واسترداد ${refundAmt}`, orderId, read: false, createdAt: new Date(),
            }),
        ]);
        await recordFault(env, dcfg, { outcome: 'seller_fault', buyerId: escrow.buyerId, sellerId: escrow.sellerId });
        responsePayload = { refundedAmount: refundAmt };
    } else {
        const cfg = await getPlatformConfig(env);
        const dsCfg = escrow.supplierId ? await getDropshipSettings(env) : null;
        const { platformFee, sellerAmount, supplierAmount } = computeSplit(escrow, cfg, dsCfg, sellerFee);
        const txId = crypto.randomUUID();
        await fsCommit(env, [
            ...disputeWrites,
            ...(supplierAmount > 0 ? [
                writeIncrement(env, `wallets/${escrow.supplierId}`, 'balance', supplierAmount),
                writeCreate(env, `transactions/${crypto.randomUUID()}`, {
                    userId: escrow.supplierId, type: 'earning', amount: supplierAmount, platformFee: 0, orderId,
                    description: 'سعر الجملة بعد حل نزاع', status: 'completed', createdAt: new Date(),
                }),
                writeUpdate(env, `dropship_orders/${orderId}`, { status: 'completed', completedAt: new Date() }),
            ] : []),
            writeIncrement(env, `wallets/${escrow.sellerId}`, 'balance', sellerAmount),
            writeUpdate(env, `escrow/${orderId}`, { status: 'released', resolvedAt: new Date() }, { updateTime: escrow._updateTime }),
            writeUpdate(env, `orders/${orderId}`, { status: 'completed', completedAt: new Date(), escrowReleased: true, updatedAt: new Date() }),
            writeCreate(env, `transactions/${txId}`, {
                userId: escrow.sellerId, type: 'earning', amount: sellerAmount, platformFee, orderId,
                description: 'أرباح بعد حل نزاع', status: 'completed', createdAt: new Date(),
            }),
            writeCreate(env, `notifications/${crypto.randomUUID()}`, {
                userId: escrow.sellerId, type: 'dispute_resolved', title: '✅ تم حل النزاع لصالحك',
                message: `تم تحويل ${sellerAmount} لمحفظتك`, orderId, read: false, createdAt: new Date(),
            }),
        ]);
        await _creditAffiliateCommission(env, cfg, platformFee, escrow.buyerId, escrow.sellerId, orderId);
        // the buyer's claim was not upheld → counts against the buyer (only for non-receipt reports)
        if (dispute.type === 'non_receipt') await recordFault(env, dcfg, { outcome: 'buyer_fault', buyerId: escrow.buyerId, sellerId: escrow.sellerId });
        responsePayload = { sellerAmount, platformFee, supplierAmount };
    }

    return json(200, CORS, { success: true, resolution, ...responsePayload });
}

// ── Request a withdrawal (seller cash-out request, reviewed by admin manually
//    — this is NOT a payment gateway, it just records a request). ────────────
async function handleRequestWithdrawal(body, env, CORS, auth) {
    const { amount, method, accountInfo } = body;
    const amt = Number(amount);
    if (!amt || amt <= 0) return json(400, CORS, { error: 'مبلغ غير صالح' });

    const cfg = await getPlatformConfig(env);
    const minW = cfg.MIN_WITHDRAWAL || 0;
    if (minW && amt < minW) return json(400, CORS, { error: `أقل مبلغ للسحب هو ${minW}` });

    const wallet = await fsGet(env, `wallets/${auth.uid}`);
    const balance = Number(wallet && wallet.balance) || 0;
    if (amt > balance) return json(400, CORS, { error: 'رصيدك غير كافٍ لهذا المبلغ' });
    if (!wallet || !wallet._updateTime) return json(400, CORS, { error: 'المحفظة غير موجودة' });

    // ⚠️ ADDED: net amount after the payout provider's transfer fee (e.g.
    // Kashier's cost to move money out), separate from the platform commission
    // already deducted when the order completed. `amt` still leaves the
    // seller's earned balance in full — feeAmount/netAmount are just recorded
    // so both the seller and the admin see exactly what will actually arrive,
    // instead of the fee being an invisible surprise at payout time.
    const feePercent = Number(cfg.WITHDRAWAL_FEE_PERCENT) || 0;
    const feeAmount  = Number((amt * feePercent / 100).toFixed(2));
    const netAmount  = Number((amt - feeAmount).toFixed(2));

    const user = await fsGet(env, `users/${auth.uid}`);
    const reqId = crypto.randomUUID();

    await fsCommit(env, [
        // ⚠️ FIXED (race): balance was read above and debited here with no
        // guard — two simultaneous requests could both pass the `amt > balance`
        // check and overdraw the wallet. The precondition makes the second
        // commit fail if the wallet changed since it was read.
        writeIncrement(env, `wallets/${auth.uid}`, 'balance', -amt, { updateTime: wallet._updateTime }),
        writeCreate(env, `withdrawals/${reqId}`, {
            userId: auth.uid, userName: (user && (user.name || user.displayName)) || '', userEmail: (user && user.email) || auth.email || '',
            amount: amt, feePercent, feeAmount, netAmount,
            method: method || 'bank', accountInfo: String(accountInfo || '').slice(0, 300),
            status: 'pending', createdAt: new Date(),
        }),
    ]);

    return json(200, CORS, { success: true, requestId: reqId, netAmount, feeAmount, newBalance: Number((balance - amt).toFixed(2)) });
}

// ── Check Which Keys Are Configured (no secrets returned) ────────────────────
async function handleCheckKeys(env, CORS) {
    const out = {
        fawaterak_configured: !!env.FAWATERAK_API_KEY,
        firebase_admin_configured: !!(env.FIREBASE_SERVICE_ACCOUNT && env.FIREBASE_PROJECT_ID),
        firebase_project_id: env.FIREBASE_PROJECT_ID || null,
    };
    // Try to actually reach Firestore with the service account so a
    // misconfigured/expired key or wrong project ID shows up here instead of
    // as a confusing "order not found" on a real payment attempt.
    if (out.firebase_admin_configured) {
        try {
            await getAccessToken(env);
            out.firebase_auth_ok = true;
            try {
                await fsGet(env, 'settings/platform');
                out.firestore_reachable = true;
            } catch (e) {
                out.firestore_reachable = false;
                out.firestore_error = e.message;
            }
        } catch (e) {
            out.firebase_auth_ok = false;
            out.firebase_auth_error = e.message;
        }
    }
    return json(200, CORS, out);
}

export { finalizePendingPayment, hmacHex, timingSafeEqual };
