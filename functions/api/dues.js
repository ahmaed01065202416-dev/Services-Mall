/**
 * ============================================================================
 * functions/api/dues.js — Route: POST /api/dues
 * ============================================================================
 * Direct-sale commission ("dues") system. The customer pays the merchant directly; the platform books a
 * commission per order, holds NEW orders (hidden from the merchant) once the unpaid commission reaches the
 * admin's limit, and releases them when the admin approves the merchant's payment proof.
 *
 *   buyer:     registerOrder   (called right after the buyer creates an order)
 *              orderPayInfo    (how to pay the merchant directly)
 *              orderPayPage · submitOrderProof · orderProof     (the payment page + the payment-proof screenshot; owner: reviewOrderProof)
 *   seller:    myDues · submitProof · savePayInfo · payOnline · checkOnline · payLink   (payOnline = automatic payment through the owner's hub)
 *   admin:     adminOverview · reviewProof · adminZero · adminSetLimit · adminSetCommission · adminFindSeller · adminPayLink
 *
 * ALL writes use the service account. Orders are "held" by blanking `sellerId` (the merchant's queries
 * `where sellerId == uid` then cannot return them; clients cannot write sellerId — see firestore.rules) and keeping
 * the real owner in `heldSellerId` until release.
 * ============================================================================
 */
import { verifyIdToken, fsGet, fsCreate, fsSet, fsQuery, fsCommit, writeUpdate, writeCreate } from '../_shared/gcp.js';
import { planGrant } from '../_shared/affiliate.js';
import { isEscrowOn } from '../_shared/escrow-flag.js';
import { pushNow } from './push.js';
import { normalizeConfig, normalizeMethods, kindOf, commissionFor, overrideOf, launchOfferActive, limitFor, isBlocked, applyPayment, isImageData, nextDirectStatus, METHOD_KEYS,
    PAY_TIMINGS, payTimingOf, depositPercentOf, hasElectronicPay, orderPayAmounts, isProofImage, PROOF_BLOCKED_STATUSES, clampQty } from '../_shared/dues.js';
import { PAY_TTL_MS, normalizePhone, verifyRemote } from '../_shared/dues-online.js';
import { decrementStockLimit } from '../_shared/stock.js';

const json = (status, headers, obj) => new Response(JSON.stringify(obj), { status, headers });
const safeId = v => { const s = String(v == null ? '' : v); return /^[A-Za-z0-9_\-]{1,128}$/.test(s) ? s : null; };
const r2 = n => Number(Number(n).toFixed(2));
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const err = (status, message) => { const e = new Error(message); e.status = status; return e; };
const toMs = v => (v && v.toMillis ? v.toMillis() : (v instanceof Date ? v.getTime() : (Date.parse(v) || 0)));
const docName = (env, path) => `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`;
const publicPayInfo = i => ({ vodafone: (i && i.vodafone) || '', instapay: (i && i.instapay) || '', bank: (i && i.bank) || '', fawry: (i && i.fawry) || '', note: (i && i.note) || '',
    // how the owner collects the money: cash to the courier / shipping company, cash to the provider in person, or his own wording
    cashDelivery: !!(i && i.cashDelivery), cashInPerson: !!(i && i.cashInPerson), cashText: (i && i.cashText) || '', escrowOptIn: !!(i && i.escrowOptIn),
    // when the buyer pays: 'cod' (cash on delivery / in person) · 'advance' (full, now) · 'deposit' (a percentage now)
    payTiming: payTimingOf(i), depositPercent: depositPercentOf(i) });
// Adds what the buyer's screen needs to word the message correctly (product vs service) and to decide whether the
// guarantor (escrow) may be mentioned: only when the platform shows it AND the owner opted in AND he is not collecting cash.
const decoratePay = (info, kind, cfg) => {
    // What the BUYER sees follows the owner's payment timing: the cash lines only exist for 'cod'; every other timing shows the payment page.
    const cod = info.payTiming === 'cod';
    const eff = { ...info, cashDelivery: cod && !!info.cashDelivery, cashInPerson: cod && !!info.cashInPerson };
    return { ...eff, kind: kind === 'product' || kind === 'products' ? 'product' : 'service',
        needsPayment: !cod && hasElectronicPay(info),
        escrowActive: !!(cfg && cfg.ESCROW_BADGE_VISIBLE && eff.escrowOptIn && !eff.cashDelivery && !eff.cashInPerson) };
};
const notify = (env, userId, title, message, extra = {}) => {
    const doc = { userId, type: 'dues', title, message, read: false, createdAt: new Date(), ...extra };
    return fsCreate(env, 'notifications', doc)
        .then(r => pushNow(env, userId, { ...doc, id: (r && (r.id || (r.name && String(r.name).split('/').pop()))) || '' }))   // phone push right away (cron sweep = fallback)
        .catch(e => console.warn('[dues] notify failed', e.message));
};


async function isAdminUid(env, uid) {
    if ((env.ADMIN_UIDS || '').split(',').map(s => s.trim()).filter(Boolean).includes(uid)) return true;
    const u = await fsGet(env, `users/${uid}`).catch(() => null);
    return !!(u && u.role === 'admin');
}
async function getCfg(env) {
    const cfg = normalizeConfig(await fsGet(env, 'settings/duesConfig').catch(() => null));
    cfg.ESCROW_BADGE_VISIBLE = await isEscrowOn(env);   // ONE switch: settings/platform.escrow_enabled (the old badge flag is ignored)
    return cfg;
}
async function getMethods(env) { return normalizeMethods(await fsGet(env, 'settings/duesPayMethods').catch(() => null)); }
async function getDues(env, uid) { return (await fsGet(env, `seller_dues/${uid}`).catch(() => null)) || { owed: 0 }; }

