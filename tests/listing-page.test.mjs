// node tests/listing-page.test.mjs — pure parts of /products and /services
import fs from 'node:fs';
import { pickItems, buildListingPage } from '../functions/_shared/listing-page.js';
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log('FAIL', m); } else console.log('ok  ', m); };
const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const docs = [
    { id: 'p1', title: 'حذاء رياضي', listingType: 'product', category: 'clothing', price: 279, createdAt: '2026-12-01T10:00:00Z' },
    { id: 's1', title: 'تصميم شعار', category: 'design', price: 500 },
    { id: 'd1', title: 'قالب رقمي', listingType: 'product', category: 'digital' },
    { id: 'bad id', title: 'x', listingType: 'product', category: 'home' },
    { id: 'p2', title: 'سويتر', listingType: 'product', category: ' clothing ' },
];
const prods = pickItems(docs, 'product');
ok(prods.length === 2 && prods[0].id === 'p1' && prods[1].id === 'p2', 'products: digital + unsafe id dropped');
const svcs = pickItems(docs, 'service');
ok(svcs.length === 1 && svcs[0].id === 's1', 'services: missing listingType counts as service');
const page = buildListingPage(html, { type: 'product', items: prods, site: 'https://mall-services.pages.dev' });
ok(page.includes('<h1>المنتجات</h1>') && page.includes('href="/service/p1"') && page.includes('حذاء رياضي'), 'listing links are in the HTML');
ok(page.includes('rel="canonical" href="https://mall-services.pages.dev/products"'), 'canonical /products');
ok(page.includes('"k":"list"') && page.includes('"v":"product"'), 'boot opens the products tab');
ok(page.includes('"@type":"ItemList"'), 'ItemList JSON-LD');
ok(!/escrow|إسكرو|الضمان المالي|فواتيرك/i.test(page.split('<div id="seoPage"')[1].split('</div>')[0]), 'no payment-claim text in the crawlable block');
const empty = buildListingPage(html, { type: 'service', items: [], site: 'https://mall-services.pages.dev' });
ok(/<meta name="robots" content="noindex,follow">/.test(empty), 'empty list → noindex');
process.exit(bad ? 1 : 0);
