// Listing queries read only the fields they decide with (Firestore `select`) and fetch the FULL documents just for what a page shows.
// These tests make sure that optimisation can never silently drop a field a page needs:
//   1) the SEO renderers (home / list pages) are run on documents that RECORD every property they read — it must stay inside SEO_FIELDS;
//   2) the public JSON endpoints still return the complete listing (description, tags, cover, …) although the scan was light.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installFake } from './_fake-env.mjs';
import { buildHomePage } from '../functions/index.js';
import { buildListingPage, pickItems } from '../functions/_shared/listing-page.js';
import { SEO_FIELDS, LIGHT_FIELDS } from '../functions/_shared/public-listings.js';
import { onRequest as servicesList } from '../functions/api/services-list.js';
import { onRequest as homeFeed } from '../functions/api/home-feed.js';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const ctx = (url, env) => ({ env, request: new Request(url, { headers: { 'CF-Connecting-IP': '9.9.9.' + Math.floor(Math.random() * 200) } }), waitUntil: (p) => p });

// every field a real listing may carry — if a renderer touches any of them outside the allowed list, the test below names it
const FULL = (i, extra = {}) => ({
    id: 'svc' + i, title: 'عنوان ' + i, description: 'وصف ' + i, price: 100 + i, category: 'design', subCategory: 'logo', listingType: i % 2 ? 'product' : 'service',
    featured: i === 1, active: true, createdAt: new Date(Date.UTC(2026, 0, 30 - i)).toISOString(), storeId: 'st1', sellerId: 'u1',
    image: 'https://img.test/' + i + '.jpg', images: ['https://img.test/' + i + '.jpg'], rating: 4.5, reviewCount: 3, orderCount: 7, tags: ['a', 'b'], deliveryTime: 3,
    sellerName: 'x', storeName: 'متجر', views: 10, revisions: 2, ...extra,
});
const recording = (doc, seen) => new Proxy(doc, { get(t, k) { if (typeof k === 'string') seen.add(k); return t[k]; } });

test('SEO pages read only fields inside SEO_FIELDS (a new field used there must be added to the list, or the page prints a blank)', () => {
    const seen = new Set();
    const docs = Array.from({ length: 12 }, (_, i) => recording(FULL(i), seen));
    buildHomePage(html, { site: 'https://x.test', listings: docs, storeLists: { featured: [], rest: [{ id: 'st1', name: 'متجر النور' }] } });
    for (const type of ['product', 'service']) {
        const items = pickItems(docs, type);
        buildListingPage(html, { type, items, site: 'https://x.test', q: '' });
        items.filter((x) => `${x.title || ''} ${x.description || ''}`.toLowerCase().includes('عنوان'));   // the ?q= filter of the list page
    }
    const allowed = new Set([...SEO_FIELDS, 'id']);
    const stray = [...seen].filter((k) => !allowed.has(k) && k !== 'then' && k !== 'toJSON' && k !== 'constructor');
    assert.deepEqual(stray, [], 'a SEO renderer reads fields that the listing query no longer fetches: ' + stray.join(', '));
});

test('services-list: the scan is a light `select` query, the answer still has the full listing, one batchGet for the page', async () => {
    const fx = await installFake(async () => new Response('{}', { status: 404 }));
    const real = globalThis.fetch, calls = [];
    globalThis.fetch = async (url, init = {}) => { let body = null; try { body = init.body ? JSON.parse(init.body) : null; } catch (_) { /* token request is form-encoded */ } calls.push({ url: String(url), body }); return real(url, init); };
    try {
        for (let i = 0; i < 4; i++) fx.seed('services/svc' + i, FULL(i, { createdAt: new Date(Date.UTC(2026, 0, 30 - i)) }));
        fx.seed('services/hidden', FULL(9, { category: 'seo', createdAt: new Date(Date.UTC(2026, 0, 1)) }));   // a removed section stays out
        const r = await servicesList(ctx('https://x.test/api/services-list?type=product', fx.env));
        const j = await r.json();
        assert.equal(j.success, true, JSON.stringify(j).slice(0, 300));
        assert.deepEqual(j.items.map((x) => x.id).sort(), ['svc1', 'svc3']);
        const it = j.items.find((x) => x.id === 'svc1');
        assert.equal(it.description, 'وصف 1'); assert.deepEqual(it.tags, ['a', 'b']); assert.equal(it.deliveryTime, 3); assert.equal(it.image, 'https://img.test/1.jpg');
        assert.ok(!('images' in it));
        const q = calls.filter((c) => c.url.endsWith(':runQuery') && c.body.structuredQuery.from[0].collectionId === 'services');   // (the store-identity lookup queries another collection)
        assert.ok(q.length >= 1 && q.every((c) => c.body.structuredQuery.select && c.body.structuredQuery.select.fields.map((f) => f.fieldPath).sort().join() === [...LIGHT_FIELDS].sort().join()), 'every scan query selects only the light fields');
        const b = calls.filter((c) => c.url.endsWith(':batchGet'));
        assert.equal(b.length, 1, 'the page is read in ONE batchGet'); assert.equal(b[0].body.documents.length, 2);
    } finally { globalThis.fetch = real; }
});

test('home feed sections: chosen from light rows, answered with complete listings', async () => {
    const fx = await installFake(async () => new Response('{}', { status: 404 }));
    for (let i = 0; i < 6; i++) fx.seed('services/svc' + i, FULL(i, { createdAt: new Date(Date.UTC(2026, 0, 30 - i)) }));
    const s = await (await homeFeed(ctx('https://x.test/api/home-feed?section=services', fx.env))).json();
    const p = await (await homeFeed(ctx('https://x.test/api/home-feed?section=products', fx.env))).json();
    assert.deepEqual(s.items.map((x) => x.id).sort(), ['svc0', 'svc2', 'svc4']);
    assert.deepEqual(p.items.map((x) => x.id).sort(), ['svc1', 'svc3', 'svc5']);
    assert.ok(s.items.every((x) => x.description && Array.isArray(x.tags) && x.image.startsWith('https://img.test/')));
});
