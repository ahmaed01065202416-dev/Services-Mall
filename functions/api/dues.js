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
 *   seller:    myDues · submitProof · savePayInfo
 *   admin:     adminOverview · reviewProof · adminZero · adminSetLimit
 *
 * ALL writes use the service account. Orders are "held" by blanking `sellerId` (the merchant's queries
 * `where sellerId == uid` then cannot return them; clients cannot write sellerId — see firestore.rules) and keeping
 * the real owner in `heldSellerId` until release.
 * ============================================================================
 */
import { verifyIdToken, fsGet, fsCreate, fsSet, fsQuery, fsCommit, writeUpdate, writeCreate } from '../_shared/gcp.js';
import { planGrant } from '../_shared/affiliate.js';
import { pushNow } from './push.js';
import { normalizeConfig, normalizeMethods, kindOf, commissionFor, limitFor, isBlocked, applyPayment, isImageData, nextDirectStatus, METHOD_KEYS } from '../_shared/dues.js';

const json = (status, headers, obj) => new Response(JSON.stringify(obj), { status, headers });
const safeId = v => { const s = String(v == null ? '' : v); return /^[A-Za-z0-9_\-]{1,128}$/.test(s) ? s : null; };
const r2 = n => Number(Number(n).toFixed(2));
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const err = (status, message) => { const e = new Error(message); e.status = status; return e; };
const toMs = v => (v && v.toMillis ? v.toMillis() : (v instanceof Date ? v.getTime() : (Date.parse(v) || 0)));
const docName = (env, path) => `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`;
const publicPayInfo = i => ({ vodafone: (i && i.vodafone) || '', instapay: (i && i.instapay) || '', bank: (i && i.bank) || '', fawry: (i && i.fawry) || '', note: (i && i.note) || '',
    // how the owner collects the money: cash to the courier / shipping company, cash to the provider in person, or his own wording
    cashDelivery: !!(i && i.cashDelivery), cashInPerson: !!(i && i.cashInPerson), cashText: (i && i.cashText) || '', escrowOptIn: !!(i && i.escrowOptIn) });
// Adds what the buyer's screen needs to word the message correctly (product vs service) and to decide whether the
// guarantor (escrow) may be mentioned: only when the platform shows it AND the owner opted in AND he is not collecting cash.
const decoratePay = (info, kind, cfg) => ({ ...info, kind: kind === 'product' || kind === 'products' ? 'product' : 'service',
    escrowActive: !!(cfg && cfg.ESCROW_BADGE_VISIBLE && info.escrowOptIn && !info.cashDelivery && !info.cashInPerson) });
const notify = (env, userId, title, message, extra = {}) => {
    const doc = { userId, type: 'dues', title, message, read: false, createdAt: new Date(), ...extra };
    return fsCreate(env, 'notifications', doc)
        .then(r => pushNow(env, userId, { ...doc, id: (r && (r.id || (r.name && String(r.name).split('/').pop()))) || '' }))   // phone push right away (cron sweep = fallback)
        .catch(e => console.warn('[dues] notify failed', e.message));
};

// One transform write with several increments (a doc may be written only once per commit).
function multiInc(env, path, incs) {
    return { transform: { document: docName(env, path), fieldTransforms: Object.entries(incs).map(([f, n]) => ({
        fieldPath: f, increment: Number.isInteger(n) ? { integerValue: String(n) } : { doubleValue: n } })) } };
}

