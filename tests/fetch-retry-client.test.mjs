// js/constants.js → fetchRetry: one careful retry for GET requests (network error / 429 / 503), never for a timeout.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../js/constants.js', import.meta.url), 'utf8');
const start = src.indexOf('async function fetchRetry'), end = src.indexOf('window.fetchRetry = fetchRetry;');
assert.ok(start > 0 && end > start, 'fetchRetry is present in constants.js');
const load = (script) => {
    let calls = 0;
    const sandbox = { window: {}, AbortController, setTimeout: (f) => setTimeout(f, 1), clearTimeout, Math, Object, Promise,
        fetch: async () => { const s = script[Math.min(calls++, script.length - 1)]; if (s instanceof Error) throw s; return { status: s }; } };
    vm.createContext(sandbox);
    vm.runInContext(src.slice(start, end) + '\nwindow.fetchRetry = fetchRetry;', sandbox);
    return { fetchRetry: sandbox.window.fetchRetry, calls: () => calls };
};

test('503 then 200 → retried once and succeeds', async () => { const t = load([503, 200]); assert.equal((await t.fetchRetry('/x')).status, 200); assert.equal(t.calls(), 2); });
test('keeps 503 after the single retry (the caller falls back)', async () => { const t = load([503]); assert.equal((await t.fetchRetry('/x')).status, 503); assert.equal(t.calls(), 2); });
test('network error retried once; 404 / 500 are not retried', async () => {
    let t = load([new TypeError('net'), 200]); assert.equal((await t.fetchRetry('/x')).status, 200); assert.equal(t.calls(), 2);
    for (const st of [404, 500]) { t = load([st, 200]); assert.equal((await t.fetchRetry('/x')).status, st); assert.equal(t.calls(), 1); }
});
test('a timeout (AbortError) is thrown at once, not retried', async () => {
    const e = new Error('aborted'); e.name = 'AbortError';
    const t = load([e, 200]); await assert.rejects(t.fetchRetry('/x')); assert.equal(t.calls(), 1);
});
test('it is only wired to GET reads of the public APIs', () => {
    const uses = [...src.matchAll(/fetchRetry\('([^']+)/g)].map((m) => m[1]);
    assert.ok(uses.length >= 2 && uses.every((u) => u.startsWith('/api/home-feed')), uses.join(','));
});
