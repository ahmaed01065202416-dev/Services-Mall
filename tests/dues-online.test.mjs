import test from 'node:test';
import assert from 'node:assert/strict';
import { installFake } from './_fake-env.mjs';
import { onRequest as duesApi, activateDuesPayment } from '../functions/api/dues.js';
import { onRequestPost as callback } from '../functions/api/dues-callback.js';
import { onRequestPost as linkApi } from '../functions/api/dues-link.js';
import { hmacHex, verifyRemote, verifySignature, normalizePhone } from '../functions/_shared/dues-online.js';
import { commissionFor, overrideOf, normalizeConfig } from '../functions/_shared/dues.js';

// ── "بوابة الدفع" المحاكاة: بتفتح طلبات وبترد على status زي Pay-me بالظبط ─────────────────────────
const hub = { orders: new Map(), online: true, fail: false, evilUrl: false };
const payme = async (url, method, body, headers) => {
    const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json' } });
    if (headers['x-api-key'] !== 'KEY') return J({ error: 'unauthorized' }, 401);
    if (url.endsWith('/api/orders')) {
        if (hub.fail) return J({ error: 'busy_try_later' }, 503);
        if (body.return_url && hub.rejectReturn) return J({ error: 'bad_return_url' }, 400);
        const id = 'ord-' + (hub.orders.size + 1), payAmount = (Math.round(body.amount * 100) + 37) / 100;
        hub.orders.set(id, { ...body, id, payAmount, status: 'pending' });
        return J({ order_id: id, amount: payAmount.toFixed(2), base_amount: body.amount.toFixed(2), expires_at: Date.now() + 86400000, checkout_url: (hub.evilUrl ? 'https://evil.example' : 'https://pay.example') + '/pay.html?id=' + id });
    }
    if (url.includes('/api/status')) {
        const o = hub.orders.get(new URL(url).searchParams.get('id')); if (!o) return J({ error: 'not_found' }, 404);
        return J({ status: o.status, kind: 'custom', order_id: o.id, customer_ref: o.customer_ref, ref_id: o.ref_id, amount: o.payAmount.toFixed(2), base_amount: o.amount.toFixed(2), payer: '01099887766', provider: 'فودافون كاش', txn_id: 'T' + o.id, verified: 'ref', ...(o.overrides || {}) });
    }
    if (url.includes('/api/heartbeat')) return J({ online: hub.online });
    return J({ error: 'nf' }, 404);
};
const fx = await installFake(payme);
const { env } = fx;
const api = (uid, action, data = {}) => duesApi({ request: new Request('http://x/api/dues', { method: 'POST', headers: { Authorization: 'Bearer tok_' + uid, 'content-type': 'application/json' }, body: JSON.stringify({ action, ...data }) }), env }).then(async r => ({ s: r.status, ...(await r.json()) }));
const cbCall = async (b, secret = 'cbsec') => { const raw = JSON.stringify(b); return callback({ request: new Request('http://x/api/dues-callback', { method: 'POST', headers: { 'x-signature': await hmacHex(secret, raw) }, body: raw }), env }).then(async r => ({ s: r.status, ...(await r.json()) })); };
const markPaid = id => { hub.orders.get(id).status = 'paid'; };
const seedSeller = (uid, owed, extra = {}) => {
    fx.seed(`seller_dues/${uid}`, { owed, totalPaid: 0, totalAccrued: owed, sellerName: 'تاجر ' + uid, blockedSince: new Date().toISOString(), ...extra });
    fx.seed(`users/${uid}`, { displayName: 'تاجر ' + uid, role: 'seller' });
    fx.seed(`orders/h-${uid}-1`, { heldSellerId: uid, heldForDues: true, sellerId: '', serviceTitle: 'x' });
    fx.seed(`orders/h-${uid}-2`, { heldSellerId: uid, heldForDues: true, sellerId: '', serviceTitle: 'y' });
};
const payRecs = uid => [...fx.docs.keys()].filter(k => k.startsWith('dues_payments/')).map(k => ({ id: k.split('/')[1], ...fx.get(k) })).filter(r => r.sellerId === uid);

