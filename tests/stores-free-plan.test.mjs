// A free featured-store package is claimable once per period (it used to stack unlimited days), and the purge endpoint is throttled.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installFake } from './_fake-env.mjs';
import { onRequest } from '../functions/api/stores.js';

const fx = await installFake(async () => new Response('{}', { status: 404 }));
fx.seed('users/seller1', { role: 'seller', name: 'S' });
fx.seed('stores/seller1', { ownerId: 'seller1', name: 'متجر', status: 'active' });
fx.seed('store_plans/free7', { nameAr: 'مجانية', days: 7, price: 0, rank: 1, enabled: true });
const call = (body, uid = 'seller1') => onRequest({ env: fx.env, request: new Request('http://x/api/stores', { method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer tok_' + uid }, body: JSON.stringify(body) }) });

test('a free package works once, then is refused until the period is over', async () => {
    const r1 = await call({ action: 'buyPlan', planId: 'free7' });
    assert.equal(r1.status, 200);
    const until1 = Date.parse(fx.get('stores/seller1').featuredUntil);
    const r2 = await call({ action: 'buyPlan', planId: 'free7' });
    assert.equal(r2.status, 409);
    assert.equal(Date.parse(fx.get('stores/seller1').featuredUntil), until1, 'no extra days were added');
});

test('parallel free claims: exactly one wins', async () => {
    fx.seed('stores/seller2', { ownerId: 'seller2', name: 'متجر2', status: 'active' });
    fx.seed('users/seller2', { role: 'seller', name: 'S2' });
    const res = await Promise.all([1, 2, 3].map(() => call({ action: 'buyPlan', planId: 'free7' }, 'seller2')));
    assert.equal(res.filter(r => r.status === 200).length, 1);
});

test('purge is throttled so it cannot be used to keep the home-feed cache empty', async () => {
    const a = await (await call({ action: 'purge', storeId: 'gone1' })).json();
    const b = await (await call({ action: 'purge', storeId: 'gone2' })).json();
    assert.equal(b.throttled, true);
    assert.ok(a.success);
});
