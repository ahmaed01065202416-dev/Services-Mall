// Admin-only user overview: who can call it, what it returns, what it must never return, and that every view is logged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installFake } from './_fake-env.mjs';
import { onRequest } from '../functions/api/admin-users.js';

const call = (env, body, token, method = 'POST') => onRequest({ env, request: new Request('https://mall.example/api/admin-users', { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: method === 'POST' ? JSON.stringify(body) : undefined }) });

async function world() {
    const w = await installFake(async () => new Response('{}'));
    const { seed } = w;
    seed('users/u9', { name: 'Plain User', email: 'plain@x.com', role: 'user' });
    seed('users/alice123', { name: 'Alice Store', email: 'alice@x.com', role: 'seller', createdAt: '2026-01-02T00:00:00.000Z',
        phone: '01099999999', nationalId: '29901010101010', bankAccount: 'EG1234567890', kycDocUrl: 'https://kyc.example/doc.jpg', fcmToken: 'FCM-SECRET' });
    seed('users/bob_buyer', { name: 'Bob', email: 'bob@x.com', role: 'user' });
    seed('stores/s1', { ownerId: 'alice123', name: 'Alice Shop', status: 'active', categories: ['gifts', 'design'] });
    seed('stores/s2', { ownerId: 'alice123', name: 'Alice Two', status: 'paused' });
    seed('services/p1', { sellerId: 'alice123', storeId: 's1', title: 'Logo design', price: 500, listingType: 'service', category: 'design', active: true, views: 40 });
    seed('services/p2', { sellerId: 'alice123', storeId: 's1', title: 'Mug', price: 90, listingType: 'product', category: 'gifts', active: true, views: 90 });
    seed('services/p3', { sellerId: 'alice123', storeId: 's2', title: 'Old thing', price: 10, listingType: 'product', category: 'gifts', active: false, views: 1 });
    seed('services/z1', { sellerId: 'someone-else', title: 'NOT HERS', price: 1 });
    seed('orders/o1', { sellerId: 'alice123', buyerId: 'bob_buyer', buyerName: 'Bob', serviceTitle: 'Logo design', price: 500, status: 'completed', createdAt: '2026-03-01T10:00:00.000Z' });
    seed('orders/o2', { sellerId: 'alice123', buyerId: 'bob_buyer', buyerName: 'Bob', serviceTitle: 'Mug', price: 90, status: 'pending', createdAt: '2026-03-05T10:00:00.000Z' });
    seed('orders/o3', { sellerId: 'bob_buyer', buyerId: 'alice123', sellerName: 'Bob', serviceTitle: 'Photos', price: 200, status: 'completed', createdAt: '2026-02-01T10:00:00.000Z' });
    seed('seller_dues/alice123', { owed: 35.5, sellerName: 'Alice Shop' });
    seed('trust/alice123', { sellerBlocked: true });
    seed('wallets/alice123', { balance: 120 });
    seed('disputes/d1', { buyerId: 'bob_buyer', sellerId: 'alice123', status: 'open' });
    return w;
}

test('only a verified admin gets in (no token, plain user, wrong method)', async () => {
    const { env } = await world();
    assert.equal((await call(env, { action: 'search', q: 'Ali' })).status, 403);
    assert.equal((await call(env, { action: 'search', q: 'Ali' }, 'tok_u9')).status, 403);
    assert.equal((await call(env, { action: 'profile', uid: 'alice123' }, 'tok_u9')).status, 403);
    assert.equal((await call(env, {}, 'tok_admin1', 'GET')).status, 405);
});

test('search finds users by name prefix, e-mail and uid, with the minimal card only', async () => {
    const { env } = await world();
    const byName = await (await call(env, { action: 'search', q: 'Alice' }, 'tok_admin1')).json();
    assert.deepEqual(byName.users.map((u) => u.uid), ['alice123']);
    const byMail = await (await call(env, { action: 'search', q: 'bob@x.com' }, 'tok_admin1')).json();
    assert.ok(byMail.users.some((u) => u.uid === 'bob_buyer'));
    const byUid = await (await call(env, { action: 'search', q: 'alice123' }, 'tok_admin1')).json();
    assert.ok(byUid.users.some((u) => u.uid === 'alice123'));
    assert.deepEqual(Object.keys(byName.users[0]).sort(), ['avatar', 'createdAt', 'email', 'name', 'role', 'uid']);
    assert.deepEqual((await (await call(env, { action: 'search', q: 'a' }, 'tok_admin1')).json()).users, []);   // too short
});

