// Link import: every redirect hop and every image fetch must stay on public https hosts, and bodies are size-capped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installFake } from './_fake-env.mjs';
import { onRequest } from '../functions/api/affiliate.js';

const fx = await installFake(async () => new Response('{}', { status: 404 }));
fx.seed('users/m1', { role: 'seller', name: 'M One' });
const seen = [];
const png = new Uint8Array(3000).fill(7);
fx.hooks.external = async (url) => {
    const u = String(url); seen.push(u);
    if (u === 'https://shop.example/redir') return new Response('', { status: 302, headers: { location: 'https://127.0.0.1/admin' } });
    if (u === 'https://shop.example/p') return new Response('<html><head><meta property="og:title" content="منتج تجريبي"><meta property="og:image" content="https://img.example/a.png"><meta property="og:image" content="https://img.example/redir.png"><meta property="og:image" content="https://img.example/big.png"></head></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    if (u === 'https://img.example/a.png') return new Response(png, { status: 200, headers: { 'content-type': 'image/png' } });
    if (u === 'https://img.example/redir.png') return new Response('', { status: 302, headers: { location: 'https://10.0.0.5/secret.png' } });
    if (u === 'https://img.example/big.png') return new Response(new Uint8Array(400000).fill(1), { status: 200, headers: { 'content-type': 'image/png' } });
    return new Response('nope', { status: 404 });
};
const call = (url) => onRequest({ env: fx.env, request: new Request('http://x/api/affiliate', { method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer tok_m1' }, body: JSON.stringify({ action: 'fetchLink', url }) }) });

test('a redirect to a private address is refused', async () => {
    const res = await call('https://shop.example/redir');
    assert.equal(res.status, 400);
    assert.ok(!seen.some(u => u.includes('127.0.0.1')), 'the private host was never requested');
});

test('image redirects to private hosts are not followed, oversized images are skipped, good images are kept', async () => {
    const res = await call('https://shop.example/p');
    const out = await res.json();
    assert.equal(res.status, 200, JSON.stringify(out));
    assert.ok(!seen.some(u => u.includes('10.0.0.5')), 'never requested the private image host');
    assert.equal(out.found.images.length, 1, 'only the small public image survives');
    assert.ok(out.found.images[0].startsWith('data:image/png;base64,'));
});
