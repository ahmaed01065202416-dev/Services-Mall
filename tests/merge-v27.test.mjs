import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('home hero: the search card (tabs + search box + «الأكثر طلباً» chips) is gone', () => {
  const h = read('index.html');
  for (const k of ['class="msearch"', 'heroSearchInput', 'heroTabGroup', 'switchHeroSearch', 'الأكثر طلباً:', 'id="mb-msearch"'])
    assert.ok(!h.includes(k), k + ' must not be in index.html');
  assert.ok(h.includes('id="md-acts"') && h.includes('id="md-vis"'), 'the rest of the hero is intact');
});

test('merge: V24 work survives next to the parallel V25/V26 work', () => {
  const s = read('js/stores.js');
  assert.match(s, /\['insights', 'fa-chart-line'/); assert.match(s, /insights: this\._tabInsights/); assert.match(s, /async _tabInsights/);
  assert.match(s, /\['orders', 'fa-inbox'/); assert.match(s, /_tabOrders\(body, st\)/); assert.match(s, /setSortMode/);
  const r = read('firestore.rules');
  for (const k of ['order_archive', 'seller_pay_public', "'digital'", 'storePin']) assert.ok(r.includes(k), k);
  assert.ok(!/ومدفوعاتك محمية بنظام Escrow/.test(read('js/i18n.js')), 'direct-sale wording is not reverted');
  assert.match(read('js/i18n.js'), /'orders\.title':\s+'مشترياتي'/);
});

test('merge: new files are wired (taxonomy before services, content-policy routes, moderation endpoint)', () => {
  const h = read('index.html');
  assert.ok(h.indexOf('js/taxonomy.js') > 0 && h.indexOf('js/taxonomy.js') < h.indexOf('js/services.js'));
  assert.match(read('_redirects'), /\/content-policy \/content-policy\/index\.html 200/);
  assert.match(read('functions/api/moderate-image.js'), /onRequest/);
  assert.match(read('js/constants.js'), /async function uploadFile\(/);
});
