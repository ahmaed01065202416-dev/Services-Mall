// Public listing rules: removed sections never reach the public site, the home sections are never empty when listings exist,
// and the pre-rendered homepage carries real content with no account-owner name.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isHiddenListing, isPublic, pickHomeSections, rankStores } from '../functions/_shared/public-listings.js';
import { buildHomePage, pickHome } from '../functions/index.js';
import { cleanQuery } from '../functions/_shared/listing-page.js';
import { REMOVED_CATEGORIES } from '../functions/c/[cat].js';

test('removed sections are hidden, everything else stays', () => {
    for (const d of [{ category: 'seo' }, { category: 'video' }, { category: 'digital', subCategory: '3d' }, { category: 'digital', subCategory: 'ai-assets' }, { category: 'writing', subCategory: 'translation' }])
        assert.equal(isHiddenListing(d), true, JSON.stringify(d));
    for (const d of [{ category: 'writing', subCategory: 'articles' }, { category: 'digital', subCategory: 'templates' }, { category: 'design' }, {}])
        assert.equal(isHiddenListing(d), false, JSON.stringify(d));
    assert.equal(isPublic({ active: true, category: 'seo' }), false);
    assert.equal(isPublic({ active: false, category: 'design' }), false);
});
test('home sections: products and services both filled from one batch (a product-heavy batch no longer empties services)', () => {
    const batch = [...Array.from({ length: 30 }, (_, i) => ({ id: 'p' + i, active: true, listingType: 'product', category: 'digital' })), { id: 's1', active: true, category: 'design' }];
    const h = pickHomeSections(batch);
    assert.equal(h.products.length, 8); assert.equal(h.services.length, 1);
});
test('stores: featured first, then newest; paused excluded', () => {
    const now = Date.now(); const r = rankStores([{ id: 'a', name: 'A' }, { id: 'b', name: 'B', featuredUntil: new Date(now + 1e6).toISOString() }, { id: 'c', name: 'C', status: 'paused' }], now);
    assert.deepEqual(r.featured.map((s) => s.id), ['b']); assert.deepEqual(r.rest.map((s) => s.id), ['a']);
});
test('pre-rendered homepage has real listings and never an owner name', () => {
    const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const out = buildHomePage(html, { site: 'https://x.test', listings: [{ id: 'p1', title: 'قالب متجر', price: 150, category: 'digital', listingType: 'product', storeId: 's1', sellerName: 'Ahmed Hamed', sellerEmail: 'a@b.c' }, { id: 'v1', title: 'تصميم لوجو', category: 'design' }], storeLists: { featured: [], rest: [{ id: 's1', name: 'متجر النور' }] } });
    assert.ok(out.includes('قالب متجر') && out.includes('متجر النور') && out.includes('/service/p1') && out.includes('/s/s1'));
    assert.ok(!/Ahmed Hamed|a@b\.c/.test(out));
    assert.equal((out.match(/<h1\b/g) || []).length, 1);
    assert.equal(pickHome([], { featured: [], rest: [] }).products.length, 0);
});
test('removed categories redirect; search term is sanitised', () => {
    assert.deepEqual(REMOVED_CATEGORIES, { seo: '/c/marketing', video: '/c/design' });
    assert.equal(cleanQuery('  <b>قالب</b>\n\n متجر '.repeat(20)).length <= 60, true);
    assert.equal(cleanQuery(null), '');
});
test('public pages and sitemap no longer mention the removed categories', () => {
    const idx = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    for (const w of ['c/seo', 'c/video', 'فيديو وأنيميشن', 'SEO واستشارات', 'ملفات 3D', 'بوتات AI']) assert.ok(!idx.includes(w), w);
    assert.ok(/c\/seo\s+\/c\/marketing\s+301/.test(fs.readFileSync(new URL('../_redirects', import.meta.url), 'utf8')));
    assert.ok(!/\/c\/(seo|video)/.test(fs.readFileSync(new URL('../sitemap-main.xml', import.meta.url), 'utf8')));
});