test('helpers: phone normalization, signature, remote verification', async () => {
    assert.equal(normalizePhone('+20 109 988 7766'), '01099887766'); assert.equal(normalizePhone('12345'), ''); assert.equal(normalizePhone('01399887766'), '');
    assert.equal(await verifySignature('s', 'body', await hmacHex('s', 'body')), true);
    assert.equal(await verifySignature('s', 'body2', await hmacHex('s', 'body')), false);
    assert.equal(await verifySignature('', 'b', 'x'), false);
    const rec = { id: 'r1', sellerId: 'u', amount: 150 }, ok = { status: 'paid', kind: 'custom', customer_ref: 'u', ref_id: 'r1', base_amount: '150.00', amount: '150.37' };
    assert.equal(verifyRemote(rec, ok).ok, true);
    for (const [k, v, why] of [['status', 'pending', 'not_paid'], ['customer_ref', 'other', 'wrong_merchant'], ['ref_id', 'r2', 'wrong_record'], ['base_amount', '149.00', 'amount_mismatch'], ['amount', '150.00', 'paid_mismatch'], ['amount', '152.00', 'paid_mismatch'], ['kind', 'plan', 'wrong_kind']]) assert.equal(verifyRemote(rec, { ...ok, [k]: v }).reason, why);
});

test('per-merchant commission override beats the global rate', () => {
    const cfg = normalizeConfig({ COMMISSION: { products: { mode: 'percent', value: 5 }, services: { mode: 'percent', value: 5 } } });
    assert.equal(commissionFor(cfg, 'products', 200), 10);
    const o = overrideOf({ commissionOverrideMode: 'percent', commissionOverrideValue: 12 });
    assert.equal(commissionFor(cfg, 'products', 200, o), 24); assert.equal(commissionFor(cfg, 'services', 200, o), 24);
    assert.equal(commissionFor(cfg, 'products', 200, overrideOf({ commissionOverrideMode: 'fixed', commissionOverrideValue: 7 })), 7);
    assert.equal(overrideOf({ commissionOverrideMode: '', commissionOverrideValue: 0 }), null); assert.equal(overrideOf({}), null); assert.equal(overrideOf(null), null);
    assert.equal(commissionFor(cfg, 'products', 200, overrideOf({ commissionOverrideMode: 'percent', commissionOverrideValue: 50 })), 100);
});

test('payOnline: the amount is bounded by the DB debt (never more, partial allowed)', async () => {
    seedSeller('s1', 150);
    assert.equal((await api('s1', 'payOnline', { amount: 999 })).s, 400);      // can't pay more than the debt (and can't forge a bigger one)
    assert.equal((await api('s1', 'payOnline', { amount: 0.5 })).s, 400);
    assert.equal((await api('s1', 'payOnline', { amount: 'abc' })).s, 400);
    const r = await api('s1', 'payOnline', { phone: '+201099887766' });         // default = the whole debt, read from the DB
    assert.equal(r.s, 200); assert.equal(r.owed, 150); assert.equal(r.payAmount, 150.37); assert.equal(r.url.startsWith('https://pay.example/pay.html?id='), true); assert.equal(r.phoneOnline, true);
    const sent = fx.hooks.paymeCalls.find(c => c.url.endsWith('/api/orders')).body;
    assert.equal(sent.amount, 150); assert.equal(sent.customer_ref, 's1'); assert.equal(sent.merchant.wallet, '01099887766'); assert.equal(sent.merchant.limit, 100); assert.equal(sent.ref_id, r.id); assert.equal(sent.return_url, 'https://mall.example/');
    const rec = fx.get('dues_payments/' + r.id); assert.equal(rec.status, 'pending'); assert.equal(rec.sellerId, 's1'); assert.equal(rec.amount, 150);
    assert.equal(fx.get('seller_dues/s1').payerPhone, '01099887766');
    const again = await api('s1', 'payOnline', {});   // same debt → same open payment, no second hub order
    assert.equal(again.id, r.id); assert.equal(payRecs('s1').length, 1);
});
test('partial payment: pays part, debt drops, store stays blocked until under the limit', async () => {
    seedSeller('p1', 250);                                   // limit 100: blocked
    const r = await api('p1', 'payOnline', { amount: 100 }); assert.equal(r.s, 200); assert.equal(r.amount, 100); assert.equal(fx.get('dues_payments/' + r.id).amount, 100);
    const ord = [...hub.orders.values()].find(o => o.ref_id === r.id); assert.equal(ord.amount, 100); markPaid(ord.id);
    let x = await cbCall({ event: 'payment.confirmed', kind: 'custom', order_id: ord.id, ref_id: r.id });
    assert.equal(x.ok, true); assert.equal(x.unblocked, false); assert.equal(fx.get('seller_dues/p1').owed, 150); assert.equal(fx.get('orders/h-p1-1').heldForDues, true);   // 150 ≥ 100 → still blocked
    const r2 = await api('p1', 'payOnline', { amount: 60 }); const o2 = [...hub.orders.values()].find(o => o.ref_id === r2.id); markPaid(o2.id);
    x = await cbCall({ event: 'payment.confirmed', kind: 'custom', order_id: o2.id, ref_id: r2.id });
    assert.equal(x.unblocked, true); assert.equal(fx.get('seller_dues/p1').owed, 90); assert.equal(fx.get('orders/h-p1-1').heldForDues, false);                          // 90 < 100 → active again
});