// ── buyer: book the commission for a freshly created order ────────────────────────────────────────────
async function registerOrder(env, auth, body) {
    const orderId = safeId(body.orderId);
    if (!orderId) throw err(400, 'رقم الطلب غير صالح');
    const [order, cfg] = await Promise.all([fsGet(env, `orders/${orderId}`), getCfg(env)]);
    if (!order || order.buyerId !== auth.uid) throw err(403, 'الطلب غير موجود');
    const payOf = async (sid, kind) => { const i = sid && await fsGet(env, `seller_pay_info/${sid}`).catch(() => null); return decoratePay(publicPayInfo(i), kind || order.listingType, cfg); };
    if (order.dueRecorded) return { ok: true, mode: order.paymentMode || 'direct', held: !!order.heldForDues, already: true, payInfo: await payOf(order.sellerId || order.heldSellerId) };
    if (!cfg.DUES_ENABLED || cfg.ONLINE_PAYMENT_VISIBLE) return { ok: true, mode: 'online', held: false };

    const svcId = safeId(order.serviceId);
    const svc = svcId ? await fsGet(env, `services/${svcId}`) : null;
    if (!svc || !svc.sellerId) throw err(404, 'الخدمة غير موجودة');
    // External-link (affiliate) listings are never ordered here: the buyer goes to the original store, so no order / commission / dues.
    if (svc.isAffiliate) throw err(400, 'المنتج ده من متجر خارجي — الشراء بيتم من صفحة المتجر الأصلي');
    // Dropshipping needs the supplier payout that only the online/escrow flow performs — keep it on that flow.
    if (svc.dropship) return { ok: true, mode: 'online', held: false };
    const sellerId = svc.sellerId;
    if (sellerId === auth.uid) throw err(400, 'مينفعش تطلب خدمتك أنت');
    if (order.sellerId && order.sellerId !== sellerId) throw err(409, 'تعارض في بيانات الطلب');

    const kind = kindOf(svc);
    // quantity (cart): the order keeps the UNIT price (the rules compare it with the listing); the line total = price × quantity.
    // Capped by the listing's stock; the clamped value is written back to the order below, so it is the one everything else reads.
    const qty = kind === 'product' || svc.listingType === 'product' ? clampQty(order.quantity, svc.stockLimit != null ? svc.stockLimit : null) : 1;
    if (qty < 1) throw err(409, 'نفدت الكمية المتاحة من المنتج ده');
    const base = Math.max(0, Number(svc.price) || 0) * qty;        // the price comes from the listing, never from the browser
    const [dues, payInfo] = await Promise.all([getDues(env, sellerId), payOf(sellerId, svc.listingType)]);
    const commission = commissionFor(cfg, kind, base, overrideOf(dues));   // the merchant's own rate (admin-set) beats the global one
    const limit = limitFor(cfg, dues);
    const owedBefore = Number(dues.owed) || 0;
    const held = isBlocked(owedBefore, limit);               // already over the limit BEFORE this order → hide it
    const blockNow = !dues.blockedSince && isBlocked(owedBefore + commission, limit);

    // ONE atomic commit: ledger row (fixed id = orderId ⇒ a retry is harmless) + the merchant's counters/marker.
    const now = new Date();
    const duesFields = { sellerName: { stringValue: clean(svc.sellerName, 80) }, updatedAt: { timestampValue: now.toISOString() } };
    if (blockNow) duesFields.blockedSince = { timestampValue: now.toISOString() };
    const incs = { owed: commission, totalAccrued: commission, totalSales: base, ordersCount: 1 };
    try {
        await fsCommit(env, [
            writeCreate(env, `dues_orders/${orderId}`, { orderId, sellerId, buyerId: auth.uid, kind, base, quantity: qty, commission, held, status: 'accrued', title: clean(svc.title, 120), createdAt: now }),
            { update: { name: docName(env, `seller_dues/${sellerId}`), fields: duesFields }, updateMask: { fieldPaths: Object.keys(duesFields) },
              updateTransforms: Object.entries(incs).map(([f, n]) => ({ fieldPath: f, increment: Number.isInteger(n) ? { integerValue: String(n) } : { doubleValue: n } })) },
        ]);
    } catch (e) {
        if (/ALREADY_EXISTS|already exists|exists/i.test(e.message)) return { ok: true, mode: 'direct', held, already: true, payInfo };
        throw e;
    }

    // everything below is independent → run together
    const orderPatch = { paymentMode: 'direct', commission, commissionKind: kind, dueRecorded: true, quantity: qty, updatedAt: now };
    if (held) Object.assign(orderPatch, { sellerId: '', heldSellerId: sellerId, heldForDues: true, heldAt: now });
    const after = [fsSet(env, `orders/${orderId}`, orderPatch, true)];
    if (svc.stockLimit != null) {   // stock-limited products: same best-effort decrement the online flow does after payment
        after.push(decrementStockLimit(env, svcId, qty).catch(() => {}));   // atomic: two simultaneous orders can no longer both write the same value
    }
    if (blockNow && !held) {   // this very order pushed the balance to the limit → tell the merchant now (once: blockedSince is set in the same commit)
        after.push(notify(env, sellerId, '⛔ وصلت للحد الأقصى للعمولة', `وصل رصيد العمولة المستحقة إلى ${r2(owedBefore + commission)} جنيه وهو الحد المسموح (${r2(limit)} جنيه). من الآن الطلبات الجديدة بتتحجز لحد ما تسدّد الرسوم وترفع إثبات الدفع من صفحة «المستحقات».`, { orderId }));
    } else if (!held && limit > 0 && owedBefore < limit * 0.8 && owedBefore + commission >= limit * 0.8) {   // crossed 80% of the limit with this order → warn once per crossing
        after.push(notify(env, sellerId, '⚠️ اقتربت من حد العمولة', `رصيد العمولة المستحقة وصل ${r2(owedBefore + commission)} جنيه (80% من الحد ${r2(limit)} جنيه). سدّد من صفحة «المستحقات» عشان طلباتك ما تتحجزش.`));
    }
    if (held) {
        // One reminder every 12h at most, with no order details (the merchant must not see the held orders).
        if (Date.now() - toMs(dues.heldNoticeAt) > 12 * 3600 * 1000) {
            after.push(notify(env, sellerId, '⏸️ طلبات محجوبة لحين سداد المستحقات', `وصل رصيد العمولة المستحقة إلى ${r2(owedBefore)} جنيه. سدّد المستحق وارفع إثبات الدفع من صفحة «المستحقات» وهتتفعّل طلباتك خلال ${cfg.REVIEW_HOURS_TEXT}.`));
            after.push(fsSet(env, `seller_dues/${sellerId}`, { heldNoticeAt: now }, true).catch(() => {}));
        }
        after.push(notify(env, 'ADMIN', '⏸️ طلب محجوب', `تم حجز طلب جديد للتاجر ${clean(svc.sellerName, 60)} لحين سداد المستحقات.`, { orderId }));
    } else {
        after.push(notify(env, sellerId, '🛒 طلب جديد', `طلب جديد على: ${clean(svc.title, 80)}`, { orderId }));
    }
    await Promise.all(after);
    return { ok: true, mode: 'direct', held, commission, payInfo };
}

// Release every held order of a merchant (after an approved payment brought the balance under the limit).
async function releaseHeld(env, sellerId) {
    const rows = await fsQuery(env, { from: [{ collectionId: 'orders' }], where: { compositeFilter: { op: 'AND', filters: [
        { fieldFilter: { field: { fieldPath: 'heldSellerId' }, op: 'EQUAL', value: { stringValue: sellerId } } },
        { fieldFilter: { field: { fieldPath: 'heldForDues' }, op: 'EQUAL', value: { booleanValue: true } } }] } }, limit: 300 });
    for (let i = 0; i < rows.length; i += 50) {
        await fsCommit(env, rows.slice(i, i + 50).map(o => writeUpdate(env, `orders/${o.id}`, { sellerId, heldForDues: false, heldReleasedAt: new Date(), updatedAt: new Date() })));
    }
    // the ledger row keeps its own `held` flag (it feeds the merchant's "held orders" counter) → clear it too, otherwise the counter never drops
    await Promise.all(rows.map(o => fsSet(env, `dues_orders/${o.id}`, { held: false }, true).catch(() => {})));
    for (const o of rows.slice(0, 20)) await notify(env, sellerId, '🛒 طلب جديد', `طلب جديد على: ${clean(o.serviceTitle, 80)}`, { orderId: o.id });
    return rows.length;
}

// ── buyer / seller: how to pay the merchant directly ──────────────────────────────────────────────────
async function savePayInfo(env, auth, body) {
    const f = k => clean(body[k], 120);
    const info = { vodafone: f('vodafone'), instapay: f('instapay'), bank: f('bank'), fawry: f('fawry'), note: clean(body.note, 200),
        cashDelivery: body.cashDelivery === true || body.cashDelivery === 'true', cashInPerson: body.cashInPerson === true || body.cashInPerson === 'true',
        cashText: clean(body.cashText, 200), escrowOptIn: body.escrowOptIn === true || body.escrowOptIn === 'true', updatedAt: new Date() };
    // When the buyer pays. A client that does not send it (old cached page) keeps the old meaning (see payTimingOf).
    if (body.payTiming != null && body.payTiming !== '') {
        if (!PAY_TIMINGS.includes(body.payTiming)) throw err(400, 'موعد الدفع غير صالح');
        info.payTiming = body.payTiming;
        if (info.payTiming === 'cod') {
            if (!info.cashDelivery && !info.cashInPerson) throw err(400, 'اختار: نقدي للمندوب أو نقدي ليك مباشرة');
            info.depositPercent = 0;
        } else {
            if (!hasElectronicPay(info)) throw err(400, 'اكتب رقم دفع واحد على الأقل (فودافون كاش أو إنستا باي أو فوري أو حساب بنكي) عشان العميل يعرف يحوّل');
            info.cashDelivery = false; info.cashInPerson = false;   // advance / deposit = no cash collection at hand-over
            if (info.payTiming === 'deposit') {
                const pct = Math.round(Number(body.depositPercent));
                if (!(pct >= 1 && pct <= 99)) throw err(400, 'اكتب نسبة العربون من 1 لـ 99');
                info.depositPercent = pct;
            } else info.depositPercent = 0;
        }
    }
    await fsSet(env, `seller_pay_info/${auth.uid}`, info, true);
    // Public mirror (no account numbers): lets product/service pages hide the guarantor badge for cash sellers. Server-only writes.
    const cashNow = payTimingOf(info) === 'cod' && (info.cashDelivery || info.cashInPerson);
    await fsSet(env, `seller_pay_public/${auth.uid}`, { cash: !!cashNow, escrow: info.escrowOptIn, updatedAt: new Date() }, true).catch(e => console.warn('[dues] pay mirror failed', e.message));
    return { ok: true };
}
async function orderPayInfo(env, auth, body) {
    const orderId = safeId(body.orderId);
    const order = orderId && await fsGet(env, `orders/${orderId}`);
    if (!order) throw err(404, 'الطلب غير موجود');
    const sellerId = order.sellerId || order.heldSellerId;
    if (order.buyerId !== auth.uid && sellerId !== auth.uid && !(await isAdminUid(env, auth.uid))) throw err(403, 'غير مصرح');
    const info = (await fsGet(env, `seller_pay_info/${sellerId}`).catch(() => null)) || {};
    const cfg = await getCfg(env);
    return { ok: true, info: decoratePay(publicPayInfo(info), order.listingType, cfg), mode: order.paymentMode || 'online' };
}

