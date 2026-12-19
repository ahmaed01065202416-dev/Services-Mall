// Regression (found by desloppify review): with no gateway key, a subscription must NOT activate for free unless ALLOW_SIMULATED_PAYMENTS=true.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installFake } from './_fake-env.mjs';
import { onRequest } from '../functions/api/subscription.js';

const fx = await installFake(async () => new Response('{}', { status: 404 }));
fx.seed('services/svc1', { title: 'اشتراك', price: 100, recurring: true, active: true, sellerId: 'seller1' });
const subscribe = (env) => onRequest({ env, request: new Request('http://x/api/subscription', { method: 'POST', headers: { Authorization: 'Bearer tok_buyer1', 'content-type': 'application/json' }, body: JSON.stringify({ action: 'subscribe', serviceId: 'svc1' }) }) });
const subs = () => [...fx.docs.keys()].filter(k => k.startsWith('subscriptions/'));
const statusOf = (k) => { const f = fx.docs.get(k).fields.status; return f && f.stringValue; };

test('no FAWATERAK_API_KEY and no explicit opt-in: refused, nothing is left active', async () => {
    const res = await subscribe({ ...fx.env, FAWATERAK_API_KEY: '', ALLOW_SIMULATED_PAYMENTS: '' });
    assert.equal(res.status, 500);
    assert.ok(subs().length >= 1);
    for (const k of subs()) assert.notEqual(statusOf(k), 'active', 'a subscription was activated without any payment');
});

test('explicit demo opt-in still works (local development)', async () => {
    const res = await subscribe({ ...fx.env, FAWATERAK_API_KEY: '', ALLOW_SIMULATED_PAYMENTS: 'true' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).simulated, true);
});