async function isAdminUid(env, uid) {
    if ((env.ADMIN_UIDS || '').split(',').map(s => s.trim()).filter(Boolean).includes(uid)) return true;
    const u = await fsGet(env, `users/${uid}`).catch(() => null);
    return !!(u && u.role === 'admin');
}
async function getCfg(env) { return normalizeConfig(await fsGet(env, 'settings/duesConfig').catch(() => null)); }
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
    const base = Math.max(0, Number(svc.price) || 0);        // the price comes from the listing, never from the browser
    const commission = commissionFor(cfg, kind, base);
    const [dues, payInfo] = await Promise.all([getDues(env, sellerId), payOf(sellerId, svc.listingType)]);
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
            writeCreate(env, `dues_orders/${orderId}`, { orderId, sellerId, buyerId: auth.uid, kind, base, commission, held, status: 'accrued', title: clean(svc.title, 120), createdAt: now }),
            { update: { name: docName(env, `seller_dues/${sellerId}`), fields: duesFields }, updateMask: { fieldPaths: Object.keys(duesFields) },
              updateTransforms: Object.entries(incs).map(([f, n]) => ({ fieldPath: f, increment: Number.isInteger(n) ? { integerValue: String(n) } : { doubleValue: n } })) },
        ]);
    } catch (e) {
        if (/ALREADY_EXISTS|already exists|exists/i.test(e.message)) return { ok: true, mode: 'direct', held, already: true, payInfo };
        throw e;
    }

    // everything below is independent → run together
    const orderPatch = { paymentMode: 'direct', commission, commissionKind: kind, dueRecorded: true, updatedAt: now };
    if (held) Object.assign(orderPatch, { sellerId: '', heldSellerId: sellerId, heldForDues: true, heldAt: now });
    const after = [fsSet(env, `orders/${orderId}`, orderPatch, true)];
    if (svc.stockLimit != null) {   // stock-limited products: same best-effort decrement the online flow does after payment
        const left = Math.max(0, (Number(svc.stockLimit) || 0) - 1);
        after.push(fsSet(env, `services/${svcId}`, left === 0 ? { stockLimit: 0, active: false } : { stockLimit: left }, true).catch(() => {}));
    }
    if (blockNow && !held) {   // this very order pushed the balance to the limit → tell the merchant now (once: blockedSince is set in the same commit)
        after.push(notify(env, sellerId, '⛔ وصلت للحد الأقصى للعمولة', `وصل رصيد العمولة المستحقة إلى ${r2(owedBefore + commission)} جنيه وهو الحد المسموح (${r2(limit)} جنيه). من الآن الطلبات الجديدة بتتحجز لحد ما تسدّد الرسوم وترفع إثبات الدفع من صفحة «المستحقات».`, { orderId }));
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
    await fsSet(env, `seller_pay_info/${auth.uid}`, info, true);
    // Public mirror (no account numbers): lets product/service pages hide the guarantor badge for cash sellers. Server-only writes.
    await fsSet(env, `seller_pay_public/${auth.uid}`, { cash: info.cashDelivery || info.cashInPerson, escrow: info.escrowOptIn, updatedAt: new Date() }, true).catch(e => console.warn('[dues] pay mirror failed', e.message));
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

// ── seller: balance, ledger, proofs ───────────────────────────────────────────────────────────────────
async function myDues(env, auth) {
    const [cfg, methods, dues] = await Promise.all([getCfg(env), getMethods(env), getDues(env, auth.uid)]);
    const [ledger, proofs, info, heldRows] = await Promise.all([
        fsQuery(env, { from: [{ collectionId: 'dues_orders' }], where: { fieldFilter: { field: { fieldPath: 'sellerId' }, op: 'EQUAL', value: { stringValue: auth.uid } } }, limit: 100 }),
        fsQuery(env, { from: [{ collectionId: 'dues_proofs' }], where: { fieldFilter: { field: { fieldPath: 'sellerId' }, op: 'EQUAL', value: { stringValue: auth.uid } } }, limit: 50 }),
        fsGet(env, `seller_pay_info/${auth.uid}`).catch(() => null),
        fsQuery(env, { from: [{ collectionId: 'orders' }], where: { compositeFilter: { op: 'AND', filters: [
            { fieldFilter: { field: { fieldPath: 'heldSellerId' }, op: 'EQUAL', value: { stringValue: auth.uid } } },
            { fieldFilter: { field: { fieldPath: 'heldForDues' }, op: 'EQUAL', value: { booleanValue: true } } }] } }, limit: 300 }).catch(() => null),
    ]);
    const limit = limitFor(cfg, dues);
    const owed = r2(Number(dues.owed) || 0);
    return {
        ok: true, owed, limit, blocked: isBlocked(owed, limit), totalPaid: r2(Number(dues.totalPaid) || 0), totalAccrued: r2(Number(dues.totalAccrued) || 0),
        totalSales: r2(Number(dues.totalSales) || 0), ordersCount: Number(dues.ordersCount) || 0,
        heldCount: heldRows ? heldRows.length : ledger.filter(l => l.held).length,   // real held orders (the ledger flag alone goes stale)
        commission: cfg.COMMISSION, reviewText: cfg.REVIEW_HOURS_TEXT,
        methods: Object.fromEntries(METHOD_KEYS.filter(k => methods[k].enabled).map(k => [k, methods[k]])),
        ledger: ledger.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)).slice(0, 30).map(l => ({ orderId: l.orderId, title: l.title, base: l.base, commission: l.commission, held: !!l.held, createdAt: toMs(l.createdAt) })),
        proofs: proofs.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)).slice(0, 15).map(p => ({ id: p.id, purpose: p.purpose || 'dues', planName: p.planName || '', amount: p.amount, approvedAmount: p.approvedAmount || 0, method: p.method, status: p.status, note: p.note || '', createdAt: toMs(p.createdAt) })),
        payInfo: info ? publicPayInfo(info) : {},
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

