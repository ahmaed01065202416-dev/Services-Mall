import test from 'node:test';
import assert from 'node:assert/strict';
import { installFake } from './_fake-env.mjs';
import { designFromSettings, injectDesign, escrowResponse } from '../functions/_shared/escrow-flag.js';

test('designFromSettings accepts only the three real designs', () => {
    assert.equal(designFromSettings({ SITE_DESIGN: 'v4' }), 'v4');
    assert.equal(designFromSettings({ SITE_DESIGN: 'mint' }), 'mint');
    assert.equal(designFromSettings({ SITE_DESIGN: '"><script>' }), '');
    assert.equal(designFromSettings({}), '');
    assert.equal(designFromSettings(null), '');
});
test('injectDesign: first <html> tag only, never twice, never for an unknown value', () => {
    const h = '<!DOCTYPE html><html lang="ar" dir="rtl" class="a b"><head></head><body><!-- <html data-design="mint"> --></body></html>';
    const out = injectDesign(h, 'v4');
    assert.ok(out.startsWith('<!DOCTYPE html><html data-design="v4" lang="ar" dir="rtl" class="a b">'));
    assert.equal((out.match(/data-design="v4"/g) || []).length, 1);
    assert.equal(injectDesign(out, 'navy'), out);                       // already has one → untouched
    assert.equal(injectDesign(h, ''), h);
    assert.equal(injectDesign(h, 'evil" onload="x'), h);
});
test('escrowResponse puts the admin design in the home page HTML only', async () => {
    const fx = await installFake(async () => new Response('{}', { status: 404 }));
    fx.seed('settings/platform', { SITE_DESIGN: 'v4', escrow_enabled: false });
    const page = () => new Response('<html lang="ar" class="x"><body>hi</body></html>', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    const home = await escrowResponse(new Request('http://x/'), fx.env, page());
    assert.match(await home.text(), /<html data-design="v4" lang="ar"/);
    const about = await escrowResponse(new Request('http://x/about/'), fx.env, page());
    assert.doesNotMatch(await about.text(), /data-design/);
});
