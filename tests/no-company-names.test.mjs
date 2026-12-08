// node tests/no-company-names.test.mjs — payment-company names must not come back into public pages (decision: Dec 2026)
import fs from 'node:fs';
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log('FAIL', m); } else console.log('ok  ', m); };
const NAMES = /paymob|instapay|fawaterak|fawaterk|kashier|فواتيرك|باي ?موب/i;
const files = ['index.html', 'privacy.html', 'privacy/index.html', 'llms.txt', 'sitemap-pages.xml', 'blog/online-payment-guide-egypt/index.html', 'blog/بوابات-الدفع-الالكتروني-مصر/index.html', 'seed-blog.js', 'functions/c/[cat].js', 'functions/service/[id].js', 'functions/_shared/listing-page.js'];
for (const f of files) {
    const s = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    const m = s.match(NAMES);
    ok(!m, `${f}: no company names${m ? ' → ' + m[0] : ''}`);
}
const home = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
ok(!/"@type":"Product"/.test(home), 'home JSON-LD has no Product without price/offers/review (Search Console "Product snippets")');
for (const m of home.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)) { try { JSON.parse(m[1]); } catch { bad++; console.log('FAIL invalid JSON-LD'); } }
const red = fs.readFileSync(new URL('../_redirects', import.meta.url), 'utf8');
ok(/\/blog\/paymob-instapay-guide\s+\/blog\/online-payment-guide-egypt\/\s+301/.test(red), 'old article slug redirects 301 to the new one');
ok(fs.existsSync(new URL('../blog/online-payment-guide-egypt/index.html', import.meta.url)), 'new article exists');
ok(!fs.existsSync(new URL('../blog/paymob-instapay-guide/index.html', import.meta.url)), 'old article folder is gone');
process.exit(bad ? 1 : 0);
