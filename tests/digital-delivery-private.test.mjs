// Regression (critical): the paid content of a digital product (link / file / code) must NEVER live on the publicly readable
// listing. It is stored in services/{id}/private/delivery; the server copies it into the buyer's order at payment time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFake } from './_fake-env.mjs';
import { finalizePendingPayment } from '../functions/api/payment.js';

const fx = await installFake(async () => new Response('{}', { status: 404 }));
const SECRET = { type: 'link', value: 'https://files.example/secret-download', notes: 'code-1234' };

function seedExistingOrder(svcFields, priv) {
    fx.seed('services/svcD', { title: 'منتج رقمي', price: 100, listingType: 'product', sellerId: 'seller1', active: true, ...svcFields });
    if (priv) fx.seed('services/svcD/private/delivery', priv);
    fx.seed('orders/ordD', { buyerId: 'buyer1', sellerId: 'seller1', serviceId: 'svcD', price: 100, status: 'accepted', paymentStatus: 'no_payment' });
    fx.seed('pending_payments/ppD', {
        status: 'pending', mode: 'existing_order', orderId: 'ordD', uid: 'buyer1', currency: 'EGP', method: 'fawaterak',
        item: { serviceId: 'svcD', title: 'منتج رقمي', price: 100, sellerId: 'seller1', deliveryDays: 3 },
    });
}

test('the secret is delivered from the private subdoc, and the public listing never holds it', async () => {
    seedExistingOrder({ hasDigitalDelivery: true }, { value: SECRET, sellerId: 'seller1' });
    const r = await finalizePendingPayment('ppD', fx.env, { paymentId: 'PAY1', method: 'fawaterak' });
    assert.equal(r.ok, true);
    const order = fx.get('orders/ordD');
    assert.equal(order.status, 'delivered', 'digital product auto-delivers');
    assert.deepEqual(order.digitalDelivery, SECRET, 'buyer order carries the content');
    assert.equal(fx.get('services/svcD').digitalDelivery, undefined, 'public listing must not carry the secret');
});

test('legacy listings (secret still on the doc, pre-migration) keep working', async () => {
    fx.docs.delete('orders/ordD'); fx.docs.delete('pending_payments/ppD'); fx.docs.delete('services/svcD/private/delivery');
    seedExistingOrder({ digitalDelivery: SECRET }, null);
    const r = await finalizePendingPayment('ppD', fx.env, { paymentId: 'PAY2', method: 'fawaterak' });
    assert.equal(r.ok, true);
    assert.equal(fx.get('orders/ordD').status, 'delivered');
});

test('rules: nobody can write the secret onto the public listing; the private doc is owner/admin only', () => {
    const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
    assert.ok(rules.includes("!('digitalDelivery' in request.resource.data)"), 'create must forbid digitalDelivery on the public doc');
    assert.ok(/match \/private\/\{docId\}[\s\S]{0,400}services\/\$\(serviceId\)\)\.data\.sellerId == request\.auth\.uid/.test(rules), 'private delivery doc gated by listing owner');
});

test('the seller UI never writes digitalDelivery to the public listing document', () => {
    const src = readFileSync(new URL('../js/services.js', import.meta.url), 'utf8');
    assert.ok(!/data\.digitalDelivery\s*=\s*digitalDelivery/.test(src));
    assert.ok(/collection\('private'\)\.doc\('delivery'\)/.test(src));
});

test('stock-limited PHYSICAL products also lose one unit per online payment (atomic), and switch off at zero', async () => {
    for (const k of ['orders/ordP', 'pending_payments/ppP', 'services/svcP']) fx.docs.delete(k);
    fx.seed('services/svcP', { title: 'منتج فعلي', price: 50, listingType: 'product', sellerId: 'seller1', active: true, stockLimit: 1 });
    fx.seed('orders/ordP', { buyerId: 'buyer1', sellerId: 'seller1', serviceId: 'svcP', price: 50, status: 'accepted', paymentStatus: 'no_payment' });
    fx.seed('pending_payments/ppP', { status: 'pending', mode: 'existing_order', orderId: 'ordP', uid: 'buyer1', currency: 'EGP', item: { serviceId: 'svcP', title: 'منتج فعلي', price: 50, sellerId: 'seller1', deliveryDays: 3 } });
    const r = await finalizePendingPayment('ppP', fx.env, { paymentId: 'PAYP', method: 'fawaterak' });
    assert.equal(r.ok, true);
    const svc = fx.get('services/svcP');
    assert.equal(svc.stockLimit, 0);
    assert.equal(svc.active, false, 'sold out → listing switched off');
});
