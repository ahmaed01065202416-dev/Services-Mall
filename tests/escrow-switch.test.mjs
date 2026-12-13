// The Escrow switch: OFF by default; with it off the escrow markup is REMOVED from the HTML that is sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { escrowFromSettings, transformEscrow, removeByClass } from '../functions/_shared/escrow-flag.js';
const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('default is OFF; the new key wins; the old key only counts while the new one was never saved', () => {
    assert.equal(escrowFromSettings(null), false); assert.equal(escrowFromSettings({}), false);
    assert.equal(escrowFromSettings({ escrow_enabled: true }), true);
    assert.equal(escrowFromSettings({ escrow_enabled: false, LEGACY_ESCROW_ENABLED: true }), false);
    assert.equal(escrowFromSettings({ LEGACY_ESCROW_ENABLED: true }), true);
    assert.equal(escrowFromSettings({ escrow_enabled: 'true' }), false === true);   // not a boolean → falls to the legacy key (absent)
});
test('removeByClass drops nested subtrees and keeps balance', () => {
    const h = '<p>a</p><div class="x if-escrow"><div><span>in</span></div><i></i></div><p>b</p><span class="if-escrow">s</span>c';
    assert.equal(removeByClass(h, 'if-escrow'), '<p>a</p><p>b</p>c');
});
const PAGES = ['index.html', 'about/index.html', 'contact/index.html', 'terms/index.html', 'terms.html', 'refund-policy/index.html', 'sell/index.html', 'blog/freelancing-egypt-2025/index.html', 'blog/digital-marketing-arabic/index.html', 'blog/web-design-trends-2025/index.html'];
test('OFF: no escrow wording survives in the sent HTML of any public page', () => {
    for (const f of PAGES) {
        const out = transformEscrow(rd(f), false).replace(/escrow-badge-hidden/g, '');   // the switch's own marker class on <html> is not user-visible wording
        assert.ok(!/escrow|إسكرو|اسكرو|فلوسك محجوزة|خزينة ضمان|حماية الدفع|الضمان المالي|نزاع تلقائي|الدفع الآمن/i.test(out.replace(/<script[^>]*>[\s\S]*?<\/script>/g, '')), f + ': ' + (out.match(/.{40}(escrow|فلوسك محجوزة|حماية الدفع|الضمان المالي|الدفع الآمن).{40}/i) || [''])[0]);
    }
    const home = transformEscrow(rd('index.html'), false);
    assert.ok(/<html[^>]*class="[^"]*trust-off/.test(home) && home.includes('الدفع يتم مباشرة بينك وبين التاجر') && home.includes('والمنصة ليست طرفاً في عملية الدفع'));
});
test('ON: the escrow parts are back and the direct-payment-only parts are gone', () => {
    const home = transformEscrow(rd('index.html'), true);
    assert.ok(home.includes('Escrow') && !home.includes('دفع مباشر بينك وبين التاجر') && !/<html[^>]*trust-off/.test(home));
    assert.ok(/نظام الضمان المالي/.test(transformEscrow(rd('terms/index.html'), true)));
});
test('server refuses new escrow payments unless the single switch is on', () => {
    const p = rd('functions/api/payment.js');
    assert.equal((p.match(/if \(!escrowFromSettings\(_cfg\)\) return json\(403/g) || []).length, 1);
    assert.ok(!/LEGACY_ESCROW_ENABLED !== true\) return json/.test(p));
});
