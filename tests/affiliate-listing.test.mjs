// run: node --test tests/affiliate-listing.test.mjs
// External-link products are mirrored into `services` so they appear in the normal listings,
// but they must never be orderable, editable by the client, or leak the external URL.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { listingIdOf, affListingDoc, lightExtras, MIRROR_PHOTO_BUDGET } from '../functions/_shared/affiliate.js';

const P = { title: 'سماعة', description: 'وصف طويل كفاية', category: 'electronics', price: 0, platformName: 'أمازون', image: 'https://x/a.jpg', images: ['https://x/a.jpg', 'https://x/b.jpg'], marketerId: 'u1', marketerName: 'م', storeId: 'u1', active: true, blocked: false };

test('listing id is a safe, deterministic services doc id', () => {
    const id = listingIdOf('3f2b8c1e-aaaa-bbbb-cccc-1234567890ab');
    assert.match(id, /^aff_[A-Za-z0-9]{1,40}$/);
    assert.equal(id, listingIdOf('3f2b8c1e-aaaa-bbbb-cccc-1234567890ab'));
    assert.equal(listingIdOf('../x'), 'aff_x');
});
test('mirror is a product listing flagged as affiliate, with no external url', () => {
    const d = affListingDoc(P, 'pid1');
    assert.equal(d.listingType, 'product'); assert.equal(d.isAffiliate, true); assert.equal(d.affiliateProductId, 'pid1');
    assert.equal(d.sellerId, 'u1'); assert.equal(d.storeId, 'u1'); assert.equal(d.active, true); assert.equal(d.status, 'active');
    assert.deepEqual(d.images, ['https://x/b.jpg']);   // cover lives in `image`, `images` = extras only
    assert.ok(!JSON.stringify(d).match(/externalUrl|"url"/));
});
test('blocked or inactive products are mirrored as hidden', () => {
    assert.equal(affListingDoc({ ...P, blocked: true }, 'p').active, false);
    assert.equal(affListingDoc({ ...P, active: false }, 'p').status, 'inactive');
});
test('server refuses to order / pay / charge dues for affiliate listings', () => {
    for (const f of ['functions/api/payment.js', 'functions/api/dues.js']) assert.match(fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8'), /svc\.isAffiliate/, f);
});
test('rules: clients cannot create, edit or delete affiliate listings', () => {
    const r = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
    assert.match(r, /!\('isAffiliate' in request\.resource\.data\)/);
    assert.match(r, /!resource\.data\.get\('isAffiliate', false\)/);
    assert.ok((r.match(/get\('isAffiliate', false\)/g) || []).length >= 2);
});
test('cards route buyers through the tracking link, not the cart / order modals', () => {
    const s = fs.readFileSync(new URL('../js/services.js', import.meta.url), 'utf8');
    assert.ok((s.match(/AffiliateUI\.order\(/g) || []).length >= 3);
});
test('store page and dashboard do not list the mirrored copy twice', () => {
    const s = fs.readFileSync(new URL('../js/stores.js', import.meta.url), 'utf8');
    assert.ok((s.match(/filter\(x => !x\.isAffiliate\)/g) || []).length >= 2);
});
test('public copy keeps the cover + at most 2 light extras', () => {
    const big = 'data:image/jpeg;base64,' + 'A'.repeat(420000), small = 'data:image/jpeg;base64,' + 'B'.repeat(50000);
    assert.deepEqual(lightExtras('c', ['c', 'x1', 'x2', 'x3']), ['x1', 'x2']);
    const out = lightExtras(small, [small, big, 'u1', 'u2']);   // `big` would blow the budget → skipped, light ones kept
    assert.ok(!out.includes(big)); assert.deepEqual(out, ['u1', 'u2']);
    assert.ok(out.join('').length + small.length <= MIRROR_PHOTO_BUDGET);
});
test('seller dashboard / my-services lists skip mirrored link products', () => {
    for (const f of ['js/seller-dashboard.js', 'js/dashboard.js']) assert.match(fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8'), /isAffiliate/, f);
});
test('site-wide animation: script is loaded, precached and the admin picker is wired', () => {
    const r = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.match(r('index.html'), /js\/site-anim\.js/); assert.match(r('sw.js'), /js\/site-anim\.js/);
    assert.match(r('js/design.js'), /MallDesign_anim\(pbox\.querySelector\('#dsgAnim'\)/);
    assert.match(r('js/site-anim.js'), /settings'\)\.doc\('siteAnim'\)/);
});
test('store dashboard has the insights tab', () => {
    const s = fs.readFileSync(new URL('../js/stores.js', import.meta.url), 'utf8');
    assert.match(s, /\['insights', 'fa-chart-line'/); assert.match(s, /insights: this\._tabInsights/);
});