test('payOnline: validation + failures', async () => {
    seedSeller('s2', 0.5); assert.equal((await api('s2', 'payOnline', {})).s, 409);
    seedSeller('s3', 200); assert.equal((await api('s3', 'payOnline', { phone: '123' })).s, 400);
    hub.fail = true; const f = await api('s3', 'payOnline', { phone: '01011112222' }); hub.fail = false;
    assert.equal(f.s, 502); assert.equal(payRecs('s3')[0].status, 'failed');
    hub.evilUrl = true; assert.equal((await api('s3', 'payOnline', {})).s, 502); hub.evilUrl = false;   // a checkout link on another origin is refused
    hub.rejectReturn = true; const rr = await api('s3', 'payOnline', {}); hub.rejectReturn = false; assert.equal(rr.s, 200);   // retries without return_url
    const noAuth = await duesApi({ request: new Request('http://x', { method: 'POST', body: JSON.stringify({ action: 'payOnline' }) }), env }).then(r => r.status); assert.equal(noAuth, 401);
});

test('settlement: pays → debt cleared, store reactivated, held orders released', async () => {
    seedSeller('s4', 150); const r = await api('s4', 'payOnline', { phone: '01022223333' }); markPaid(hub.orders.keys().next().value && [...hub.orders.values()].find(o => o.ref_id === r.id).id);
    const ord = [...hub.orders.values()].find(o => o.ref_id === r.id);
    const res = await cbCall({ event: 'payment.confirmed', kind: 'custom', order_id: ord.id, ref_id: r.id });
    assert.equal(res.s, 200); assert.equal(res.ok, true);
    const d = fx.get('seller_dues/s4'); assert.equal(d.owed, 0); assert.equal(d.totalPaid, 150); assert.equal(d.blockedSince, null);
    assert.equal(fx.get('orders/h-s4-1').heldForDues, false); assert.equal(fx.get('orders/h-s4-1').sellerId, 's4'); assert.equal(fx.get('orders/h-s4-2').sellerId, 's4');
    const p = fx.get('dues_payments/' + r.id); assert.equal(p.status, 'paid'); assert.equal(p.paidAmount, 150.37); assert.equal(p.payTxn, 'T' + ord.id); assert.equal(p.owedBefore, 150); assert.equal(p.releasePending, false); assert.equal(p.released, 2);
    assert.ok(fx.count('dues_adjustments') >= 1); assert.ok(fx.count('notifications') >= 2);
    const again = await cbCall({ event: 'payment.confirmed', kind: 'custom', order_id: ord.id, ref_id: r.id });   // replay
    assert.equal(again.s, 200); assert.equal(again.already, true); assert.equal(fx.get('seller_dues/s4').totalPaid, 150);
});

test('forgery / bad calls change nothing', async () => {
    seedSeller('s5', 150); const r = await api('s5', 'payOnline', {}); const ord = [...hub.orders.values()].find(o => o.ref_id === r.id);
    const payload = { event: 'payment.confirmed', kind: 'custom', order_id: ord.id, ref_id: r.id };
    assert.equal((await cbCall(payload, 'wrong-secret')).s, 401);
    const noSig = await callback({ request: new Request('http://x', { method: 'POST', body: JSON.stringify(payload) }), env }); assert.equal(noSig.status, 401);
    // signed but the hub says NOT paid → refused, nothing moves
    const np = await cbCall(payload); assert.equal(np.s, 409); assert.equal(np.reason, 'not_paid');
    assert.equal(fx.get('seller_dues/s5').owed, 150); assert.equal(fx.get('dues_payments/' + r.id).status, 'pending');
    assert.equal((await cbCall({ ...payload, order_id: 'ord-zzz' })).s, 404); assert.equal((await cbCall({ ...payload, ref_id: 'nope' })).s, 404);
    assert.equal((await cbCall({ event: 'payment.confirmed', kind: 'plan', order_id: 'x' })).ignored, true);
    // hub answers about ANOTHER merchant / a different amount → refused
    markPaid(ord.id); ord.overrides = { customer_ref: 'someone-else' }; assert.equal((await cbCall(payload)).reason, 'wrong_merchant');
    ord.overrides = { base_amount: '10.00', amount: '10.37' }; assert.equal((await cbCall(payload)).reason, 'amount_mismatch');
    ord.overrides = { amount: '150.00' }; assert.equal((await cbCall(payload)).reason, 'paid_mismatch');
    assert.equal(fx.get('seller_dues/s5').owed, 150); assert.equal(fx.get('seller_dues/s5').totalPaid, 0);
    delete ord.overrides; assert.equal((await cbCall(payload)).ok, true); assert.equal(fx.get('seller_dues/s5').owed, 0);   // the genuine one still works
});