test('profile: stores, listings, sales, purchases and risk numbers are right and only about that user', async () => {
    const { env } = await world();
    const r = await call(env, { action: 'profile', uid: 'alice123' }, 'tok_admin1');
    assert.equal(r.status, 200);
    const p = await r.json();
    assert.equal(p.user.name, 'Alice Store');
    assert.equal(p.stores.count, 2);
    assert.deepEqual(p.stores.items.map((s) => [s.id, s.listings]).sort(), [['s1', 2], ['s2', 1]]);
    assert.equal(p.selling.listings.count, 3);
    assert.equal(p.selling.listings.active, 2);
    assert.equal(p.selling.listings.top[0].title, 'Mug');                       // most viewed first
    assert.ok(!p.selling.listings.top.some((l) => l.title === 'NOT HERS'));
    assert.deepEqual(p.selling.listings.byType.map((x) => [x.name, x.count]).sort(), [['product', 2], ['service', 1]]);
    assert.equal(p.selling.orders, 2); assert.equal(p.selling.orderValue, 590); assert.equal(p.selling.completed, 1); assert.equal(p.selling.completedValue, 500);
    assert.equal(p.buying.orders, 1); assert.equal(p.buying.orderValue, 200); assert.equal(p.buying.recent[0].title, 'Photos'); assert.equal(p.buying.recent[0].seller, 'Bob');
    assert.equal(p.timeline[0].title, 'Mug');                                  // newest event first
    assert.equal(p.risk.disputesAsSeller, 1); assert.equal(p.risk.sellerBlocked, true); assert.equal(p.risk.duesOwed, 35.5); assert.equal(p.risk.walletBalance, 120);
});

test('profile never leaks private fields (phone, national id, bank, KYC, push token)', async () => {
    const { env } = await world();
    const text = await (await call(env, { action: 'profile', uid: 'alice123' }, 'tok_admin1')).text();
    for (const secret of ['01099999999', '29901010101010', 'EG1234567890', 'kyc.example', 'FCM-SECRET', 'nationalId', 'bankAccount', 'fcmToken']) assert.ok(!text.includes(secret), secret);
});

test('every profile view is written to admin_actions — and no log means no data', async () => {
    const w = await world();
    await call(w.env, { action: 'profile', uid: 'alice123' }, 'tok_admin1');
    const logs = [...w.docs.keys()].filter((k) => k.startsWith('admin_actions/'));
    assert.equal(logs.length, 1);
    const row = w.get(logs[0]);
    assert.equal(row.action, 'view_user_profile'); assert.equal(row.targetUid, 'alice123'); assert.equal(row.performedBy, 'admin1');
    const real = globalThis.fetch;
    globalThis.fetch = (u, i) => String(u).includes('/admin_actions') ? Promise.resolve(new Response('{"error":{}}', { status: 500 })) : real(u, i);
    const r = await call(w.env, { action: 'profile', uid: 'alice123' }, 'tok_admin1');
    globalThis.fetch = real;
    assert.equal(r.status, 500);
    assert.ok(!(await r.text()).includes('Alice'));
});

test('bad input: invalid uid, unknown user, unknown action', async () => {
    const { env } = await world();
    assert.equal((await call(env, { action: 'profile', uid: '../x' }, 'tok_admin1')).status, 400);
    assert.equal((await call(env, { action: 'profile', uid: 'nobody123' }, 'tok_admin1')).status, 404);
    assert.equal((await call(env, { action: 'nope' }, 'tok_admin1')).status, 400);
});

import fs from 'node:fs';
import { FILES } from '../functions/api/admin-tool.js';
const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('the UI is admin-tool only: allow-listed, loaded by the verified loader, absent from public files, CSP-clean', () => {
    assert.ok('admin-users.js' in FILES);
    assert.ok(rd('js/p/a69fd080.js').includes("script('admin-users.js'"));
    assert.ok(fs.existsSync(new URL('../admin-tools/admin-users.js', import.meta.url)));
    assert.ok(!fs.existsSync(new URL('../js/admin-users.js', import.meta.url)));
    const ui = rd('admin-tools/admin-users.js');
    assert.ok(!/\bon(click|change|submit|load)\s*=/.test(ui), 'no inline handlers');
    assert.ok(!/\binnerHTML\s*=\s*[^;]*\b(q\.value|location)\b/.test(ui));
    assert.ok(!rd('index.html').includes('AdminUsers') && !rd('index.html').includes('admin-users'));
});
test('the rate limiter covers the endpoint and the dashboard has the tab', () => {
    assert.ok(/admin-users/.test(rd('functions/_middleware.js')));
    const d = rd('admin-tools/admin-dashboard.js');
    assert.ok(d.includes("adminTab('userprofiles')") && d.includes("tab === 'userprofiles'") && d.includes('AdminUsers.open('));
});
