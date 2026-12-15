// An edit has to show up on the next load, not after 3-4 refreshes: per-isolate memory copies are short-lived when the shared
// Cache API exists, the browser never keeps its own copy of the feeds/pages, and a logged-in write can purge the cached copies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { edgeCached } from '../functions/_shared/edge-cache.js';
import { installFake } from './_fake-env.mjs';
import { onRequest as storesApi } from '../functions/api/stores.js';

const ctx = (url) => ({ request: new Request(url, { headers: { 'CF-Connecting-IP': '9.9.9.9' } }), waitUntil: (p) => p });

test('a memory copy is not trusted past 30 s when the shared Cache API exists (it used to live for the whole TTL + SWR)', async () => {
    const store = new Map();
    globalThis.caches = { default: { match: async (k) => store.get(k.url)?.clone(), put: async (k, r) => { store.set(k.url, r); }, delete: async (k) => store.delete(k.url) } };
    let n = 0, now = Date.now();
    const realNow = Date.now; Date.now = () => now;
    try {
        const render = async () => { n++; return new Response('v' + n, { headers: { 'Cache-Control': 'public, s-maxage=120' } }); };
        const o = { params: [], ttl: 120, swr: 180 };
        const u = 'https://x.dev/api/home-feed-fresh-test';
        assert.equal(await (await edgeCached(ctx(u), o, render)).text(), 'v1');
        store.clear();                                      // what a purge does to the shared copy
        now += 10000;
        assert.equal(await (await edgeCached(ctx(u), o, render)).text(), 'v1', 'within 30 s the memory copy still answers');
        now += 25000;                                       // 35 s after the render
        assert.equal(await (await edgeCached(ctx(u), o, render)).text(), 'v2', 'after 30 s the purge is honoured: fresh render, not a stale memory copy');
    } finally { Date.now = realNow; }
});

test('feeds and pages: the browser never keeps its own copy; edge windows are short', () => {
    const rd = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
    assert.match(rd('functions/api/home-feed.js'), /max-age=0, s-maxage=/);
    assert.match(rd('functions/api/services-list.js'), /max-age=0, s-maxage=60/);
    assert.match(rd('functions/_shared/seo-shell.js'), /max-age=0, must-revalidate, s-maxage=120/);
    for (const f of ['functions/api/home-feed.js', 'functions/api/services-list.js', 'functions/_shared/seo-shell.js', 'functions/_shared/listing-page.js']) assert.doesNotMatch(rd(f), /swr: (900|1800)/, f + ' must not serve stale copies for 15-30 min');
});

test('purgeFeed: needs a login, only invalidates caches, and is throttled per user', async () => {
    const fx = await installFake(async () => new Response('{}', { status: 404 }));
    fx.seed('users/seller1', { role: 'seller', name: 'S' });
    const deleted = [];
    globalThis.caches = { default: { match: async () => undefined, put: async () => {}, delete: async (k) => { deleted.push(k.url || String(k)); return true; } } };
    const call = (body, tok = 'tok_seller1') => storesApi({ env: fx.env, request: new Request('https://m.dev/api/stores', { method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify(body) }) });
    assert.equal((await call({ action: 'purgeFeed' }, '')).status, 401, 'anonymous callers are refused');
    const r1 = await call({ action: 'purgeFeed', listingId: 'abc123', storeId: 'st9', category: 'design' });
    assert.equal(r1.status, 200);
    assert.ok((await r1.json()).purged >= 1);
    assert.ok(deleted.some(u => u.endsWith('/api/home-feed?section=bundle')), 'home feed purged');
    assert.ok(deleted.some(u => u.endsWith('/service/abc123')), "the item's own page purged");
    assert.ok(deleted.some(u => u.endsWith('/s/st9')), "the store's page purged");
    const r2 = await (await call({ action: 'purgeFeed' })).json();
    assert.equal(r2.throttled, true, 'a second call within 8 s does nothing');
    const bad = await (await call({ action: 'purgeFeed', listingId: '../../x' }, 'tok_seller2')).json();
    assert.ok(bad.success && !deleted.some(u => u.includes('..')), 'a malformed id never reaches a cache key');
});

test('the client forgets and purges after every listing write', () => {
    const rd = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
    assert.match(rd('js/constants.js'), /window\.freshenAfterWrite = function/);
    for (const [f, n] of [['js/services.js', 2], ['js/seller-dashboard.js', 2], ['admin-tools/admin-dashboard.js', 2]]) assert.ok((rd(f).match(/freshenAfterWrite/g) || []).length >= n, f);
    assert.match(rd('js/stores.js'), /_cacheBust\(o\) \{.*freshenAfterWrite\(o\)/);
});
