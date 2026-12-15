// A deleted store must stop being served from the edge cache of the home feed (purgeEdge), and the purge action must refuse live stores.
import test from 'node:test';
import assert from 'node:assert/strict';
import { edgeCached, purgeEdge } from '../functions/_shared/edge-cache.js';

const mk = (url) => ({ request: new Request(url), waitUntil: () => {} });
test('purgeEdge drops the cached home feed so the next read renders fresh', async () => {
    const url = 'https://x.test/api/home-feed?section=stores-test-' + Date.now();
    let renders = 0;
    const render = async () => { renders++; return new Response(JSON.stringify({ n: renders }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=60' } }); };
    const opts = { params: ['section'], cap: 300, ttl: 300, swr: 900, limit: 1000 };
    await edgeCached(mk(url), opts, render);
    await edgeCached(mk(url), opts, render);
    assert.equal(renders, 1, 'second read is served from the cache');
    const n = await purgeEdge([url]);
    assert.ok(n >= 1, 'something was purged');
    await edgeCached(mk(url), opts, render);
    assert.equal(renders, 2, 'after the purge the feed is rendered again (the deleted store is gone)');
});
