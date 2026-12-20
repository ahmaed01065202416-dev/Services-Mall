// rfetch: retry with exponential backoff + jitter, only where repeating a request is safe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rfetch } from '../functions/_shared/tfetch.js';

const FAST = { base: 1, cap: 4 };
const withFetch = async (script, fn) => {
    const real = globalThis.fetch; let calls = 0;
    globalThis.fetch = async () => { const step = script[Math.min(calls++, script.length - 1)]; if (step instanceof Error) throw step; return new Response('x', { status: step }); };
    try { return await fn(() => calls); } finally { globalThis.fetch = real; }
};

test('GET: 503 then 200 → retried and succeeds', async () => {
    await withFetch([503, 200], async (n) => { const r = await rfetch('https://x.dev/a', {}, FAST); assert.equal(r.status, 200); assert.equal(n(), 2); });
});
test('GET: gives up after the retry budget and returns the last answer', async () => {
    await withFetch([429], async (n) => { const r = await rfetch('https://x.dev/a', {}, { ...FAST, retries: 2 }); assert.equal(r.status, 429); assert.equal(n(), 3); });
});
test('network error is retried, then thrown when it keeps failing', async () => {
    await withFetch([new Error('net'), 200], async (n) => { assert.equal((await rfetch('https://x.dev/a', {}, FAST)).status, 200); assert.equal(n(), 2); });
    await withFetch([new Error('net')], async (n) => { await assert.rejects(rfetch('https://x.dev/a', {}, { ...FAST, retries: 1 })); assert.equal(n(), 2); });
});
test('500 / 400 are not retried (asking again will not help)', async () => {
    for (const st of [500, 400, 403]) await withFetch([st, 200], async (n) => { assert.equal((await rfetch('https://x.dev/a', {}, FAST)).status, st); assert.equal(n(), 1); });
});
test('POST is sent exactly once unless it is declared read-only', async () => {
    await withFetch([503, 200], async (n) => { const r = await rfetch('https://x.dev/a', { method: 'POST' }, FAST); assert.equal(r.status, 503); assert.equal(n(), 1); });
    await withFetch([503, 200], async (n) => { const r = await rfetch('https://x.dev/a', { method: 'POST' }, { ...FAST, idempotent: true }); assert.equal(r.status, 200); assert.equal(n(), 2); });
});
