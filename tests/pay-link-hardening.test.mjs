// The secret pay link: not indexable, no referrer leak, and the public endpoint cannot choose the amount or payer phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('pay-dues.html is noindex + no-referrer and robots.txt disallows it', () => {
    const h = rd('pay-dues.html');
    assert.ok(h.includes('content="noindex, nofollow"') && h.includes('<meta name="referrer" content="no-referrer">'));
    assert.ok(/Disallow: \/pay-dues\.html/.test(rd('robots.txt')));
});
test('dues-link opens the payment with NO client-chosen amount/phone', () => {
    const s = rd('functions/api/dues-link.js');
    assert.ok(s.includes('openPayment(env, link.sellerId, {})'));
    assert.ok(!/body\.|b\.amount|b\.phone/.test(s.replace(/b && b\.token/g, '')));
});