test('concurrency: callback + polling + retries settle exactly once', async () => {
    seedSeller('s6', 150); const r = await api('s6', 'payOnline', {}); const ord = [...hub.orders.values()].find(o => o.ref_id === r.id); markPaid(ord.id);
    const rec = () => fx.docs.has('dues_payments/' + r.id) ? { id: r.id, ...fx.get('dues_payments/' + r.id), _updateTime: fx.docs.get('dues_payments/' + r.id).t } : null;
    const rs = await Promise.all([activateDuesPayment(env, rec(), 'callback'), activateDuesPayment(env, rec(), 'poll'), activateDuesPayment(env, rec(), 'callback'), api('s6', 'checkOnline')]);
    assert.equal(fx.get('seller_dues/s6').owed, 0); assert.equal(fx.get('seller_dues/s6').totalPaid, 150);
    assert.equal(rs.slice(0, 3).filter(x => x.ok && !x.already).length, 1);
});

test('a new order arriving mid-settlement is not lost (precondition retry)', async () => {
    seedSeller('s7', 150); const r = await api('s7', 'payOnline', {}); const ord = [...hub.orders.values()].find(o => o.ref_id === r.id); markPaid(ord.id);
    fx.hooks.beforeCommit = () => fx.bump('seller_dues/s7', 'owed', 20);   // registerOrder added 20 EGP commission right before our commit
    const res = await cbCall({ event: 'payment.confirmed', kind: 'custom', order_id: ord.id, ref_id: r.id });
    assert.equal(res.ok, true); assert.equal(fx.get('seller_dues/s7').owed, 20);   // 150 + 20 − 150
    assert.equal(fx.get('seller_dues/s7').blockedSince, null);                   // 20 < limit 100 → active again
});

test('debt grew / shrank after the order was opened', async () => {
    seedSeller('s8', 150); const r = await api('s8', 'payOnline', {}); const ord = [...hub.orders.values()].find(o => o.ref_id === r.id); markPaid(ord.id);
    fx.bump('seller_dues/s8', 'owed', 60);   // now 210; paying 150 leaves 60 < 100 → unblocked
    assert.equal((await cbCall({ event: 'payment.confirmed', kind: 'custom', order_id: ord.id, ref_id: r.id })).unblocked, true); assert.equal(fx.get('seller_dues/s8').owed, 60);
    seedSeller('s9', 150, { limitOverride: 40 }); const r2 = await api('s9', 'payOnline', {}); const o2 = [...hub.orders.values()].find(o => o.ref_id === r2.id); markPaid(o2.id);
    fx.bump('seller_dues/s9', 'owed', 60);   // 210, personal limit 40 → 60 still blocked
    const x = await cbCall({ event: 'payment.confirmed', kind: 'custom', order_id: o2.id, ref_id: r2.id });
    assert.equal(x.unblocked, false); assert.equal(fx.get('seller_dues/s9').owed, 60); assert.ok(fx.get('seller_dues/s9').blockedSince); assert.equal(fx.get('orders/h-s9-1').heldForDues, true);
    seedSeller('s10', 150); const r3 = await api('s10', 'payOnline', {}); const o3 = [...hub.orders.values()].find(o => o.ref_id === r3.id); markPaid(o3.id);
    fx.seed('seller_dues/s10', { ...fx.get('seller_dues/s10'), owed: 0 });   // the admin zeroed the debt meanwhile
    await cbCall({ event: 'payment.confirmed', kind: 'custom', order_id: o3.id, ref_id: r3.id });
    assert.equal(fx.get('seller_dues/s10').owed, 0); assert.equal(fx.get('dues_payments/' + r3.id).excess, 150);
});