// ── order payment page: what the buyer sees when he must pay in advance / a deposit, and the proof screenshot ─────────
// Access: the buyer of the order, its owner (never while the order is held for dues) or an admin.
async function loadOrderForPay(env, auth, body) {
    const orderId = safeId(body.orderId);
    const order = orderId && await fsGet(env, `orders/${orderId}`);
    if (!order) throw err(404, 'الطلب غير موجود');
    const sellerId = order.sellerId || order.heldSellerId || '';
    const isBuyer = order.buyerId === auth.uid;
    const isOwner = !!sellerId && sellerId === auth.uid && !order.heldForDues;
    const admin = !isBuyer && !isOwner && await isAdminUid(env, auth.uid);
    if (!isBuyer && !isOwner && !admin) throw err(403, 'غير مصرح');
    return { orderId, order, sellerId, isBuyer, isOwner, admin };
}
// One order → what the payment page needs (price × quantity from the LISTING, online shipping once per order)
async function payLine(env, order, svc) {
    const qty = clampQty(order.quantity);                 // registerOrder already wrote the stock-capped value back
    const unit = Math.max(0, Number(svc ? svc.price : order.price) || 0);
    const physical = order.listingType === 'product' && !(svc ? svc.category === 'digital' : order.category === 'digital');
    const shipMode = (svc ? svc.shippingMode : order.shippingMode) === 'cod' ? 'cod' : 'online';
    const shipOnline = physical && shipMode === 'online' ? Math.max(0, Math.min(2000, Number(svc ? svc.shippingFee : order.shippingFee) || 0)) : 0;
    const img = String(order.image || order.serviceImage || '');
    return { id: String(order.id || ''), title: clean(order.serviceTitle || (svc && svc.title), 140), image: img.length <= 200000 ? img : '', quantity: qty, unit,
        price: Number((unit * qty).toFixed(2)), shipOnline, shipMode, physical, deliveryDays: Number(order.deliveryDays) || 0, status: String(order.status || ''), held: !!order.heldForDues };
}
// The proof document an order points to. `proofRef` lives on the order (server-written, and frozen by the rules) — but never trust it blindly:
// the proof must list this very order, otherwise it is ignored (so nobody can read or overwrite another order's proof).
async function proofOf(env, order, orderId) {
    const ref = order.proofRef || orderId;
    const proof = await fsGet(env, `order_proofs/${ref}`).catch(() => null);
    const ok = proof && (proof.orderId === orderId || (Array.isArray(proof.orderIds) && proof.orderIds.includes(orderId)));
    return { ref, proof: ok ? proof : null };
}
const proofView = proof => proof ? { exists: true, status: proof.status || 'pending', at: toMs(proof.createdAt), reason: clean(proof.reason, 200), method: proof.method || '', ref: proof.ref || '' } : { exists: false };
async function orderPayPage(env, auth, body) {
    const { orderId, order, sellerId, isBuyer, isOwner } = await loadOrderForPay(env, auth, body);
    const svcId = safeId(order.serviceId);
    const [svc, rawInfo, cfg, proof] = await Promise.all([
        svcId ? fsGet(env, `services/${svcId}`).catch(() => null) : null,
        sellerId ? fsGet(env, `seller_pay_info/${sellerId}`).catch(() => null) : null,
        getCfg(env), proofOf(env, order, orderId).then(r => r.proof)]);
    const info = decoratePay(publicPayInfo(rawInfo || {}), order.listingType, cfg);
    const line = await payLine(env, { ...order, id: orderId }, svc);
    const amounts = orderPayAmounts({ price: line.price, shipOnline: line.shipOnline, timing: info.payTiming, depositPercent: info.depositPercent });
    if (!(amounts.payNow > 0)) info.needsPayment = false;
    return { ok: true, mode: order.paymentMode || 'online', isBuyer, isOwner, info, amounts,
        order: { ...line, kind: info.kind }, seller: { name: clean(order.sellerName || (svc && svc.sellerName), 80) }, proof: proofView(proof) };
}
// SEVERAL orders of one buyer from ONE store (the store cart) → one page, one total, one proof for all of them
async function loadCartOrders(env, auth, body) {
    const ids = [...new Set((Array.isArray(body.orderIds) ? body.orderIds : []).map(safeId).filter(Boolean))].slice(0, 30);
    if (!ids.length) throw err(400, 'مفيش طلبات');
    const orders = await Promise.all(ids.map(id => fsGet(env, `orders/${id}`).catch(() => null)));
    const sellerId = (orders[0] && (orders[0].sellerId || orders[0].heldSellerId)) || '';
    orders.forEach(o => {
        if (!o) throw err(404, 'طلب غير موجود');
        if (o.buyerId !== auth.uid) throw err(403, 'غير مصرح');
        if ((o.sellerId || o.heldSellerId) !== sellerId) throw err(400, 'الطلبات دي مش من نفس المتجر');
        if (o.paymentMode !== 'direct') throw err(400, 'الطلب ده مش بنظام الدفع المباشر');
    });
    return { ids, orders: orders.map((o, i) => ({ ...o, id: ids[i] })), sellerId };
}
async function cartPayPage(env, auth, body) {
    const { ids, orders, sellerId } = await loadCartOrders(env, auth, body);
    const [svcs, rawInfo, cfg, proof] = await Promise.all([
        Promise.all(orders.map(o => safeId(o.serviceId) ? fsGet(env, `services/${safeId(o.serviceId)}`).catch(() => null) : null)),
        fsGet(env, `seller_pay_info/${sellerId}`).catch(() => null), getCfg(env),
        proofOf(env, orders[0], ids[0]).then(r => r.proof)]);
    const info = decoratePay(publicPayInfo(rawInfo || {}), 'product', cfg);
    const lines = await Promise.all(orders.map((o, i) => payLine(env, o, svcs[i])));
    const price = lines.reduce((t, l) => t + l.price, 0), shipOnline = lines.reduce((t, l) => t + l.shipOnline, 0);
    const amounts = orderPayAmounts({ price, shipOnline, timing: info.payTiming, depositPercent: info.depositPercent });
    if (!(amounts.payNow > 0)) info.needsPayment = false;
    return { ok: true, mode: 'direct', isBuyer: true, isOwner: false, info, amounts, lines,
        order: { ...lines[0], kind: 'product', price: Number(price.toFixed(2)), shipOnline: Number(shipOnline.toFixed(2)), title: lines.length > 1 ? `${lines.length} منتجات` : lines[0].title },
        seller: { name: clean(orders[0].sellerName, 80) }, proof: proofView(proof) };
}
// buyer: upload / replace the payment proof (one small image per order — the document id IS the order id, so the table cannot grow per click)
async function submitOrderProof(env, auth, body) {
    // one order, or the orders of a store cart (body.orderIds) sharing ONE proof document (id = the first order's id)
    const group = Array.isArray(body.orderIds) && body.orderIds.length > 1;
    let ids, orders, sellerId;
    if (group) ({ ids, orders, sellerId } = await loadCartOrders(env, auth, body));
    else {
        const one = await loadOrderForPay(env, auth, body);
        if (!one.isBuyer) throw err(403, 'رفع الإثبات للمشتري بس');
        ids = [one.orderId]; orders = [one.order]; sellerId = one.sellerId;
        if (one.order.paymentMode !== 'direct') throw err(400, 'الطلب ده مش بنظام الدفع المباشر');
    }
    if (orders.some(o => PROOF_BLOCKED_STATUSES.includes(String(o.status || '')))) throw err(409, 'الطلب ده اتقفل — مينفعش ترفع إثبات عليه');
    if (!isProofImage(body.image)) throw err(400, 'الصورة كبيرة أو غير صالحة — ارفع لقطة شاشة التحويل (JPG أو PNG)');
    const { proof: old } = await proofOf(env, orders[0], ids[0]);
    const ref = old ? (orders[0].proofRef || ids[0]) : ids[0];
    if (old && old.status === 'confirmed') throw err(409, 'التاجر أكّد استلام الدفع بالفعل');
    const method = METHOD_KEYS.includes(String(body.method || '')) ? String(body.method) : '';
    const now = new Date();
    await fsSet(env, `order_proofs/${ref}`, { orderId: ref, orderIds: ids, buyerId: auth.uid, sellerId, image: body.image, method, ref: clean(body.ref, 60), status: 'pending', reason: '', createdAt: now }, false);
    await Promise.all(ids.map(id => fsSet(env, `orders/${id}`, { paymentProofStatus: 'pending', paymentProofAt: now, proofRef: ref, updatedAt: now }, true)));
    if (!orders[0].heldForDues && sellerId) {   // a held order stays invisible to its owner until the dues are settled
        await notify(env, sellerId, '🧾 العميل رفع إثبات الدفع', group ? `إثبات دفع جديد على ${ids.length} منتجات في طلب واحد — راجعه وأكّد استلام الدفع من صفحة أي طلب فيهم.` : `إثبات دفع جديد على طلب: ${clean(orders[0].serviceTitle, 80)} — راجعه وأكّد استلام الدفع من صفحة الطلب.`, { orderId: ids[0] });
    }
    return { ok: true };
}
// buyer / owner / admin: read the proof image (kept out of the order document so order lists stay light)
async function orderProof(env, auth, body) {
    const { orderId, order } = await loadOrderForPay(env, auth, body);
    const { proof } = await proofOf(env, order, orderId);
    if (!proof) return { ok: true, exists: false };
    return { ok: true, exists: true, count: Array.isArray(proof.orderIds) ? proof.orderIds.length : 1, image: proof.image, status: proof.status || 'pending', reason: proof.reason || '', method: proof.method || '', ref: proof.ref || '', at: toMs(proof.createdAt) };
}
// owner: confirm that the money arrived, or ask the buyer for a clearer / correct proof
async function reviewOrderProof(env, auth, body) {
    const { orderId, order, sellerId, isOwner } = await loadOrderForPay(env, auth, body);
    if (!isOwner) throw err(403, 'المراجعة لصاحب الطلب بس');
    const decision = body.decision === 'confirm' ? 'confirmed' : (body.decision === 'reject' ? 'rejected' : '');
    if (!decision) throw err(400, 'قرار غير صالح');
    const { ref: refId, proof } = await proofOf(env, order, orderId);
    if (!proof) throw err(404, 'مفيش إثبات دفع على الطلب ده');
    const reason = decision === 'rejected' ? clean(body.reason, 200) : '';
    if (decision === 'rejected' && !reason) throw err(400, 'اكتب سبب الرفض عشان العميل يعرف يصلّحه');
    const now = new Date();
    const ids = Array.isArray(proof.orderIds) && proof.orderIds.length ? proof.orderIds : [orderId];
    await fsSet(env, `order_proofs/${refId}`, { status: decision, reason, reviewedAt: now }, true);
    await Promise.all(ids.map(id => fsSet(env, `orders/${id}`, { paymentProofStatus: decision, updatedAt: now }, true)));
    await notify(env, order.buyerId, decision === 'confirmed' ? '✅ التاجر أكّد استلام الدفع' : '⚠️ إثبات الدفع محتاج تعديل',
        decision === 'confirmed' ? `تم تأكيد استلام دفعتك على طلب: ${clean(order.serviceTitle, 80)}${ids.length > 1 ? ` (و${ids.length - 1} منتجات تانية في نفس الطلب)` : ''}` : `التاجر رفض الإثبات: ${reason}. ارفع إثبات تاني من صفحة الطلب.`, { orderId });
    return { ok: true, status: decision };
}

