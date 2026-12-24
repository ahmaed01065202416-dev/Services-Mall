import test from 'node:test';
import assert from 'node:assert/strict';
import { installFake } from './_fake-env.mjs';
import { isEscrowOn } from '../functions/_shared/escrow-flag.js';

test('concurrent callers share ONE settings read (the middleware starts it before the page renders)', async () => {
    const fx = await installFake(async () => new Response('{}', { status: 404 }));
    fx.seed('settings/platform', { escrow_enabled: true });
    const realFetch = globalThis.fetch; let reads = 0;
    globalThis.fetch = (u, ...a) => { if (String(u).includes('settings/platform') || String(u).includes('settings%2Fplatform')) reads++; return realFetch(u, ...a); };
    try {
        const [a, b, c] = await Promise.all([isEscrowOn(fx.env), isEscrowOn(fx.env), isEscrowOn(fx.env)]);
        assert.deepEqual([a, b, c], [true, true, true]);
        assert.equal(reads, 1, 'three concurrent callers → one Firestore read');
        await isEscrowOn(fx.env);                       // inside the 20 s memo → no new read
        assert.equal(reads, 1);
    } finally { globalThis.fetch = realFetch; }
});
