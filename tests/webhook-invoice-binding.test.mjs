// Regression: the gateway signature covers InvoiceId+InvoiceKey+PaymentMethod but NOT pay_load. A validly signed webhook must
// not be able to activate an item other than the one its invoice was created for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { installFake } from './_fake-env.mjs';
import { onRequest } from '../functions/api/fawaterak-webhook.js';
import { bindInvoice, invoiceMatches, payloadRef } from '../functions/_shared/invoice-binding.js';

const fx = await installFake(async () => new Response('{}', { status: 404 }));
const KEY = 'test-api-key';
const env = { ...fx.env, FAWATERAK_API_KEY: KEY };
const hook = (payLoad, { invoiceKey = 'inv_key_1', invoiceId = '111' } = {}) => {
    const hashKey = createHmac('sha256', KEY).update(`InvoiceId=${invoiceId}&InvoiceKey=${invoiceKey}&PaymentMethod=card`).digest('hex');
    return onRequest({ env, request: new Request('http://x/api/fawaterak-webhook', { method: 'POST', body: JSON.stringify({ invoice_id: invoiceId, invoice_key: invoiceKey, payment_method: 'card', hashKey, pay_load: payLoad }) }) });
};

test('payloadRef is canonical and ignores unknown keys', () => {
    assert.equal(payloadRef({ orderId: 'A1' }), 'orderId:A1');
    assert.equal(payloadRef({ x: 1 }), null);
    assert.equal(payloadRef(null), null);
});

test('signed invoice bound to order A cannot be replayed for order B', async () => {
    fx.seed('ads/adB', { status: 'pending_payment', price: 500, sellerId: 's1', placementKey: 'p' });
    await bindInvoice(env, 'inv_key_1', { orderId: 'ORDER_A' });
    const res = await hook({ adId: 'adB' });                       // attacker swaps pay_load to an ad the invoice was never made for
    assert.equal(res.status, 400);
    assert.equal(fx.get('ads/adB').status, 'pending_payment', 'the other item must not be activated');
});

test('the matching pay_load passes the binding check; unbound legacy invoices pass unless strict', async () => {
    assert.deepEqual(await invoiceMatches(env, 'inv_key_1', { orderId: 'ORDER_A' }), { ok: true });
    assert.equal((await invoiceMatches(env, 'never_bound', { orderId: 'X' })).ok, true);
    assert.equal((await invoiceMatches({ ...env, FAWATERAK_STRICT_BINDING: 'true' }, 'never_bound', { orderId: 'X' })).ok, false);
    assert.equal((await invoiceMatches(env, 'inv_key_1', { orderId: 'ORDER_B' })).reason, 'mismatch');
});

test('a bad signature is still rejected before anything else', async () => {
    const res = await onRequest({ env, request: new Request('http://x/api/fawaterak-webhook', { method: 'POST', body: JSON.stringify({ invoice_id: '1', invoice_key: 'k', payment_method: 'card', hashKey: 'nope', pay_load: { orderId: 'A' } }) }) });
    assert.equal(res.status, 400);
});
