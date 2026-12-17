// Site-wide UI guard: no button without a real action or a readable name, one order form with optional details.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const walk = (d, out = []) => { for (const n of readdirSync(join(root, d))) { const p = d ? d + '/' + n : n; if (statSync(join(root, p)).isDirectory()) { if (!['node_modules', '.git', 'functions', 'docs'].includes(n)) walk(p, out); } else out.push(p); } return out; };
const all = walk('');
const jsFiles = all.filter((f) => f.startsWith('js/') && f.endsWith('.js') && !f.startsWith('js/vendor'));
const htmlFiles = all.filter((f) => f.endsWith('.html'));
const src = Object.fromEntries([...jsFiles, ...htmlFiles].map((f) => [f, readFileSync(join(root, f), 'utf8')]));
const extraJs = all.filter((f) => f.startsWith('admin-tools/') && f.endsWith('.js'));
const alljs = [...jsFiles, ...htmlFiles].map((f) => src[f]).concat(extraJs.map((f) => readFileSync(join(root, f), 'utf8'))).join('\n');   // helpers can live in a page or in admin-tools

test('every data-on-* handler points at a function that exists', () => {
  const builtin = new Set(['document', 'event', 'this', 'window', 'history', 'location', 'navigator']);
  const refs = new Map();
  for (const [f, t] of Object.entries(src)) for (const m of t.matchAll(/data-on-(?:click|change|input|submit|keydown|keyup)="\s*([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\s*\(/g)) refs.set(m[1] + '.' + m[2], f);
  const missing = [];
  for (const [k, f] of refs) {
    const [o, m] = k.split('.');
    if (builtin.has(o)) continue;
    const objOk = new RegExp(`(window\\.${o}\\s*=|window\\['${o}'\\]\\s*=|(?:const|let|var)\\s+${o}\\s*=|function\\s+${o}\\b)`).test(alljs);
    const mOk = new RegExp(`(^|\\s)(async\\s+)?${m}\\s*\\([^)]*\\)\\s*\\{|\\b${m}\\s*:\\s*(async\\s*)?(function|\\(|[A-Za-z_$])|\\b${m}\\s*=\\s*(async\\s*)?(function|\\()`, 'm').test(alljs);
    if (!objOk || !mOk) missing.push(k + ' (' + f + ')');
  }
  assert.deepEqual(missing, []);
});

test('icon-only buttons always carry a readable name (aria-label + title)', () => {
  const bad = [];
  for (const [f, t] of Object.entries(src)) for (const m of t.matchAll(/<button\b([^>]*)>\s*(<i\b[^>]*><\/i>|×|&times;|✕)\s*<\/button>/g)) if (!/aria-label|title=/.test(m[1])) bad.push(f + ': ' + m[1].trim().slice(0, 60));
  assert.deepEqual(bad, []);
});

test('no link that goes nowhere: href="#" must carry an action', () => {
  const bad = [];
  for (const [f, t] of Object.entries(src)) for (const m of t.matchAll(/<a\b([^>]*)>/g)) if (/href="#"/.test(m[1]) && !/data-go=|data-on-click=|data-pwa-install|\sid=|onclick/.test(m[1])) bad.push(f + ': ' + m[1].trim().slice(0, 60));
  assert.deepEqual(bad, []);
});

test('blog search button actually searches', () => {
  assert.match(src['blog/index.html'], /class="search-btn"/);
  assert.match(src['blog/index.html'], /data-on-click="BlogEngine\.filterSearch\(document\.getElementById\('blog-search'\)\.value\)"[^>]*class="search-btn"/);
});

test('product order form: three required fields, the rest optional and folded into what sellers already see', () => {
  const html = src['index.html'], js = src['js/request-system.js'];
  for (const id of ['productBuyerGov', 'productBuyerCity', 'productBuyerLandmark', 'productBuyerAltPhone', 'productBuyerTime']) assert.ok(html.includes('id="' + id + '"') && js.includes(id), id);
  assert.equal((html.match(/productBuyer(Name|Phone|Address)"[^>]*>/g) || []).length >= 3, true);
  assert.ok(js.indexOf("scanForContactLeak(notes)") < js.indexOf('const notesFull'), 'typed notes are scanned before the alt. phone is appended');
  assert.match(js, /shippingInfo\s*=\s*\{[^}]*address: sanitizeInput\(addressFull, 600\)[^}]*notes: sanitizeInput\(notesFull, 700\)/);
});

test('home shows only the top 5 products and stores with the shared card', () => {
  const boot = readFileSync(join(root, 'js/p/a69fd080.js'), 'utf8');
  assert.match(boot, /_homeTop\(pdocs\.map\(.*\), 5\)/);
  assert.match(src['js/stores.js'], /\.sort\(sortStores\)\.slice\(0, 5\)/);
  assert.ok(!/شراء فوري|تسليم فوري/.test(boot));
});
