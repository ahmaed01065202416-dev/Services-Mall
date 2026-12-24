import test from 'node:test';
import assert from 'node:assert/strict';
import { installFake } from './_fake-env.mjs';
import { onRequest as duesApi } from '../functions/api/dues.js';

const fx = await installFake(async () => new Response('{}', { status: 404 }));
const { env } = fx;
const api = (uid, action, data = {}) => duesApi({ request: new Request('http://x/api/dues', { method: 'POST', headers: { Authorization: 'Bearer tok_' + uid, 'content-type': 'application/json' }, body: JSON.stringify({ action, ...data }) }), env }).then(async r => ({ s: r.status, ...(await r.json()) }));
const IMG = 'data:image/jpeg;base64,' + 'A'.repeat(4000);

const seed = () => {
    fx.seed('users/seller1', { displayName: 'تاجر', role: 'seller' });
    fx.seed('services/svc1', { title: 'سماعة', price: 200, sellerId: 'seller1', listingType: 'product', category: 'electronics', shippingMode: 'online', shippingFee: 30 });
    fx.seed('orders/ord1', { buyerId: 'buyer1', sellerId: 'seller1', serviceId: 'svc1', serviceTitle: 'سماعة', sellerName: 'متجر الصوت', listingType: 'product', paymentMode: 'direct', status: 'pending', price: 1 });
};
seed();

test('savePayInfo: advance/deposit need a number, cod needs a cash option, deposit needs a valid percent', async () => {
    assert.equal((await api('seller1', 'savePayInfo', { payTiming: 'advance' })).s, 400);
    assert.equal((await api('seller1', 'savePayInfo', { payTiming: 'cod' })).s, 400);
    assert.equal((await api('seller1', 'savePayInfo', { payTiming: 'deposit', vodafone: '01012345678', depositPercent: 0 })).s, 400);
    assert.equal((await api('seller1', 'savePayInfo', { payTiming: 'deposit', vodafone: '01012345678', depositPercent: 100 })).s, 400);
    assert.equal((await api('seller1', 'savePayInfo', { payTiming: 'nonsense', vodafone: '010' })).s, 400);
    const ok = await api('seller1', 'savePayInfo', { payTiming: 'deposit', vodafone: '01012345678', depositPercent: 25, cashDelivery: true });
    assert.equal(ok.s, 200);
    const saved = fx.get('seller_pay_info/seller1');
    assert.equal(saved.payTiming, 'deposit'); assert.equal(saved.depositPercent, 25); assert.equal(saved.cashDelivery, false);   // cash flags cleared for advance/deposit
});

test('orderPayPage: deposit amounts come from the LISTING (price 200 + 30 shipping), not the order copy', async () => {
    const r = await api('buyer1', 'orderPayPage', { orderId: 'ord1' });
    assert.equal(r.s, 200);
    assert.equal(r.info.needsPayment, true);
    assert.deepEqual([r.amounts.total, r.amounts.payNow, r.amounts.remaining, r.amounts.depositPercent], [230, 57.5, 172.5, 25]);
    assert.equal(r.seller.name, 'متجر الصوت'); assert.equal(r.order.title, 'سماعة'); assert.equal(r.proof.exists, false);
    assert.equal(r.info.cashDelivery, false);
});

test('orderPayPage: a stranger is refused, the owner is not', async () => {
    assert.equal((await api('stranger', 'orderPayPage', { orderId: 'ord1' })).s, 403);
    assert.equal((await api('seller1', 'orderPayPage', { orderId: 'ord1' })).s, 200);
});

test('cash-on-delivery owner: no payment page (needsPayment=false) and the cash line is shown', async () => {
    fx.seed('seller_pay_info/seller1', { vodafone: '01012345678', payTiming: 'cod', cashDelivery: true });
    const r = await api('buyer1', 'orderPayPage', { orderId: 'ord1' });
    assert.equal(r.info.needsPayment, false); assert.equal(r.info.cashDelivery, true); assert.equal(r.amounts.payNow, 0);
    // an owner who never saved a timing keeps the old meaning
    fx.seed('seller_pay_info/seller1', { vodafone: '01012345678', cashDelivery: true });
    assert.equal((await api('buyer1', 'orderPayPage', { orderId: 'ord1' })).info.needsPayment, false);
    fx.seed('seller_pay_info/seller1', { vodafone: '01012345678', payTiming: 'advance' });
    const adv = await api('buyer1', 'orderPayPage', { orderId: 'ord1' });
    assert.equal(adv.info.needsPayment, true); assert.equal(adv.amounts.payNow, 230);
});