// ── seller: balance, ledger, proofs ───────────────────────────────────────────────────────────────────
async function myDues(env, auth) {
    const [cfg, methods, dues] = await Promise.all([getCfg(env), getMethods(env), getDues(env, auth.uid)]);
    const [ledger, proofs, info, heldRows, onlinePays] = await Promise.all([
        fsQuery(env, { from: [{ collectionId: 'dues_orders' }], where: { fieldFilter: { field: { fieldPath: 'sellerId' }, op: 'EQUAL', value: { stringValue: auth.uid } } }, limit: 100 }),
        fsQuery(env, { from: [{ collectionId: 'dues_proofs' }], where: { fieldFilter: { field: { fieldPath: 'sellerId' }, op: 'EQUAL', value: { stringValue: auth.uid } } }, limit: 50 }),
        fsGet(env, `seller_pay_info/${auth.uid}`).catch(() => null),
        fsQuery(env, { from: [{ collectionId: 'orders' }], where: { compositeFilter: { op: 'AND', filters: [
            { fieldFilter: { field: { fieldPath: 'heldSellerId' }, op: 'EQUAL', value: { stringValue: auth.uid } } },
            { fieldFilter: { field: { fieldPath: 'heldForDues' }, op: 'EQUAL', value: { booleanValue: true } } }] } }, limit: 300 }).catch(() => null),
        onlineEnabled(env) ? fsQuery(env, { from: [{ collectionId: 'dues_payments' }], where: { fieldFilter: { field: { fieldPath: 'sellerId' }, op: 'EQUAL', value: { stringValue: auth.uid } } }, limit: 30 }).catch(() => []) : Promise.resolve([]),
    ]);
    const limit = limitFor(cfg, dues);
    const owed = r2(Number(dues.owed) || 0);
    return {
        ok: true, owed, limit, blocked: isBlocked(owed, limit), totalPaid: r2(Number(dues.totalPaid) || 0), totalAccrued: r2(Number(dues.totalAccrued) || 0),
        totalSales: r2(Number(dues.totalSales) || 0), ordersCount: Number(dues.ordersCount) || 0,
        heldCount: heldRows ? heldRows.length : ledger.filter(l => l.held).length,   // real held orders (the ledger flag alone goes stale)
        commission: cfg.COMMISSION, reviewText: cfg.REVIEW_HOURS_TEXT, launchFreeUntil: launchOfferActive(cfg) ? cfg.LAUNCH_FREE_UNTIL : '',
        methods: Object.fromEntries(METHOD_KEYS.filter(k => methods[k].enabled).map(k => [k, methods[k]])),
        ledger: ledger.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)).slice(0, 30).map(l => ({ orderId: l.orderId, title: l.title, base: l.base, commission: l.commission, held: !!l.held, createdAt: toMs(l.createdAt) })),
        proofs: proofs.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)).slice(0, 15).map(p => ({ id: p.id, purpose: p.purpose || 'dues', planName: p.planName || '', amount: p.amount, approvedAmount: p.approvedAmount || 0, method: p.method, status: p.status, note: p.note || '', createdAt: toMs(p.createdAt) })),
        payInfo: info ? publicPayInfo(info) : {},
        myCommission: overrideOf(dues),   // null = the global rates above apply to this merchant
        online: { enabled: onlineEnabled(env), payerPhone: dues.payerPhone || '', payments: onlinePays.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)).slice(0, 8).map(p => payView(p)) },
    };
}

async function submitProof(env, auth, body) {
    const [cfg, methods, dues] = await Promise.all([getCfg(env), getMethods(env), getDues(env, auth.uid)]);
    const method = String(body.method || '');
    if (!METHOD_KEYS.includes(method) || !methods[method].enabled) throw err(400, 'طريقة الدفع دي مش متاحة حالياً');
    const amount = r2(Number(body.amount));
    if (!(amount > 0) || amount > 1000000) throw err(400, 'اكتب المبلغ اللي حوّلته');
    if (!isImageData(body.image)) throw err(400, 'ارفع صورة إثبات الدفع (JPG أو PNG)');

    // purpose 'dues'  = settle the commission balance          purpose 'plan' = pay for a marketer (affiliate-store) package
    const purpose = body.purpose === 'plan' ? 'plan' : 'dues';
    const extra = {};
    if (purpose === 'plan') {
        const me = await fsGet(env, `users/${auth.uid}`).catch(() => null);
        if (!me || !['seller', 'admin'].includes(me.role)) throw err(403, 'سجّل كمسوّق الأول');
        const planId = safeId(body.planId);
        const plan = planId && await fsGet(env, `marketer_plans/${planId}`);
        if (!plan || plan.enabled === false) throw err(404, 'الباقة غير متاحة');
        const price = r2(Number(plan.price) || 0);
        if (!(price > 0)) throw err(400, 'الباقة دي مجانية — اشترك فيها مباشرة من غير دفع');
        if (amount + 0.001 < price) throw err(400, `سعر الباقة ${price} جنيه — المبلغ أقل من كده`);
        Object.assign(extra, { planId, planName: clean(plan.nameAr || plan.name, 60), planDays: Math.max(1, parseInt(plan.days, 10) || 1), planClicks: Math.max(0, parseInt(plan.clicks, 10) || 0), planPrice: price });
    } else if (!(Number(dues.owed) > 0)) throw err(409, 'مفيش مستحقات عليك دلوقتي');

    const mine = await fsQuery(env, { from: [{ collectionId: 'dues_proofs' }], where: { fieldFilter: { field: { fieldPath: 'sellerId' }, op: 'EQUAL', value: { stringValue: auth.uid } } }, limit: 50 });
    if (mine.filter(p => p.status === 'pending').length >= 3) throw err(429, 'عندك إثباتات لسه تحت المراجعة — استنى الرد عليها');
    const user = await fsGet(env, `users/${auth.uid}`).catch(() => null);
    const created = await fsCreate(env, 'dues_proofs', {
        sellerId: auth.uid, sellerName: clean((user && (user.displayName || user.name)) || dues.sellerName || '', 80), amount, method, purpose, ...extra,
        ref: clean(body.ref, 80), image: body.image, status: 'pending', owedAtSubmit: r2(Number(dues.owed) || 0), createdAt: new Date(),
    });
    await notify(env, 'ADMIN', purpose === 'plan' ? '💳 إثبات دفع باقة مسوّق' : '💳 إثبات دفع مستحقات جديد', `${purpose === 'plan' ? 'باقة «' + extra.planName + '» — ' : ''}تاجر رفع إثبات دفع ${amount} جنيه (${methods[method].label}) — راجعه من لوحة الإدارة.`, { proofId: created.id });
    return { ok: true, id: created.id, reviewText: cfg.REVIEW_HOURS_TEXT };
}

