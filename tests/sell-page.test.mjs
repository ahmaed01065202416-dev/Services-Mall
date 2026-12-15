// node tests/sell-page.test.mjs — the public /sell/ landing page
import fs from 'node:fs';
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log('FAIL', m); } else console.log('ok  ', m); };
const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const h = rd('sell/index.html'), js = rd('js/sell.js');
ok(h.includes('<link rel="canonical" href="https://mall-services.pages.dev/sell/">'), 'canonical /sell/');
ok(/<h1>[^<]+<\/h1>/.test(h) && /ابدأ البيع/.test(h), 'one H1 about selling');
ok(![...h.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*ld\+json)[^>]*>/g)].length, 'no inline scripts (CSP)');
for (const m of h.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)) { try { JSON.parse(m[1]); ok(true, 'JSON-LD parses'); } catch { ok(false, 'JSON-LD parses'); } }
ok(/FAQPage/.test(h) && /BreadcrumbList/.test(h), 'FAQ + breadcrumb structured data');
ok(!/escrow|إسكرو|الضمان المالي|paymob|instapay|فواتيرك|kashier/i.test(h), 'no escrow claim, no company names');
ok(!/201000000000/.test(h), 'no placeholder phone number');
ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(h), 'no emoji (icons only)');
ok((h.match(/data-cta/g) || []).length >= 3 && h.includes('href="/#register"'), 'sign-up buttons point to the app register page');
ok(/\^\[A-Za-z0-9_-\]\{6,128\}\$/.test(js) && js.includes("'?ref='"), 'ref is validated before it is forwarded');
ok(js.includes('/api/launch-offer') && !/\d+%/.test(js.replace(/\/\/.*$/gm, '')), 'offer and commission come from the API, no hardcoded percentage');
ok(/\/sell\/<\/loc>/.test(rd('sitemap-main.xml')) && /^\/sell\/ \/sell\/index\.html 200/m.test(rd('_redirects')), 'in the sitemap and routed');
ok(/href="\/sell\/"/.test(rd('index.html')), 'linked from the home page');
// ref forwarding logic, executed for real
const mkA = () => ({ href: '', setAttribute(k, v) { this[k] = v; } });
const ctas = [mkA()];
const env = { location: { search: '?ref=abc12345' }, URLSearchParams, document: { querySelectorAll: () => ctas, getElementById: () => null }, fetch: () => Promise.reject(new Error('offline')), Array, encodeURIComponent, Date, isNaN };
env.window = env;
new Function('window', 'location', 'URLSearchParams', 'document', 'fetch', 'Array', 'encodeURIComponent', 'Date', 'isNaN', js)(env, env.location, URLSearchParams, env.document, env.fetch, Array, encodeURIComponent, Date, isNaN);
ok(ctas[0].href === '/?ref=abc12345#register', 'valid ref is carried to the register link');
env.location.search = '?ref=<script>'; ctas[0] = mkA();
new Function('window', 'location', 'URLSearchParams', 'document', 'fetch', 'Array', 'encodeURIComponent', 'Date', 'isNaN', js)(env, env.location, URLSearchParams, env.document, env.fetch, Array, encodeURIComponent, Date, isNaN);
ok(ctas[0].href === '/#register', 'an invalid ref is dropped');
process.exit(bad ? 1 : 0);
