// Ads: a PAID image/video ad can be created (it used to crash on svc.title), and a payment that lands after the seller cancelled
// is refunded to the wallet instead of vanishing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installFake } from './_fake-env.mjs';
import { onRequest, activateAdPayment } from '../functions/api/ads.js';

const fx = await installFake(async () => new Response('{}', { status: 404 }));
fx.hooks.external = async (url) => String(url).includes('createInvoiceLink')
    ? new Response(JSON.stringify({ status: 'success', data: { url: 'https://pay.example/inv/1', invoiceKey: 'ik1' } }), { status: 200 })
    : new Response('{}', { status: 404 });
const env = { ...fx.env, FAWATERAK_API_KEY: 'k' };
fx.seed('users/seller1', { role: 'seller', name: 'Seller One', email: 's@x' });
fx.seed('ad_placements/home', { nameAr: 'الرئيسية', enabled: true, allowedKinds: ['banner', 'service'], requiresPayment: true, slots: 3, pricing: [{ days: 7, price: 100 }] });

test('a paid media (image) ad creates a gateway invoice instead of crashing', async () => {
    const res = await onRequest({ env, request: new Request('http://x/api/ads', { method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer tok_seller1' },
        body: JSON.stringify({ action: 'create', kind: 'media', mediaType: 'image', imageUrl: 'https://img.example/a.png', title: 'عرض', placementKey: 'home', days: 7 }) }) });
    const out = await res.json();
    assert.equal(res.status, 200, JSON.stringify(out));
    assert.equal(out.redirectUrl, 'https://pay.example/inv/1');
    assert.equal(fx.get(`ads/${out.adId}`).status, 'pending_payment');
    assert.equal(fx.get('gateway_invoices/ik1').ref, `adId:${out.adId}`, 'invoice is bound to this ad');
});

test('a payment that arrives after the ad was cancelled goes back to the seller wallet', async () => {
    fx.seed('ads/adLate', { sellerId: 'seller1', status: 'cancelled', paid: false, price: 100, kind: 'media', placementKey: 'home', days: 7 });
    fx.seed('wallets/seller1', { balance: 0 });
    const r = await activateAdPayment(env, 'adLate', 'INV9');
    assert.equal(r.refunded, true);
    assert.equal(fx.get('ads/adLate').refunded, true);
    assert.equal(fx.get('wallets/seller1').balance, 100);
    assert.equal(fx.get('ads/adLate').status, 'cancelled', 'the ad itself stays cancelled');
});
