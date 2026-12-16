// Recurring charges: one billing cycle is charged at most ONCE (even if the cron runs twice), a failed renewal is retried
// and finally cancelled after 3 failures, and a buyer cannot open a second subscription to the same service.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installFake } from './_fake-env.mjs';
import { onRequest } from '../functions/api/subscription.js';

let charges = 0, chargeOk = true;
const fx = await installFake(async () => new Response('{}', { status: 404 }));
fx.hooks.external = async (url) => {
    if (String(url).includes('createTokenizationPayRequest')) { charges++; return new Response(JSON.stringify(chargeOk ? { status: 'success' } : { status: 'error', message: 'declined' }), { status: 200 }); }
    return new Response('{}', { status: 404 });
};
const env = { ...fx.env, FAWATERAK_API_KEY: 'k', ADMIN_SECRET: 'sec' };
const call = (body, headers = {}) => onRequest({ env, request: new Request('http://x/api/subscription', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }) });
const charge = () => call({ action: 'chargeDue' }, { 'X-Admin-Token': 'sec' });
const dueSub = (id, extra = {}) => fx.seed(`subscriptions/${id}`, { buyerId: 'b1', sellerId: 's1', serviceId: 'svc1', title: 't', amount: 100, status: 'active', customerToken: 'tok1', failedAttempts: 0, nextBillingDate: new Date(Date.now() - 1000), ...extra });
const field = (id, f) => { const v = fx.get(`subscriptions/${id}`); return v && v[f]; };

test('a cycle is charged once: a second run right after finds nothing due', async () => {
    dueSub('subA'); charges = 0; chargeOk = true;
    const r1 = await (await charge()).json();
    assert.equal(r1.results.find(x => x.id === 'subA').ok, true);
    const r2 = await (await charge()).json();
    assert.equal(charges, 1, 'the card was charged exactly once');
    assert.ok(!r2.results.some(x => x.id === 'subA'), 'not due again');
});

test('a failed renewal is retried (status payment_failed stays in the run) and is cancelled after 3 failures', async () => {
    dueSub('subB'); charges = 0; chargeOk = false;
    await charge();
    assert.equal(field('subB', 'status'), 'payment_failed');
    assert.equal(field('subB', 'failedAttempts'), 1);
    // pretend the retry day arrived (twice more)
    for (let i = 2; i <= 3; i++) { fx.seed('subscriptions/subB', { buyerId: 'b1', sellerId: 's1', serviceId: 'svc1', title: 't', amount: 100, status: 'payment_failed', customerToken: 'tok1', failedAttempts: i - 1, nextBillingDate: new Date(Date.now() - 1000) }); await charge(); }
    assert.equal(field('subB', 'failedAttempts'), 3);
    assert.equal(field('subB', 'status'), 'cancelled');
    assert.equal(charges, 3);
});

test('cannot subscribe twice to the same service', async () => {
    fx.seed('services/svc1', { title: 'اشتراك', price: 100, recurring: true, active: true, sellerId: 'seller1' });
    fx.seed('subscriptions/subC', { buyerId: 'buyer9', sellerId: 'seller1', serviceId: 'svc1', status: 'active', amount: 100 });
    const res = await call({ action: 'subscribe', serviceId: 'svc1' }, { Authorization: 'Bearer tok_buyer9' });
    assert.equal(res.status, 409);
});
