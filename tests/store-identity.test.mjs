// Public seller identity = the STORE. The owner's name never reaches a public payload.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isDefaultStoreName, withStore, identityOf, storeIdOf } from '../functions/_shared/store-identity.js';
import { shapeService } from '../functions/api/home-feed.js';
import { planIdentity } from '../functions/api/admin-maintenance.js';
const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('placeholder store names are recognised, real ones are not', () => {
    for (const n of ['متجري', ' متجري ', 'متجرِي', 'My Store', '', null]) assert.equal(isDefaultStoreName(n), true, String(n));
    for (const n of ['متجر النور', 'Nour Digital', 'متجري الرقمي']) assert.equal(isDefaultStoreName(n), false, n);
});
test('withStore: store values in, owner values out; unresolved store → empty, never the owner name', () => {
    const doc = { id: 's1', sellerId: 'u1', storeId: 'u1_2', sellerName: 'Ahmed Hamed', sellerAvatar: 'https://x/me.jpg', title: 'T', email: 'a@b.c' };
    const map = new Map([['u1_2', identityOf({ id: 'u1_2', name: 'متجر النور', logo: 'https://x/logo.png' })]]);
    const ok = withStore(shapeService(doc), map);
    assert.deepEqual([ok.storeId, ok.storeName, ok.storeLogo, ok.storeSlug, ok.sellerName, ok.sellerAvatar], ['u1_2', 'متجر النور', 'https://x/logo.png', 'u1_2', 'متجر النور', 'https://x/logo.png']);
    assert.ok(!JSON.stringify(ok).includes('Ahmed Hamed') && !JSON.stringify(ok).includes('a@b.c') && !JSON.stringify(ok).includes('me.jpg'));
    const miss = withStore(shapeService(doc), new Map());
    assert.equal(miss.sellerName, '') ; assert.ok(!JSON.stringify(miss).includes('Ahmed Hamed'));
    assert.equal(storeIdOf({ sellerId: 'u9' }), 'u9');
});
test('migration plan only touches listings whose seller fields differ, skips unnamed/unknown stores', () => {
    const map = new Map([['u1', identityOf({ id: 'u1', name: 'متجر النور', logo: '' })], ['u2', identityOf({ id: 'u2', name: 'متجري', logo: '' })]]);
    const plan = planIdentity([{ id: 'a', sellerId: 'u1', sellerName: 'Ahmed Hamed' }, { id: 'b', sellerId: 'u1', sellerName: 'متجر النور', sellerAvatar: '' }, { id: 'c', sellerId: 'u2', sellerName: 'X' }, { id: 'd', sellerId: 'zz', sellerName: 'Y' }], map);
    assert.deepEqual(plan.map((p) => p.id), ['a']); assert.equal(plan[0].from.sellerName, 'Ahmed Hamed');
});
test('client: cards use the store badge (real link), writes use the store, default-name stores cannot activate', () => {
    const s = rd('js/services.js'), c = rd('js/constants.js'), r = rd('firestore.rules'), st = rd('js/stores.js');
    assert.ok(s.includes('storeBadgeHtml(s)') && !s.includes('user.displayName || \'\'') && s.includes('isDefaultStoreName(_stDoc.name)'));
    assert.ok(c.includes('href="${href}"') && !c.includes('ui-avatars'));
    assert.ok(r.includes('defaultStoreName(request.resource.data.name)') && st.includes('isDefaultStoreName(patch.name)'));
    assert.ok(!rd('js/p/a69fd080.js').includes('s.sellerAvatar') && !rd('js/services.js').includes('s.sellerAvatar'));
    assert.ok(!rd('js/services.js').includes('يُدار من'));
});

test('orders migration plan touches only sellerName (no avatar field is invented)', () => {
    const map = new Map([['u1', identityOf({ id: 'u1', name: 'متجر النور', logo: 'https://x/l.png' })]]);
    const plan = planIdentity([{ id: 'o1', sellerId: 'u1', sellerName: 'Ahmed Hamed' }, { id: 'o2', sellerId: 'u1', sellerName: 'متجر النور' }], map, { avatar: false });
    assert.deepEqual(plan.map((p) => p.id), ['o1']); assert.deepEqual(Object.keys(plan[0].to), ['sellerName']);
});
