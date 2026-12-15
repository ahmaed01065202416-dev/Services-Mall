// Whatever a handler puts in Access-Control-Allow-Origin ('*' fallbacks, or a comma list), the middleware answers a single, allowed origin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hardenResponse } from '../functions/_shared/security-headers.js';

const req = (origin) => new Request('https://mall-services.pages.dev/api/subscription', { method: 'POST', headers: origin ? { Origin: origin } : {} });
const handler = (v) => new Response('{}', { headers: { 'Access-Control-Allow-Origin': v } });

test("'*' from a handler never reaches the browser", () => {
    for (const env of [{}, { ALLOWED_ORIGINS: 'https://mall-services.pages.dev' }]) {
        const h = hardenResponse(req('https://evil.example'), env, handler('*')).headers;
        assert.notEqual(h.get('Access-Control-Allow-Origin'), '*');
        assert.notEqual(h.get('Access-Control-Allow-Origin'), 'https://evil.example');
        assert.match(h.get('Vary') || '', /Origin/);
    }
});
test('an allowed origin is echoed back; a comma list is never sent as-is', () => {
    const env = { ALLOWED_ORIGINS: 'https://mall-services.pages.dev,https://shop.example' };
    const h = hardenResponse(req('https://shop.example'), env, handler(env.ALLOWED_ORIGINS)).headers;
    assert.equal(h.get('Access-Control-Allow-Origin'), 'https://shop.example');
    const h2 = hardenResponse(req('https://evil.example'), env, handler(env.ALLOWED_ORIGINS)).headers;
    assert.equal(h2.get('Access-Control-Allow-Origin'), 'https://mall-services.pages.dev');
});