async function planPayInfo(env, auth, body) {
    const planId = safeId(body.planId);
    const plan = planId && await fsGet(env, `marketer_plans/${planId}`);
    if (!plan || plan.enabled === false) throw err(404, 'الباقة غير متاحة');
    const methods = await getMethods(env), cfg = await getCfg(env);
    return { ok: true, plan: { id: planId, name: clean(plan.nameAr || plan.name, 60), days: Number(plan.days) || 0, clicks: Number(plan.clicks) || 0, price: r2(Number(plan.price) || 0) },
        methods: Object.fromEntries(METHOD_KEYS.filter(k => methods[k].enabled).map(k => [k, methods[k]])), reviewText: cfg.REVIEW_HOURS_TEXT };
}

// ── automatic payment through the owner's payment hub (Pay-me) ───────────────────────────────────────
// Flow: seller presses "pay" → server opens a hub order for his CURRENT debt (amount is read here, never from the browser)
// → he pays by wallet → the hub rings our callback (/api/dues-callback) → we ASK the hub directly, compare with our own
// record, then settle atomically + release held orders. The seller's page also polls checkOnline as a safety net.
const onlineEnabled = env => !!(env.PAYME_URL && env.PAYME_API_KEY && env.PAYME_CALLBACK_SECRET);
const paymeBase = env => String(env.PAYME_URL || '').replace(/\/+$/, '');
const payView = p => ({ id: p.id, amount: p.amount, payAmount: p.payAmount || 0, paidAmount: p.paidAmount || 0, payTxn: p.payTxn || '', provider: p.provider || '', status: p.status, createdAt: toMs(p.createdAt), expiresAt: toMs(p.expiresAt), paidAt: toMs(p.paidAt),
    url: p.status === 'pending' && toMs(p.expiresAt) > Date.now() ? (p.checkoutUrl || '') : '' });

async function paymeFetch(env, path, init = {}, timeout = 8000) {
    try {
        const r = await fetch(paymeBase(env) + path, { ...init, headers: { 'x-api-key': env.PAYME_API_KEY, ...(init.headers || {}) }, signal: AbortSignal.timeout(timeout) });
        let j = null; try { j = await r.json(); } catch (_) {}
        return { status: r.status, j };
    } catch (_) { return { status: 0, j: null }; }
}

