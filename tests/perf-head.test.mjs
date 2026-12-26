// First-load speed guard for index.html (measured on a throttled phone: first paint 4.3 s -> 2.0 s).
// - The ~45 app scripts are `defer` (they used to block the parser), in the SAME order they executed before.
// - No <link rel=preload as=script>: those preloads (Firebase x3, GSAP, ScrollTrigger, mall-home) took the bandwidth the CSS needs for first paint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
// The ~50 app scripts are `type="text/mall-defer"` (js/boot-defer.js starts them in the SAME order right after the first paint) — they count as «deferred».
const scripts = [...html.matchAll(/<script\b([^>]*)\bsrc="([^"]+)"[^>]*>/g)].map(m => ({ tag: m[0], src: m[2], defer: /\sdefer\b/.test(m[0]) || /type="text\/mall-defer"/.test(m[0]) }));

test('no <link rel="preload" as="script"> competing with the render-critical CSS', () => {
    assert.doesNotMatch(html, /<link[^>]*rel="preload"[^>]*as="script"/);
});

test('only the tiny head/boot scripts stay parser-blocking; everything else is deferred', () => {
    const blocking = scripts.filter(s => !s.defer).map(s => s.src.replace(/\?.*$/, ''));
    const allowed = new Set(['/js/csp-shim.js', '/js/theme.js', '/js/design.js']);
    const extra = blocking.filter(s => !allowed.has(s) && !/^\/js\/p\/[0-9a-f]{8}\.js$/.test(s));
    assert.deepEqual(extra, [], 'these scripts block the first paint: ' + extra.join(', '));
    assert.ok(scripts.filter(s => s.defer).length >= 40, 'the app scripts must be deferred');
});

test('deferred scripts keep their original order (loader before dashboards, firebase before app code, home script before dashboards)', () => {
    const order = scripts.filter(s => s.defer).map(s => s.src.replace(/\?.*$/, ''));
    const at = (name) => { const i = order.findIndex(s => s.endsWith(name)); assert.ok(i >= 0, name + ' missing'); return i; };
    assert.ok(at('firebase-app-compat.js') < at('firebase-auth-compat.js') && at('firebase-auth-compat.js') < at('firebase-firestore-compat.js'));
    assert.ok(at('firebase-firestore-compat.js') < at('constants.js'));
    assert.ok(at('constants.js') < at('services.js'));
    assert.ok(at('auth.js') < at('services.js'));
    assert.ok(at('a69fd080.js') < at('moderation.js') && at('moderation.js') < at('dashboard.js') && at('dashboard.js') < at('seller-dashboard.js'));
    assert.ok(at('seller-dashboard.js') < at('gsap.min.js') && at('gsap.min.js') < at('ScrollTrigger.min.js') && at('ScrollTrigger.min.js') < at('mall-home.js'));
});

test('boot-defer.js: loaded deferred, before the first app script; sentry-init stays outside the list', () => {
    const loader = html.indexOf('/js/boot-defer.js'), firstApp = html.indexOf('type="text/mall-defer"');
    assert.ok(loader > 0 && loader < firstApp, 'the loader must come before the first app script');
    assert.match(html.slice(loader - 20, loader + 30), /<script defer src="\/js\/boot-defer\.js/);
    assert.doesNotMatch(html, /<script[^>]*mall-defer[^>]*sentry-init/);
    const js = readFileSync(new URL('../js/boot-defer.js', import.meta.url), 'utf8');
    assert.match(js, /START_AFTER_FIRST_PAINT = true/);
    assert.match(js, /async = false/, 'insertion order must be kept');
    assert.match(js, /setTimeout\(go, 2500\)/, 'never leave the app unloaded');
    assert.match(js, /largest-contentful-paint/, 'waits for the hero to paint');
});