// ── admin ─────────────────────────────────────────────────────────────────────────────────────────────
async function adminOverview(env) {
    const [sellers, pending] = await Promise.all([
        fsQuery(env, { from: [{ collectionId: 'seller_dues' }], where: { fieldFilter: { field: { fieldPath: 'owed' }, op: 'GREATER_THAN', value: { doubleValue: 0 } } }, limit: 300 }),
        fsQuery(env, { from: [{ collectionId: 'dues_proofs' }], where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'pending' } } }, limit: 100 }),
    ]);
    const cfg = await getCfg(env);
    const rows = sellers.map(s => ({ sellerId: s.id, name: s.sellerName || '', owed: r2(Number(s.owed) || 0), totalAccrued: r2(Number(s.totalAccrued) || 0), totalPaid: r2(Number(s.totalPaid) || 0),
        totalSales: r2(Number(s.totalSales) || 0), ordersCount: Number(s.ordersCount) || 0, limit: limitFor(cfg, s), blocked: isBlocked(Number(s.owed) || 0, limitFor(cfg, s)), blockedSince: toMs(s.blockedSince) })).sort((a, b) => b.owed - a.owed);
    return { ok: true, sellers: rows, totals: { owed: r2(rows.reduce((t, r) => t + r.owed, 0)), blocked: rows.filter(r => r.blocked).length, pendingProofs: pending.length },
        proofs: pending.sort((a, b) => toMs(a.createdAt) - toMs(b.createdAt)).map(p => ({ id: p.id, purpose: p.purpose || 'dues', planName: p.planName || '', planDays: p.planDays || 0, planClicks: p.planClicks || 0, sellerId: p.sellerId, sellerName: p.sellerName || '', amount: p.amount, method: p.method, ref: p.ref || '', image: p.image, owedAtSubmit: p.owedAtSubmit || 0, createdAt: toMs(p.createdAt) })) };
}

// Sets the merchant's new balance + unblocks/releases when it falls under the limit.
async function settleBalance(env, sellerId, newOwed, paid, cfg) {
    const dues = await getDues(env, sellerId);
    const limit = limitFor(cfg, dues);
    const patch = { owed: newOwed, updatedAt: new Date() };
    if (paid > 0) patch.totalPaid = r2((Number(dues.totalPaid) || 0) + paid);
    const unblocked = !isBlocked(newOwed, limit);
    if (unblocked) patch.blockedSince = null;
    await fsSet(env, `seller_dues/${sellerId}`, patch, true);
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
    const dues = await getDues(env, proof.sellerId);
    const amount = r2(body.amount === undefined || body.amount === '' ? Number(proof.amount) : Number(body.amount));
    if (!(amount > 0)) throw err(400, 'المبلغ غير صالح');
    // Claim the proof first (precondition) so a double click can't subtract twice.
    try { await fsCommit(env, [writeUpdate(env, `dues_proofs/${id}`, { status: 'approved', approvedAmount: amount, reviewedBy: auth.uid, reviewedAt: new Date(), note: clean(body.note, 200) }, { updateTime: proof._updateTime })]); }
    catch (_) { throw err(409, 'الإثبات ده اتراجع قبل كده'); }
    const { newOwed } = applyPayment(dues.owed, amount, limitFor(cfg, dues));
    const res = await settleBalance(env, proof.sellerId, newOwed, amount, cfg);
    await notify(env, proof.sellerId, '✅ تم تأكيد الدفع', res.released ? `تم تأكيد دفعك وتفعيل متجرك، وظهرت ${res.released} طلب كانت محجوبة.` : 'تم تأكيد دفعك وتحديث رصيد المستحقات.');
    return { ok: true, status: 'approved', newOwed, released: res.released };
}

async function adminZero(env, auth, body) {
    const sellerId = safeId(body.sellerId);
    if (!sellerId) throw err(400, 'تاجر غير صالح');
    const cfg = await getCfg(env);
    const dues = await getDues(env, sellerId);
    const owed = r2(Number(dues.owed) || 0);
    const res = await settleBalance(env, sellerId, 0, owed, cfg);
    await fsCreate(env, 'dues_adjustments', { sellerId, by: auth.uid, kind: 'zero', before: owed, note: clean(body.note, 200), createdAt: new Date() }).catch(() => {});
    if (res.released) await notify(env, sellerId, '✅ تم تفعيل متجرك', `تم تصفير رصيد المستحقات وظهرت ${res.released} طلب كانت محجوبة.`);
    return { ok: true, released: res.released };
}
async function adminSetLimit(env, auth, body) {
    const sellerId = safeId(body.sellerId);
    if (!sellerId) throw err(400, 'تاجر غير صالح');
    const v = Number(body.limit);
    const cfg = await getCfg(env);
    await fsSet(env, `seller_dues/${sellerId}`, { limitOverride: v > 0 ? r2(Math.min(1000000, v)) : 0, updatedAt: new Date() }, true);
    const dues = await getDues(env, sellerId);
    const res = await settleBalance(env, sellerId, r2(Number(dues.owed) || 0), 0, cfg);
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
    const { newOwed } = applyPayment(dues.owed, ledger.commission, limitFor(cfg, dues));
    const res = await settleBalance(env, ledger.sellerId, newOwed, 0, cfg);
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
        const adminActions = ['adminOverview', 'reviewProof', 'adminZero', 'adminSetLimit'];
        if (adminActions.includes(body.action) && !(await isAdminUid(env, auth.uid))) return json(403, CORS, { error: 'للإدارة فقط' });
        switch (body.action) {
            case 'registerOrder': return json(200, CORS, await registerOrder(env, auth, body));
            case 'orderPayInfo': return json(200, CORS, await orderPayInfo(env, auth, body));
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
            default: return json(400, CORS, { error: 'إجراء غير معروف' });
        }
    } catch (e) {
        console.error('[dues]', body && body.action, e.message);
        return json(e.status || 500, CORS, { error: e.status ? e.message : 'حصل خطأ — حاول تاني' });
    }
}