/** Opens (or reuses) a hub payment for `uid`. body.amount = optional partial amount (1 … current debt); default = the whole debt. */
export async function openPayment(env, uid, body = {}) {
    if (!onlineEnabled(env)) throw err(503, 'الدفع التلقائي مش مفعّل حالياً — استخدم السداد برفع الإثبات');
    const [cfg, dues] = await Promise.all([getCfg(env), getDues(env, uid)]);
    const owed = r2(Number(dues.owed) || 0);
    if (!(owed >= 1)) throw err(409, 'مفيش مستحقات عليك تتسدد دلوقتي');
    const want = body.amount != null && String(body.amount).trim() !== '' ? r2(Number(body.amount)) : owed;   // partial payment: from 1 EGP up to the whole debt
    if (!(want >= 1) || want > owed + 0.001) throw err(400, `المبلغ لازم يكون من 1 جنيه لحد المستحق (${owed} جنيه)`);
    let phone = '';
    if (body.phone != null && String(body.phone).trim() !== '') { phone = normalizePhone(body.phone); if (!phone) throw err(400, 'رقم المحفظة لازم يكون رقم موبايل مصري صحيح'); }
    else phone = normalizePhone(dues.payerPhone || '');
    if (phone && phone !== dues.payerPhone) await fsSet(env, `seller_dues/${uid}`, { payerPhone: phone }, true).catch(() => {});

    const now = Date.now();
    const mine = await fsQuery(env, { from: [{ collectionId: 'dues_payments' }], where: { fieldFilter: { field: { fieldPath: 'sellerId' }, op: 'EQUAL', value: { stringValue: uid } } }, limit: 30 });
    const open = mine.filter(p => p.status === 'pending' && toMs(p.expiresAt) > now);
    const same = open.find(p => r2(p.amount) === want && p.checkoutUrl);
    if (same) return { ok: true, ...payView(same), owed };
    if (open.length >= 3) throw err(429, 'عندك طلبات دفع مفتوحة — كمّل واحد منها أو استنى لحد ما تنتهي');

    const user = await fsGet(env, `users/${uid}`).catch(() => null);
    const name = clean((user && (user.displayName || user.name)) || dues.sellerName || '', 80);
    const id = crypto.randomUUID();
    const expiresAt = new Date(now + PAY_TTL_MS);
    await fsCreate(env, 'dues_payments', { sellerId: uid, sellerName: name, amount: want, status: 'pending', createdAt: new Date(now), expiresAt }, id);

    const site = String(env.SITE_URL || (env.ALLOWED_ORIGINS || '').split(',')[0] || '').trim().replace(/\/+$/, '');
    const order = { customer_ref: uid, amount: want, purpose: 'dues', ref_id: id, merchant: { id: uid, name, phone, wallet: phone, owed, limit: limitFor(cfg, dues) } };
    const send = o => paymeFetch(env, '/api/orders', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': id }, body: JSON.stringify(o) });
    let r = await send(site ? { ...order, return_url: site + '/' } : order);
    if (r.j && r.j.error === 'bad_return_url') r = await send(order);   // the hub only accepts a return link on its registered callback origin
    const fail = async msg => { await fsSet(env, `dues_payments/${id}`, { status: 'failed', failReason: String(msg).slice(0, 80) }, true).catch(() => {}); throw err(502, 'بوابة الدفع مش متاحة دلوقتي — جرّب بعد شوية أو سدّد برفع الإثبات'); };
    if (r.status !== 200 || !r.j || !r.j.order_id || !r.j.checkout_url) return fail((r.j && r.j.error) || 'gateway_' + r.status);
    try { if (new URL(r.j.checkout_url).origin !== new URL(paymeBase(env)).origin) return fail('bad_checkout_origin'); } catch (_) { return fail('bad_checkout_url'); }

    const payAmount = Number(r.j.amount);
    const expMs = Number(r.j.expires_at) || expiresAt.getTime();
    await fsSet(env, `dues_payments/${id}`, { payOrderId: String(r.j.order_id), checkoutUrl: String(r.j.checkout_url), payAmount, expiresAt: new Date(expMs) }, true);
    const hb = await paymeFetch(env, '/api/heartbeat', {}, 3000);   // best effort: is the phone that confirms payments alive?
    return { ok: true, id, owed, amount: want, sellerName: name, payAmount, status: 'pending', createdAt: now, expiresAt: expMs, paidAt: 0, url: String(r.j.checkout_url), phoneOnline: hb.status === 200 ? !!(hb.j && hb.j.online) : null };
}

async function payOnline(env, auth, body) { return openPayment(env, auth.uid, body); }

// Seller's page polls this while a payment is open (and once on load): asks the hub for every pending payment of his.
async function checkOnline(env, auth) {
    if (!onlineEnabled(env)) return { ok: true, enabled: false, paid: 0, pending: 0 };
    const mine = await fsQuery(env, { from: [{ collectionId: 'dues_payments' }], where: { fieldFilter: { field: { fieldPath: 'sellerId' }, op: 'EQUAL', value: { stringValue: auth.uid } } }, limit: 30 });
    const now = Date.now();
    let paid = 0, pending = 0;
    for (const p of mine.filter(x => (x.status === 'pending' && x.payOrderId && toMs(x.expiresAt) + 3600000 > now) || (x.status === 'paid' && x.releasePending)).slice(0, 5)) {
        const r = await activateDuesPayment(env, p, 'poll');
        if (r.ok && !r.already) paid++; else if (!r.ok && p.status === 'pending') pending++;
    }
    return { ok: true, enabled: true, paid, pending };
}

// Re-run the "unblock + release held orders" step of a payment that was committed but did not finish releasing.
async function finishRelease(env, rec) {
    const cfg = await getCfg(env), dues = await getDues(env, rec.sellerId);
    if (isBlocked(Number(dues.owed) || 0, limitFor(cfg, dues))) { await fsSet(env, `dues_payments/${rec.id}`, { releasePending: false }, true).catch(() => {}); return 0; }
    const released = await releaseHeld(env, rec.sellerId);
    await fsSet(env, `dues_payments/${rec.id}`, { releasePending: false, released }, true).catch(() => {});
    return released;
}

/**
 * Settle one online payment. Safe to call many times / concurrently (callback + polling + retries):
 *  1. ask the hub directly and compare with OUR record (verifyRemote)
 *  2. ONE atomic commit: mark the payment paid + subtract from the merchant's balance, both guarded by updateTime preconditions
 *  3. release held orders + notify (idempotent; a crash here is retried through `releasePending`)
 */
export async function activateDuesPayment(env, rec, via = 'callback') {
    if (!rec || !rec.payOrderId) return { ok: false, reason: 'no_order' };
    if (rec.status === 'paid') { if (rec.releasePending) await finishRelease(env, rec).catch(() => {}); return { ok: true, already: true }; }
    if (rec.status !== 'pending') return { ok: false, reason: 'closed' };

    const st = await paymeFetch(env, '/api/status?id=' + encodeURIComponent(rec.payOrderId));
    if (st.status !== 200 || !st.j) return { ok: false, reason: 'gateway_unreachable' };
    const v = verifyRemote(rec, st.j, { allowSandbox: env.PAYME_ALLOW_SANDBOX === '1' });   // sandbox payments never settle real debt unless explicitly allowed
    if (!v.ok) return { ok: false, reason: v.reason };

    const cfg = await getCfg(env);
    let cur = rec;
    for (let attempt = 0; attempt < 3; attempt++) {
        const dues = await fsGet(env, `seller_dues/${cur.sellerId}`);
        if (!dues) return { ok: false, reason: 'no_dues' };
        const owedBefore = r2(Number(dues.owed) || 0);
        const { newOwed, unblocked } = applyPayment(owedBefore, cur.amount, limitFor(cfg, dues));
        const now = new Date();
        const duesPatch = { owed: newOwed, totalPaid: r2((Number(dues.totalPaid) || 0) + Number(cur.amount)), updatedAt: now };
        if (unblocked) duesPatch.blockedSince = null;
        try {
            await fsCommit(env, [
                writeUpdate(env, `dues_payments/${cur.id}`, { status: 'paid', paidAt: now, paidAmount: v.paidEgp, payTxn: st.j.txn_id || '', payer: st.j.payer || '', provider: st.j.provider || '', verified: st.j.verified || '', via,
                    owedBefore, owedAfter: newOwed, excess: r2(Math.max(0, Number(cur.amount) - owedBefore)), releasePending: unblocked }, { updateTime: cur._updateTime }),
                writeUpdate(env, `seller_dues/${cur.sellerId}`, duesPatch, { updateTime: dues._updateTime }),
            ]);
        } catch (e) {
            const fresh = await fsGet(env, `dues_payments/${cur.id}`).catch(() => null);
            if (fresh && fresh.status === 'paid') return { ok: true, already: true };   // a concurrent call won
            if (fresh) cur = fresh;                                                         // seller_dues changed (a new order) → re-read and retry
            continue;
        }
        let released = 0;
        if (unblocked) released = await finishRelease(env, cur).catch(e => { console.warn('[dues] release retry later', e.message); return 0; });
        await fsCreate(env, 'dues_adjustments', { sellerId: cur.sellerId, by: 'system', kind: 'online_payment', before: owedBefore, amount: Number(cur.amount), paymentId: cur.id, createdAt: now }).catch(() => {});
        await notify(env, cur.sellerId, '✅ تم تأكيد الدفع', released ? `تم تأكيد دفعك وتفعيل متجرك، وظهرت ${released} طلب كانت محجوبة.` : (unblocked ? 'تم تأكيد دفعك وتفعيل متجرك.' : 'تم تأكيد دفعك وتحديث رصيد المستحقات.'), { paymentId: cur.id });
        await notify(env, 'ADMIN', '💰 تحصيل تلقائي', `${clean(cur.sellerName, 60)} سدّد ${r2(cur.amount)} جنيه تلقائياً (${via}).`, { paymentId: cur.id });
        return { ok: true, newOwed, released, unblocked };
    }
    return { ok: false, reason: 'busy_retry' };
}

/**
 * The hub cancelled a payment it had confirmed (its provisional payment did not survive the balance reconciliation).
 * Doorbell → ask the hub (status must be "revoked") → put the debt back atomically and re-block if over the limit.
 */
export async function revokeDuesPayment(env, rec) {
    if (!rec || !rec.payOrderId) return { ok: false, reason: 'no_order' };
    if (rec.status === 'revoked') return { ok: true, already: true };
    if (rec.status !== 'paid') return { ok: true, ignored: true };   // never settled here → nothing to put back
    const st = await paymeFetch(env, '/api/status?id=' + encodeURIComponent(rec.payOrderId));
    if (st.status !== 200 || !st.j) return { ok: false, reason: 'gateway_unreachable' };
    if (st.j.status !== 'revoked' || String(st.j.customer_ref) !== String(rec.sellerId) || String(st.j.ref_id || '') !== String(rec.id)) return { ok: false, reason: 'not_revoked' };
    const cfg = await getCfg(env);
    let cur = rec;
    for (let attempt = 0; attempt < 3; attempt++) {
        const dues = await fsGet(env, `seller_dues/${cur.sellerId}`);
        if (!dues) return { ok: false, reason: 'no_dues' };
        const back = r2(cur.owedBefore != null && cur.owedAfter != null ? Number(cur.owedBefore) - Number(cur.owedAfter) : Number(cur.amount));   // exactly what that payment took off
        const newOwed = r2((Number(dues.owed) || 0) + back), now = new Date();
        const patch = { owed: newOwed, totalPaid: r2(Math.max(0, (Number(dues.totalPaid) || 0) - Number(cur.amount))), updatedAt: now };
        const reblock = !dues.blockedSince && isBlocked(newOwed, limitFor(cfg, dues));
        if (reblock) patch.blockedSince = now;
        try {
            await fsCommit(env, [
                writeUpdate(env, `dues_payments/${cur.id}`, { status: 'revoked', revokedAt: now }, { updateTime: cur._updateTime }),
                writeUpdate(env, `seller_dues/${cur.sellerId}`, patch, { updateTime: dues._updateTime }),
            ]);
        } catch (e) {
            const fresh = await fsGet(env, `dues_payments/${cur.id}`).catch(() => null);
            if (fresh && fresh.status === 'revoked') return { ok: true, already: true };
            if (fresh) cur = fresh;
            continue;
        }
        await fsCreate(env, 'dues_adjustments', { sellerId: cur.sellerId, by: 'system', kind: 'online_payment_revoked', before: r2(Number(dues.owed) || 0), amount: back, paymentId: cur.id, createdAt: now }).catch(() => {});
        await notify(env, cur.sellerId, '⚠️ تم إلغاء تأكيد دفعتك', `دفعتك (${r2(cur.amount)} جنيه) ما اتطابقتش مع رصيد المحفظة فاتلغى تأكيدها، ورجع المبلغ على حسابك${reblock ? ' وطلباتك الجديدة هتتحجز لحد ما تسدّد' : ''}. لو دفعت فعلاً تواصل مع الإدارة وهتتراجع.`, { paymentId: cur.id });
        await notify(env, 'ADMIN', '🚨 دفعة اتلغت', `دفعة ${clean(cur.sellerName, 60)} (${r2(cur.amount)} جنيه) اتلغت بعد مطابقة الرصيد.`, { paymentId: cur.id });
        return { ok: true, newOwed, reblocked: reblock };
    }
    return { ok: false, reason: 'busy_retry' };
}

// ── pay link / QR: one secret link per merchant that opens a payment for his current debt (no login needed) ──
const siteBase = env => String(env.SITE_URL || (env.ALLOWED_ORIGINS || '').split(',')[0] || '').trim().replace(/\/+$/, '');
async function getPayLink(env, sellerId, rotate = false) {
    const dues = await getDues(env, sellerId);
    let token = String(dues.payToken || '');
    if (token && !rotate) return { ok: true, url: `${siteBase(env)}/pay-dues.html?t=${token}` };
    if (token) await fsSet(env, `dues_links/${token}`, { revoked: true }, true).catch(() => {});
    token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    await fsCreate(env, 'dues_links', { sellerId, createdAt: new Date(), revoked: false }, token);
    await fsSet(env, `seller_dues/${sellerId}`, { payToken: token }, true);
    return { ok: true, url: `${siteBase(env)}/pay-dues.html?t=${token}` };
}

// ── admin ─────────────────────────────────────────────────────────────────────────────────────────────
// Find a merchant by (prefix of) name so the admin does not need to know his UID.
async function adminFindSeller(env, auth, body) {
    const q = clean(body.q, 40);
    if (q.length < 2) throw err(400, 'اكتب حرفين على الأقل');
    const rows = await fsQuery(env, { from: [{ collectionId: 'users' }], where: { compositeFilter: { op: 'AND', filters: [
        { fieldFilter: { field: { fieldPath: 'displayName' }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: q } } },
        { fieldFilter: { field: { fieldPath: 'displayName' }, op: 'LESS_THAN_OR_EQUAL', value: { stringValue: q + '\uf8ff' } } }] } }, limit: 10 }).catch(() => []);
    return { ok: true, users: rows.map(u => ({ uid: u.id, name: clean(u.displayName || u.name, 80), email: clean(u.email, 80) })) };
}
async function adminOverview(env) {
    const [sellers, pending] = await Promise.all([
        fsQuery(env, { from: [{ collectionId: 'seller_dues' }], where: { fieldFilter: { field: { fieldPath: 'owed' }, op: 'GREATER_THAN', value: { doubleValue: 0 } } }, limit: 300 }),
        fsQuery(env, { from: [{ collectionId: 'dues_proofs' }], where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'pending' } } }, limit: 100 }),
    ]);
    const cfg = await getCfg(env);
    const rated = (await Promise.all(['percent', 'fixed'].map(m => fsQuery(env, { from: [{ collectionId: 'seller_dues' }], where: { fieldFilter: { field: { fieldPath: 'commissionOverrideMode' }, op: 'EQUAL', value: { stringValue: m } } }, limit: 100 }).catch(() => [])))).flat()
        .map(s => ({ sellerId: s.id, name: s.sellerName || '', override: overrideOf(s) })).filter(x => x.override);
    const rows = sellers.map(s => ({ sellerId: s.id, name: s.sellerName || '', owed: r2(Number(s.owed) || 0), totalAccrued: r2(Number(s.totalAccrued) || 0), totalPaid: r2(Number(s.totalPaid) || 0),
        totalSales: r2(Number(s.totalSales) || 0), ordersCount: Number(s.ordersCount) || 0, limit: limitFor(cfg, s), blocked: isBlocked(Number(s.owed) || 0, limitFor(cfg, s)), blockedSince: toMs(s.blockedSince), commissionOverride: overrideOf(s) })).sort((a, b) => b.owed - a.owed);
    return { ok: true, sellers: rows, rated, totals: { owed: r2(rows.reduce((t, r) => t + r.owed, 0)), blocked: rows.filter(r => r.blocked).length, pendingProofs: pending.length },
        proofs: pending.sort((a, b) => toMs(a.createdAt) - toMs(b.createdAt)).map(p => ({ id: p.id, purpose: p.purpose || 'dues', planName: p.planName || '', planDays: p.planDays || 0, planClicks: p.planClicks || 0, sellerId: p.sellerId, sellerName: p.sellerName || '', amount: p.amount, method: p.method, ref: p.ref || '', image: p.image, owedAtSubmit: p.owedAtSubmit || 0, createdAt: toMs(p.createdAt) })) };
}