test('myDues exposes his own payments + checkOnline settles a missed callback', async () => {
    seedSeller('s11', 150); const r = await api('s11', 'payOnline', {}); const ord = [...hub.orders.values()].find(o => o.ref_id === r.id);
    let m = await api('s11', 'myDues'); assert.equal(m.online.enabled, true); assert.equal(m.online.payments[0].status, 'pending'); assert.ok(m.online.payments[0].url.includes('pay.html'));
    markPaid(ord.id);                                                           // the callback never arrived…
    const c = await api('s11', 'checkOnline'); assert.equal(c.paid, 1);          // …but the page polling settles it
    m = await api('s11', 'myDues'); assert.equal(m.owed, 0); assert.equal(m.blocked, false); assert.equal(m.online.payments[0].status, 'paid'); assert.equal(m.online.payments[0].url, '');
    assert.equal((await api('other', 'checkOnline')).paid, 0);                   // someone else's polling can't touch it
});

test('admin: set / clear a per-merchant commission; non-admin refused', async () => {
    seedSeller('s12', 10);
    assert.equal((await api('s12', 'adminSetCommission', { sellerId: 's12', mode: 'percent', value: 9 })).s, 403);
    const a = await api('admin1', 'adminSetCommission', { sellerId: 's12', mode: 'percent', value: 9 }); assert.equal(a.override.value, 9);
    assert.equal((await api('admin1', 'adminSetCommission', { sellerId: 's12', mode: 'percent', value: 500 })).s, 400);
    const ov = await api('admin1', 'adminOverview'); assert.deepEqual(ov.sellers.find(x => x.sellerId === 's12').commissionOverride, { mode: 'percent', value: 9 });
    assert.deepEqual((await api('s12', 'myDues')).myCommission, { mode: 'percent', value: 9 });
    await api('admin1', 'adminSetCommission', { sellerId: 's12', mode: 'clear' }); assert.equal((await api('s12', 'myDues')).myCommission, null);
});

