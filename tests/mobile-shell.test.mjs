// Mobile shell: bottom bar has 5 items, "التصفّح" opens services+products, header CSS only affects phones.
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const h = read('index.html'), css = read('css/p/mobile-shell.css'), i18n = read('js/i18n.js'), sw = read('sw.js');

const nav = h.slice(h.indexOf('<nav class="md:hidden fixed bottom-0'), h.indexOf('</nav>', h.indexOf('<nav class="md:hidden fixed bottom-0')));
assert.equal((nav.match(/<button /g) || []).length, 5, 'bottom bar must have exactly 5 buttons');
assert.ok(/filterByType\(''\)[^>]*data-mobile-nav="services"/.test(nav), 'browse button opens services with both types');
assert.ok(!/navigateTo\('cart'\)/.test(nav), 'cart lives in the header, not the bottom bar');
assert.ok(!/fa-grid-2/.test(nav), 'fa-grid-2 is not in the bundled Font Awesome → icon would be blank');
assert.ok(/fa-table-cells-large/.test(nav));
// csp.css + mobile-shell.css now ship inside css/bundle-late.css (built by scripts/bundle-css.mjs) — the cascade order must stay csp → mobile-shell
const late = read('css/bundle-late.css');
assert.ok(h.includes('/css/bundle-late.css'), 'index.html links the late bundle');
assert.ok(late.indexOf('==== css/p/mobile-shell.css ====') > late.indexOf('==== css/csp.css ===='), 'mobile-shell.css must load after csp.css');
assert.ok(/'nav\.browse':\s*'التصفّح'/.test(i18n) && /'nav\.browse':\s*'Browse'/.test(i18n), 'i18n key in both languages');
assert.ok(sw.includes('/css/bundle-late.css'));
// every rule is wrapped in a phone-only media query; the bell is not forced visible
const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
assert.ok(!/^\s*nav\./m.test(stripped.replace(/@media[^{]+\{[\s\S]*?\n\}\n/g, '')), 'no unwrapped (all-screens) rules');
assert.ok(/button\.relative\.w-11:not\(\.hidden\)/.test(css), 'must not un-hide the notification bell');
// orders list: card re-layout is CSS-only, phone-only, and never touches the payment-method/other logic in js/orders.js
const ordersBlock = css.slice(css.indexOf('Orders list'));
assert.ok(/@media \(max-width: 639px\)/.test(ordersBlock), 'order-card rules must be phone-only');
assert.ok(/\.order-card > div:first-child > div\.flex-1 \{ display: contents; \}/.test(css), 'info wrapper dissolves into the card grid');
assert.ok(/-webkit-line-clamp: 2/.test(css), 'title wraps to 2 lines instead of overlapping the buttons');
assert.ok(/flex: 1\.6 1 calc\(58% - 4px\)/.test(css), 'two buttons share one row');
// home hero: the grid column must not grow past the screen (the bug that cut the search card at the left edge)
const hero = css.slice(css.indexOf('Home hero'));
assert.ok(/@media \(max-width: 639px\)/.test(hero), 'hero rules are phone-only');
assert.ok(/\.hero \{ grid-template-columns: minmax\(0, 1fr\); \}/.test(hero), 'hero column uses minmax(0,1fr)');
assert.ok(!/\.msearch input \{[^}]*font-size/.test(hero), 'search input stays 16px (smaller makes iOS zoom on focus)');
console.log('mobile-shell: ok');
