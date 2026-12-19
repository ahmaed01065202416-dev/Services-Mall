// The products page card is the ONLY product card, and every buy button says the same word.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const rd = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const js = readdirSync(new URL('../js', import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => ['js/' + f, rd('js/' + f)]);
const services = rd('js/services.js'), stores = rd('js/stores.js'), aff = rd('js/affiliate.js');

test('store page draws link (partner) products with the shared products card', () => {
  assert.ok(!/renderStoreProducts/.test(stores + aff), 'the second, different card is gone');
  assert.match(stores, /_renderServiceCards\(items, 'storeProductsGrid', 'storeProductsEmpty'\)/);
  assert.match(stores, /items\.filter\(x => x\.isAffiliate\)/);          // affiliate-type store = its link products
  assert.match(stores, /AffiliateUI\.partnerNote\(\)/);
});

test('buy buttons use one wording: «اشتر» / «Buy»', () => {
  for (const [f, s] of js) {
    assert.ok(!/اشترِ الآن|اشترِ فورًا|اشتري من |Buy now|Buy Now|Buy on /.test(s), f + ' still has an old buy label');
  }
  assert.match(services, /lang !== 'en' \? 'اشتر' : 'Buy'/);
  assert.match(services, /isAr \? 'اشتر' : 'Buy'/);
  assert.match(rd('js/i18n.js'), /'services\.buy_now':\s+'اشتر'/);
  assert.match(rd('js/i18n.js'), /'services\.buy_now':\s+'Buy'/);
});

test('partner products carry the honest «paid on the partner site» note on the product page', () => {
  assert.match(services, /s\.isAffiliate && window\.AffiliateUI \? AffiliateUI\.partnerNote\(\)/);
});

test('every changed script is loaded with a content stamp so browsers never mix old and new files', () => {
  const idx = rd('index.html');
  for (const f of ['i18n', 'store-themes-pro', 'stores', 'services', 'affiliate', 'order-workspace', 'order-print']) {
    assert.match(idx, new RegExp('js/' + f + '\\.js\\?v=[0-9a-f]{8}'), f);
  }
});