// Sets the merchant's new balance + unblocks/releases when it falls under the limit.
// `owedFor` is either the new balance or a function (currentDues) → new balance. The balance is recomputed from a fresh read and
// written with an updateTime precondition (retried), so a new order registered at the same moment can no longer be overwritten.
async function settleBalance(env, sellerId, owedFor, paid, cfg) {
    let newOwed = 0, unblocked = false;
    for (let attempt = 0; ; attempt++) {
        const dues = await getDues(env, sellerId);
        newOwed = typeof owedFor === 'function' ? owedFor(dues) : owedFor;
        const limit = limitFor(cfg, dues);
        const patch = { owed: newOwed, updatedAt: new Date() };
        if (paid > 0) patch.totalPaid = r2((Number(dues.totalPaid) || 0) + paid);
        unblocked = !isBlocked(newOwed, limit);
        if (unblocked) patch.blockedSince = null;
        if (!dues._updateTime) { await fsSet(env, `seller_dues/${sellerId}`, patch, true); break; }   // no ledger doc yet: nothing to race with
        try { await fsCommit(env, [writeUpdate(env, `seller_dues/${sellerId}`, patch, { updateTime: dues._updateTime })]); break; }
        catch (e) { if (attempt >= 4) throw e; }
    }
    const released = unblocked ? await releaseHeld(env, sellerId) : 0;
    return { unblocked, released };
}

async function reviewProof(env, auth, body) {
    const id = safeId(body.id);
    const proof = id && await fsGet(env, `dues_proofs/${id}`);
    if (!proof) throw err(404, 'الإثبات غير موجود');
    if (proof.status !== 'pending') throw err(409, 'الإثبات ده اتراجع قبل كده');
    const cfg = await getCfg(env);
    if (body.decision === 'reject') {
        await fsSet(env, `dues_proofs/${id}`, { status: 'rejected', note: clean(body.note, 200), reviewedBy: auth.uid, reviewedAt: new Date() }, true);
        await notify(env, proof.sellerId, '❌ تم رفض إثبات الدفع', clean(body.note, 200) || 'الإثبات غير واضح أو المبلغ غير مطابق. ارفع إثبات تاني.');
        return { ok: true, status: 'rejected' };
    }
    if (body.decision !== 'approve') throw err(400, 'قرار غير صالح');
    if (proof.purpose === 'plan') {
        // claim first (precondition) so a double click can't activate the package twice
        try { await fsCommit(env, [writeUpdate(env, `dues_proofs/${id}`, { status: 'approved', approvedAmount: Number(proof.amount) || 0, reviewedBy: auth.uid, reviewedAt: new Date(), note: clean(body.note, 200) }, { updateTime: proof._updateTime })]); }
        catch (_) { throw err(409, 'الإثبات ده اتراجع قبل كده'); }
        const acct = await fsGet(env, `marketer_accounts/${proof.sellerId}`).catch(() => null);
        const g = planGrant(acct, { days: proof.planDays, clicks: proof.planClicks });
        await fsSet(env, `marketer_accounts/${proof.sellerId}`, { subscriptionUntil: g.subscriptionUntil, clicksLimited: g.clicksLimited, clicksLeft: g.clicksLeft, planId: proof.planId || '', planName: proof.planName || '', updatedAt: new Date() }, true);
        await fsCreate(env, 'marketer_subscriptions', { userId: proof.sellerId, planId: proof.planId || '', planName: proof.planName || '', days: proof.planDays, clicks: proof.planClicks || 0, price: proof.planPrice || 0, status: 'active', paid: true, via: 'manual_proof', proofId: id, activatedAt: new Date(), endAt: g.subscriptionUntil, createdAt: new Date() }).catch(() => {});
        await notify(env, proof.sellerId, '✅ تم تفعيل باقتك', `باقة «${proof.planName || ''}» اتفعلت لحد ${g.subscriptionUntil.toLocaleDateString('ar-EG')}${g.clicksLimited ? ' — نقرات متاحة: ' + g.clicksLeft : ''}.`);
        return { ok: true, status: 'approved', plan: true };
    }
    const amount = r2(body.amount === undefined || body.amount === '' ? Number(proof.amount) : Number(body.amount));
    if (!(amount > 0)) throw err(400, 'المبلغ غير صالح');
    // Claim the proof first (precondition) so a double click can't subtract twice.
    try { await fsCommit(env, [writeUpdate(env, `dues_proofs/${id}`, { status: 'approved', approvedAmount: amount, reviewedBy: auth.uid, reviewedAt: new Date(), note: clean(body.note, 200) }, { updateTime: proof._updateTime })]); }
    catch (_) { throw err(409, 'الإثبات ده اتراجع قبل كده'); }
    let newOwed = 0;
    const res = await settleBalance(env, proof.sellerId, (d) => (newOwed = applyPayment(d.owed, amount, limitFor(cfg, d)).newOwed), amount, cfg);
    await notify(env, proof.sellerId, '✅ تم تأكيد الدفع', res.released ? `تم تأكيد دفعك وتفعيل متجرك، وظهرت ${res.released} طلب كانت محجوبة.` : 'تم تأكيد دفعك وتحديث رصيد المستحقات.');
    return { ok: true, status: 'approved', newOwed, released: res.released };
}

