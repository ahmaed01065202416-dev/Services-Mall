// Regression: paying marketing dues used to throw "Cannot set properties of null (setting 'onclick')" and
// the return from the payment page never said what happened. Source-level checks (the app has no DOM runner).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const aff = readFileSync(new URL('../js/affiliate.js', import.meta.url), 'utf8');
const stores = readFileSync(new URL('../js/stores.js', import.meta.url), 'utf8');
const idx = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const body = aff.slice(aff.indexOf('async function renderMarketerTab'), aff.indexOf('function photoGrid'));

test('marketer tab never reaches for elements outside its own container', () => {
  assert.ok(!/document\.getElementById\('aff(New|PayW|PayI)'\)/.test(body), 'use container.querySelector');
  assert.match(body, /container\.isConnected/);
  assert.match(body, /var addBtn = container\.querySelector\('#affNew'\); if \(addBtn\)/);
});

test('my-store reads mkt_payment, opens the dues tab and cleans the address', () => {
  assert.match(stores, /get\('mkt_payment'\)/);
  assert.match(stores, /this\._D\.tab = 'affiliate'/);
  assert.match(stores, /history\.replaceState/);
});

test('changed scripts get a new cache-busting version', () => {
  assert.ok(!idx.includes('stores.js?v=2026-12-11-v30'));
  assert.ok(!idx.includes('affiliate.js?v=2026-12-06-v29b'));
});