test('revoke: a payment the hub cancelled puts the debt back and re-blocks', async () => {
    seedSeller('v1', 150); const r = await api('v1', 'payOnline', {}); const ord = [...hub.orders.values()].find(o => o.ref_id === r.id); markPaid(ord.id);
    await cbCall({ event: 'payment.confirmed', kind: 'custom', order_id: ord.id, ref_id: r.id });
    assert.equal(fx.get('seller_dues/v1').owed, 0); assert.equal(fx.get('seller_dues/v1').blockedSince, null);
    const payload = { event: 'payment.revoked', kind: 'custom', order_id: ord.id, ref_id: r.id };
    const early = await cbCall(payload); assert.equal(early.s, 409); assert.equal(early.reason, 'not_revoked');     // hub still says "paid" → refused
    assert.equal(fx.get('seller_dues/v1').owed, 0);
    ord.status = 'revoked';
    const ok = await cbCall(payload); assert.equal(ok.s, 200); assert.equal(ok.reblocked, true);
    const d = fx.get('seller_dues/v1'); assert.equal(d.owed, 150); assert.equal(d.totalPaid, 0); assert.ok(d.blockedSince);
    assert.equal(fx.get('dues_payments/' + r.id).status, 'revoked');
    assert.equal((await cbCall(payload)).already, true); assert.equal(fx.get('seller_dues/v1').owed, 150);          // replay does not double-add
    const m = await api('v1', 'myDues'); assert.equal(m.blocked, true);
});
test('sandbox payments never settle real debt', async () => {
    seedSeller('sb1', 150); const r = await api('sb1', 'payOnline', {}); const ord = [...hub.orders.values()].find(o => o.ref_id === r.id); markPaid(ord.id); ord.overrides = { verified: 'sandbox' };
    assert.equal((await cbCall({ event: 'payment.confirmed', kind: 'custom', order_id: ord.id, ref_id: r.id })).reason, 'sandbox'); assert.equal(fx.get('seller_dues/sb1').owed, 150);
    env.PAYME_ALLOW_SANDBOX = '1'; assert.equal((await cbCall({ event: 'payment.confirmed', kind: 'custom', order_id: ord.id, ref_id: r.id })).ok, true); delete env.PAYME_ALLOW_SANDBOX;
});
test('pay link: secret token → hub payment for the CURRENT debt; revocable', async () => {
    seedSeller('l1', 150, { sellerName: 'متجر الاختبار' });
    const lk = await api('l1', 'payLink'); assert.match(lk.url, /^https:\/\/mall\.example\/pay-dues\.html\?t=[A-Za-z0-9_-]{24,}$/);
    const token = new URL(lk.url).searchParams.get('t'); assert.equal((await api('l1', 'payLink')).url, lk.url);                 // stable
    const call = t => linkApi({ request: new Request('http://x/api/dues-link', { method: 'POST', body: JSON.stringify({ token: t }) }), env }).then(async x => ({ s: x.status, ...(await x.json()) }));
    const a = await call(token); assert.equal(a.s, 200); assert.equal(a.owed, 150); assert.equal(a.payAmount, 150.37); assert.equal(a.sellerName, 'متجر الاختبار'); assert.ok(a.url.startsWith('https://pay.example/'));
    assert.equal((await call('x'.repeat(30))).s, 404); assert.equal((await call('short')).s, 404);
    const rot = await api('l1', 'payLink', { rotate: true }); assert.notEqual(rot.url, lk.url);
    assert.equal((await call(token)).s, 404);                                                                                   // old link dead
    assert.equal((await call(new URL(rot.url).searchParams.get('t'))).s, 200);
    seedSeller('l2', 0); const lk2 = await api('l2', 'payLink'); assert.equal((await call(new URL(lk2.url).searchParams.get('t'))).clear, true);   // nothing owed
    const adm = await api('admin1', 'adminPayLink', { sellerId: 'l1' }); assert.equal(adm.url, rot.url); assert.equal((await api('s1', 'adminPayLink', { sellerId: 'l1' })).s, 403);
});
test('admin: find a merchant by name', async () => {
    fx.seed('users/fx1', { displayName: 'محمد التاجر', email: 'm@x' }); fx.seed('users/fx2', { displayName: 'محمود', email: 'k@x' }); fx.seed('users/fx3', { displayName: 'سارة', email: 's@x' });
    const r = await api('admin1', 'adminFindSeller', { q: 'محم' }); assert.deepEqual(r.users.map(u => u.uid).sort(), ['fx1', 'fx2']);
    assert.equal((await api('admin1', 'adminFindSeller', { q: 'م' })).s, 400); assert.equal((await api('s1', 'adminFindSeller', { q: 'محم' })).s, 403);
});

test('registerOrder: personal rate applies + warning when crossing 80% of the limit (once)', async () => {
    fx.seed('seller_dues/w1', { owed: 55, totalAccrued: 55, totalSales: 550, sellerName: 'متجر', commissionOverrideMode: 'percent', commissionOverrideValue: 10 });
    fx.seed('services/svc1', { sellerId: 'w1', price: 300, title: 'خدمة', listingType: 'service', sellerName: 'متجر' });
    for (const id of ['o1', 'o2']) fx.seed('orders/' + id, { buyerId: 'b1', serviceId: 'svc1', listingType: 'service' });
    const notes = () => [...fx.docs.keys()].filter(k => k.startsWith('notifications/')).map(k => fx.get(k)).filter(n => n.title && n.title.includes('اقتربت'));
    const r1 = await api('b1', 'registerOrder', { orderId: 'o1' }); assert.equal(r1.ok, true);
    assert.equal(fx.get('seller_dues/w1').owed, 85);                      // 55 + 10% of 300 = 30 (his own rate, not the global one)
    assert.equal(notes().length, 1);                                       // 85 ≥ 80% of 100 and 55 was below → warned
    assert.equal(fx.get('seller_dues/w1').blockedSince, undefined);        // still under the limit → not blocked
    fx.seed('orders/o3', { buyerId: 'b1', serviceId: 'svc1', listingType: 'service' });
    await api('b1', 'registerOrder', { orderId: 'o3' });                   // 85 → 115: blocks (the block notice, not another warning)
    assert.equal(notes().length, 1); assert.ok(fx.get('seller_dues/w1').blockedSince);
});

test('disabled when the hub is not configured', async () => {
    const saved = { ...env }; delete env.PAYME_URL;
    assert.equal((await api('s1', 'payOnline')).s, 503); assert.equal((await api('s1', 'checkOnline')).enabled, false);
    const cb = await callback({ request: new Request('http://x', { method: 'POST', body: '{}' }), env }); assert.equal(cb.status, 503);
    Object.assign(env, saved);
});