async function adminZero(env, auth, body) {
    const sellerId = safeId(body.sellerId);
    if (!sellerId) throw err(400, 'تاجر غير صالح');
    const cfg = await getCfg(env);
    const dues = await getDues(env, sellerId);
    const owed = r2(Number(dues.owed) || 0);
    const res = await settleBalance(env, sellerId, 0, owed, cfg);   // (the amount shown in the adjustment log is the balance at click time)
    await fsCreate(env, 'dues_adjustments', { sellerId, by: auth.uid, kind: 'zero', before: owed, note: clean(body.note, 200), createdAt: new Date() }).catch(() => {});
    if (res.released) await notify(env, sellerId, '✅ تم تفعيل متجرك', `تم تصفير رصيد المستحقات وظهرت ${res.released} طلب كانت محجوبة.`);
    return { ok: true, released: res.released };
}
// Per-merchant commission rate (beats the global rate for ANY kind). mode '' / 'clear' removes it. Affects NEW orders only.
async function adminSetCommission(env, auth, body) {
    const sellerId = safeId(body.sellerId);
    if (!sellerId) throw err(400, 'تاجر غير صالح');
    if (body.mode === 'percent' || body.mode === 'fixed') {
        const v = Number(body.value);
        if (!Number.isFinite(v) || v < 0 || (body.mode === 'percent' ? v > 100 : v > 100000)) throw err(400, 'قيمة العمولة غير صالحة');
        await fsSet(env, `seller_dues/${sellerId}`, { commissionOverrideMode: body.mode, commissionOverrideValue: r2(v), updatedAt: new Date() }, true);
        return { ok: true, override: { mode: body.mode, value: r2(v) } };
    }
    await fsSet(env, `seller_dues/${sellerId}`, { commissionOverrideMode: '', commissionOverrideValue: 0, updatedAt: new Date() }, true);
    return { ok: true, override: null };
}
async function adminSetLimit(env, auth, body) {
    const sellerId = safeId(body.sellerId);
    if (!sellerId) throw err(400, 'تاجر غير صالح');
    const v = Number(body.limit);
    const cfg = await getCfg(env);
    await fsSet(env, `seller_dues/${sellerId}`, { limitOverride: v > 0 ? r2(Math.min(1000000, v)) : 0, updatedAt: new Date() }, true);
    const res = await settleBalance(env, sellerId, (d) => r2(Number(d.owed) || 0), 0, cfg);
    return { ok: true, released: res.released };
}


// Cancelled / refunded orders must not stay on the merchant's debt (shared by reverseOrder + directStatus).
async function reverseCore(env, orderId) {
    const ledger = await fsGet(env, `dues_orders/${orderId}`);
    if (!ledger || ledger.status !== 'accrued') return { ok: true, already: true };
    try { await fsCommit(env, [writeUpdate(env, `dues_orders/${orderId}`, { status: 'reversed', reversedAt: new Date() }, { updateTime: ledger._updateTime })]); }
    catch (_) { return { ok: true, already: true }; }
    const cfg = await getCfg(env);
    const dues = await getDues(env, ledger.sellerId);
    await fsSet(env, `seller_dues/${ledger.sellerId}`, {
        totalAccrued: Math.max(0, r2((Number(dues.totalAccrued) || 0) - (Number(ledger.commission) || 0))),
        totalSales: Math.max(0, r2((Number(dues.totalSales) || 0) - (Number(ledger.base) || 0))),
        ordersCount: Math.max(0, (Number(dues.ordersCount) || 0) - 1),
    }, true);
    let newOwed = 0;
    const res = await settleBalance(env, ledger.sellerId, (d) => (newOwed = applyPayment(d.owed, ledger.commission, limitFor(cfg, d)).newOwed), 0, cfg);
    return { ok: true, newOwed, released: res.released };
}
async function reverseOrder(env, auth, body) {
    const orderId = safeId(body.orderId);
    const order = orderId && await fsGet(env, `orders/${orderId}`);
    if (!order) throw err(404, 'الطلب غير موجود');
    const sellerId = order.sellerId || order.heldSellerId;
    if (order.buyerId !== auth.uid && sellerId !== auth.uid && !(await isAdminUid(env, auth.uid))) throw err(403, 'غير مصرح');
    if (!['cancelled', 'refunded', 'rejected'].includes(order.status)) throw err(409, 'الطلب لسه شغال');
    return reverseCore(env, orderId);
}

// Direct orders never go through the payment gateway, so the statuses the gateway used to set are set here:
//   seller: accepted/in_progress/revision → delivered      buyer: delivered → completed (this also enables the review)
//   cancel: seller (accepted/in_progress) or buyer (accepted) → cancelled, and the commission is taken back.
async function directStatus(env, auth, body) {
    const orderId = safeId(body.orderId);
    const order = orderId && await fsGet(env, `orders/${orderId}`);
    if (!order || order.paymentMode !== 'direct') throw err(404, 'الطلب غير موجود');
    if (order.heldForDues) throw err(409, 'الطلب لسه مش متاح');
    const isSeller = order.sellerId === auth.uid;
    const to = String(body.to || '');
    const next = nextDirectStatus(order, auth.uid, to);
    if (!next) throw err(409, 'الإجراء ده مش متاح في حالة الطلب الحالية');
    const patch = { status: next };
    if (next === 'delivered') patch.deliveredAt = new Date();
    else if (next === 'completed') patch.completedAt = new Date();
    else Object.assign(patch, { cancelledAt: new Date(), cancelledBy: auth.uid });
    patch.updatedAt = new Date();
    await fsSet(env, `orders/${orderId}`, patch, true);
    if (to === 'cancelled') await reverseCore(env, orderId);
    const title = clean(order.serviceTitle, 80);
    if (to === 'delivered') await notify(env, order.buyerId, '📦 تم تسليم طلبك', `"${title}" اتسلّم — راجعه وأكّد الاستلام.`, { orderId });
    else if (to === 'completed') await notify(env, order.sellerId, '✅ العميل أكّد الاستلام', `تم إكمال الطلب "${title}".`, { orderId });
    else await notify(env, isSeller ? order.buyerId : order.sellerId, '❌ تم إلغاء الطلب', `الطلب "${title}" اتلغى.`, { orderId });
    return { ok: true, status: patch.status };
}

// ── router ────────────────────────────────────────────────────────────────────────────────────────────
function getCORS(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const ok = !allowed.length || allowed.includes(origin);
    return { 'Access-Control-Allow-Origin': ok && origin ? origin : (allowed[0] || '*'), 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Vary': 'Origin', 'Content-Type': 'application/json' };
}

export async function onRequest(context) {
    const { request, env } = context;
    const CORS = getCORS(request, env);
    if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
    if (request.method !== 'POST') return json(405, CORS, { error: 'Method not allowed' });
    let body; try { body = await request.json(); } catch (_) { return json(400, CORS, { error: 'Invalid JSON' }); }
    try {
        const idToken = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
        const auth = await verifyIdToken(idToken, env);
        if (!auth) return json(401, CORS, { error: 'سجّل دخولك الأول' });
        const adminActions = ['adminOverview', 'reviewProof', 'adminZero', 'adminSetLimit', 'adminSetCommission', 'adminFindSeller', 'adminPayLink'];
        if (adminActions.includes(body.action) && !(await isAdminUid(env, auth.uid))) return json(403, CORS, { error: 'للإدارة فقط' });
        switch (body.action) {
            case 'registerOrder': return json(200, CORS, await registerOrder(env, auth, body));
            case 'orderPayInfo': return json(200, CORS, await orderPayInfo(env, auth, body));
            case 'orderPayPage': return json(200, CORS, await orderPayPage(env, auth, body));
            case 'cartPayPage': return json(200, CORS, await cartPayPage(env, auth, body));
            case 'submitOrderProof': return json(200, CORS, await submitOrderProof(env, auth, body));
            case 'orderProof': return json(200, CORS, await orderProof(env, auth, body));
            case 'reviewOrderProof': return json(200, CORS, await reviewOrderProof(env, auth, body));
            case 'directStatus': return json(200, CORS, await directStatus(env, auth, body));
            case 'reverseOrder': return json(200, CORS, await reverseOrder(env, auth, body));
            case 'planPayInfo': return json(200, CORS, await planPayInfo(env, auth, body));
            case 'savePayInfo': return json(200, CORS, await savePayInfo(env, auth, body));
            case 'myDues': return json(200, CORS, await myDues(env, auth));
            case 'submitProof': return json(200, CORS, await submitProof(env, auth, body));
            case 'adminOverview': return json(200, CORS, await adminOverview(env));
            case 'reviewProof': return json(200, CORS, await reviewProof(env, auth, body));
            case 'adminZero': return json(200, CORS, await adminZero(env, auth, body));
            case 'adminSetLimit': return json(200, CORS, await adminSetLimit(env, auth, body));
            case 'adminSetCommission': return json(200, CORS, await adminSetCommission(env, auth, body));
            case 'adminFindSeller': return json(200, CORS, await adminFindSeller(env, auth, body));
            case 'adminPayLink': { const sid = safeId(body.sellerId); if (!sid) throw err(400, 'تاجر غير صالح'); return json(200, CORS, await getPayLink(env, sid, false)); }
            case 'payLink': return json(200, CORS, await getPayLink(env, auth.uid, body.rotate === true));
            case 'payOnline': return json(200, CORS, await payOnline(env, auth, body));
            case 'checkOnline': return json(200, CORS, await checkOnline(env, auth));
            default: return json(400, CORS, { error: 'إجراء غير معروف' });
        }
    } catch (e) {
        console.error('[dues]', body && body.action, e.message);
        return json(e.status || 500, CORS, { error: e.status ? e.message : 'حصل خطأ — حاول تاني' });
    }
}