test('proof upload: only the buyer, only small images, replaceable until confirmed', async () => {
    assert.equal((await api('seller1', 'submitOrderProof', { orderId: 'ord1', image: IMG })).s, 403);
    assert.equal((await api('buyer1', 'submitOrderProof', { orderId: 'ord1', image: 'https://evil.test/a.jpg' })).s, 400);
    assert.equal((await api('buyer1', 'submitOrderProof', { orderId: 'ord1', image: 'data:image/jpeg;base64,' + 'A'.repeat(160000) })).s, 400);
    const ok = await api('buyer1', 'submitOrderProof', { orderId: 'ord1', image: IMG, method: 'vodafone', ref: 'TX123' });
    assert.equal(ok.s, 200);
    assert.equal(fx.get('order_proofs/ord1').status, 'pending');
    assert.equal(fx.get('orders/ord1').paymentProofStatus, 'pending');
    assert.equal(fx.count('order_proofs'), 1);
    assert.equal((await api('buyer1', 'submitOrderProof', { orderId: 'ord1', image: IMG })).s, 200);     // replace: still ONE document
    assert.equal(fx.count('order_proofs'), 1);
    assert.ok([...fx.docs.keys()].some(k => k.startsWith('notifications/')), 'the owner is notified');
});

test('proof is readable by buyer/owner only, and the owner reviews it', async () => {
    assert.equal((await api('stranger', 'orderProof', { orderId: 'ord1' })).s, 403);
    const p = await api('seller1', 'orderProof', { orderId: 'ord1' });
    assert.equal(p.exists, true); assert.equal(p.image, IMG); assert.equal(p.method, '');
    assert.equal((await api('buyer1', 'reviewOrderProof', { orderId: 'ord1', decision: 'confirm' })).s, 403);   // the buyer cannot confirm his own payment
    assert.equal((await api('seller1', 'reviewOrderProof', { orderId: 'ord1', decision: 'reject' })).s, 400);   // a reason is required
    assert.equal((await api('seller1', 'reviewOrderProof', { orderId: 'ord1', decision: 'reject', reason: 'الصورة مش واضحة' })).s, 200);
    assert.equal(fx.get('orders/ord1').paymentProofStatus, 'rejected');
    assert.equal((await api('buyer1', 'submitOrderProof', { orderId: 'ord1', image: IMG })).s, 200);            // after a rejection he can upload again
    assert.equal((await api('seller1', 'reviewOrderProof', { orderId: 'ord1', decision: 'confirm' })).s, 200);
    assert.equal(fx.get('order_proofs/ord1').status, 'confirmed');
    assert.equal((await api('buyer1', 'submitOrderProof', { orderId: 'ord1', image: IMG })).s, 409);           // confirmed → locked
});

test('a held order stays invisible to its owner, and closed orders refuse new proofs', async () => {
    fx.seed('orders/ord2', { buyerId: 'buyer1', sellerId: '', heldSellerId: 'seller1', heldForDues: true, serviceId: 'svc1', serviceTitle: 'x', listingType: 'product', paymentMode: 'direct', status: 'pending' });
    assert.equal((await api('seller1', 'orderPayPage', { orderId: 'ord2' })).s, 403);
    assert.equal((await api('buyer1', 'orderPayPage', { orderId: 'ord2' })).s, 200);
    fx.seed('orders/ord3', { buyerId: 'buyer1', sellerId: 'seller1', serviceId: 'svc1', serviceTitle: 'x', listingType: 'product', paymentMode: 'direct', status: 'cancelled' });
    assert.equal((await api('buyer1', 'submitOrderProof', { orderId: 'ord3', image: IMG })).s, 409);
    fx.seed('orders/ord4', { buyerId: 'buyer1', sellerId: 'seller1', serviceId: 'svc1', serviceTitle: 'x', listingType: 'product', paymentMode: 'online', status: 'pending' });
    assert.equal((await api('buyer1', 'submitOrderProof', { orderId: 'ord4', image: IMG })).s, 400);          // only direct-payment orders
});

// ── store cart: quantities + ONE payment page / ONE proof for several orders of the same store ────────────────────
test('quantity: commission and sales use price × quantity, capped by stock; the clamped value is written back', async () => {
    fx.seed('seller_dues/q1', { owed: 0, totalAccrued: 0, totalSales: 0, sellerName: 'متجر' });
    fx.seed('services/qa', { sellerId: 'q1', price: 100, title: 'A', listingType: 'product', category: 'x', sellerName: 'متجر', stockLimit: 3, shippingMode: 'online', shippingFee: 20 });
    fx.seed('services/qb', { sellerId: 'q1', price: 50, title: 'B', listingType: 'product', category: 'x', sellerName: 'متجر', shippingMode: 'cod', shippingFee: 15 });
    fx.seed('services/qz', { sellerId: 'q1', price: 10, title: 'Z', listingType: 'product', category: 'x', sellerName: 'متجر', stockLimit: 0 });
    fx.seed('orders/qa1', { buyerId: 'cb', sellerId: 'q1', serviceId: 'qa', serviceTitle: 'A', sellerName: 'متجر', listingType: 'product', status: 'accepted', price: 100, quantity: 50, cartId: 'c1' });
    fx.seed('orders/qb1', { buyerId: 'cb', sellerId: 'q1', serviceId: 'qb', serviceTitle: 'B', sellerName: 'متجر', listingType: 'product', status: 'accepted', price: 50, quantity: 2, cartId: 'c1' });
    fx.seed('orders/qz1', { buyerId: 'cb', sellerId: 'q1', serviceId: 'qz', serviceTitle: 'Z', sellerName: 'متجر', listingType: 'product', status: 'accepted', price: 10, quantity: 1 });
    assert.equal((await api('cb', 'registerOrder', { orderId: 'qa1' })).ok, true);
    assert.equal(fx.get('orders/qa1').quantity, 3);                       // 50 asked, stock 3
    assert.equal(fx.get('dues_orders/qa1').base, 300);                    // 100 × 3
    assert.equal(fx.get('seller_dues/q1').totalSales, 300);
    assert.equal(fx.get('services/qa').stockLimit, 0);                    // decremented by the quantity, not by 1
    assert.equal((await api('cb', 'registerOrder', { orderId: 'qb1' })).ok, true);
    assert.equal(fx.get('dues_orders/qb1').base, 100);                    // 50 × 2
    assert.equal((await api('cb', 'registerOrder', { orderId: 'qz1' })).s, 409);   // sold out
});

test('cart page: one total for several orders (cod shipping excluded), deposit on the sum, one proof for all', async () => {
    fx.seed('seller_pay_info/q1', { vodafone: '01012345678', payTiming: 'deposit', depositPercent: 20 });
    assert.equal((await api('stranger', 'cartPayPage', { orderIds: ['qa1', 'qb1'] })).s, 403);
    fx.seed('orders/other', { buyerId: 'cb', sellerId: 'someone-else', serviceId: 'qa', paymentMode: 'direct', status: 'accepted' });
    assert.equal((await api('cb', 'cartPayPage', { orderIds: ['qa1', 'other'] })).s, 400);          // different store
    const r = await api('cb', 'cartPayPage', { orderIds: ['qa1', 'qb1'] });
    assert.equal(r.s, 200); assert.equal(r.lines.length, 2);
    // A: 100×3 + 20 online shipping = 320 ; B: 50×2, shipping is cash to the courier = 100 → total 420, deposit 20% = 84
    assert.deepEqual([r.amounts.total, r.amounts.payNow, r.amounts.remaining], [420, 84, 336]);
    assert.equal(r.lines[0].quantity, 3); assert.equal(r.info.needsPayment, true);
    const up = await api('cb', 'submitOrderProof', { orderIds: ['qa1', 'qb1'], image: IMG });
    assert.equal(up.s, 200); assert.equal(fx.count('order_proofs') >= 1, true);
    assert.deepEqual(fx.get('order_proofs/qa1').orderIds, ['qa1', 'qb1']);
    assert.equal(fx.get('orders/qb1').paymentProofStatus, 'pending'); assert.equal(fx.get('orders/qb1').proofRef, 'qa1');
    const seen = await api('q1', 'orderProof', { orderId: 'qb1' });                                  // the owner opens ANY order of the cart
    assert.equal(seen.exists, true); assert.equal(seen.count, 2);
    assert.equal((await api('q1', 'reviewOrderProof', { orderId: 'qb1', decision: 'confirm' })).s, 200);
    assert.equal(fx.get('orders/qa1').paymentProofStatus, 'confirmed'); assert.equal(fx.get('orders/qb1').paymentProofStatus, 'confirmed');
});

test('a forged proofRef on an order never exposes or overwrites another order\'s proof', async () => {
    fx.seed('orders/evil', { buyerId: 'villain', sellerId: 'q1', serviceId: 'qb', serviceTitle: 'x', listingType: 'product', paymentMode: 'direct', status: 'accepted', proofRef: 'qa1' });
    const read = await api('villain', 'orderProof', { orderId: 'evil' });
    assert.equal(read.exists, false);                                           // qa1's proof does not list "evil" → ignored
    const before = fx.get('order_proofs/qa1').image;
    assert.equal((await api('villain', 'submitOrderProof', { orderId: 'evil', image: IMG + 'B' })).s, 200);
    assert.equal(fx.get('order_proofs/qa1').image, before);                     // the real proof is untouched
    assert.ok(fx.get('order_proofs/evil'));                                     // his upload went to his OWN proof document
});
