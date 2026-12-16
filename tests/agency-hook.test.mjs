// Run: node --test tests/agency-hook.test.mjs
// /api/agency-hook: signed webhook that receives articles from the "ناشر" marketing agent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync } from 'node:crypto';
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });

const SECRET = 'whsec_test', docs = [], pings = []; let queryFails = false;
const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'content-type': 'application/json' } });
const fv = (v) => typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? { integerValue: String(v) } : Array.isArray(v) ? { arrayValue: { values: v.map(fv) } } : v && typeof v === 'object' ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fv(x)])) } } : v == null ? { nullValue: null } : { stringValue: String(v) };
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url.includes('oauth2.googleapis.com/token')) return J({ access_token: 'tok', expires_in: 3600 });
  if (url.includes(':runQuery')) {
    if (queryFails) return J({ error: { message: 'boom' } }, 500);
    const q = JSON.parse(opts.body).structuredQuery, slug = q.where.fieldFilter.value.stringValue;
    return J(docs.filter(d => d.slug === slug).map(d => ({ document: { name: `projects/p/databases/(default)/documents/blog_posts/${d.id}`, fields: { slug: fv(d.slug), title: fv(d.title), source: fv(d.source) } } })));
  }
  if (url.includes('/documents/blog_posts') && opts.method === 'POST') {
    const b = JSON.parse(opts.body), f = b.fields, id = 'P' + (docs.length + 1);
    docs.push({ id, slug: f.slug.stringValue, title: f.title.stringValue, source: f.source.stringValue, raw: f });
    return J({ name: `projects/p/databases/(default)/documents/blog_posts/${id}`, fields: f });
  }
  if (url.includes('indexnow')) { pings.push(url + ' ' + (opts.body || '')); return new Response('', { status: 200 }); }
  throw new Error('unmocked fetch ' + url);
};
const env = { FIREBASE_PROJECT_ID: 'p', FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'a@b.c', private_key: privateKey }), SITE_URL: 'https://mall-services.pages.dev', NASHIR_WEBHOOK_SECRET: SECRET };
const { onRequest, sanitizeHtml } = await import('../functions/api/agency-hook.js');

const sign = (raw, secret = SECRET) => createHmac('sha256', secret).update(raw).digest('hex');
const call = async (msg, { secret = SECRET, sig, e = env, method = 'POST', ts = Date.now() } = {}) => {
  const raw = typeof msg === 'string' ? msg : JSON.stringify({ ts, ...msg });
  const r = await onRequest({ request: new Request('https://mall-services.pages.dev/api/agency-hook', { method, headers: { 'x-signature': sig ?? sign(raw, secret) }, body: method === 'POST' ? raw : undefined }), env: e });
  return { status: r.status, body: await r.json() };
};
const body = '<h2>مقدمة</h2>' + Array.from({ length: 30 }, (_, i) => `<p>${'كلمة '.repeat(12)}فقرة ${i} عن تسويق الخدمات.</p>`).join('') + '<script>alert(1)</script><p onclick="x()">نص <a href="javascript:alert(1)">سيء</a> <a href="https://ok.example/p">سليم</a><img src=x onerror=alert(1)></p><iframe src="//e"></iframe>';
const art = (over = {}) => ({ event: 'article', site: { id: 's1' }, payload: { title: 'كيف تبيع خدماتك أونلاين', description: 'دليل عملي لبيع الخدمات أونلاين وتسعيرها والرد على العملاء بسرعة وبناء الثقة معهم.', slug: 'sell-services-online', body_html: body, faq: [{ q: 'من أين أبدأ؟', a: 'ابدأ بخدمة واحدة واضحة.' }], keyword: 'بيع الخدمات', image_url: 'https://images.pexels.com/x-1.jpg', ...over } });

test('refuses: GET, no secret configured, bad/missing signature, stale timestamp, bad json', async () => {
  assert.equal((await call({}, { method: 'GET' })).status, 405);
  assert.equal((await call({ event: 'ping' }, { e: { ...env, NASHIR_WEBHOOK_SECRET: '' } })).status, 503);
  assert.equal((await call({ event: 'ping' }, { secret: 'other' })).status, 401);
  assert.equal((await call({ event: 'ping' }, { sig: '' })).status, 401);
  assert.equal((await call({ event: 'ping' }, { ts: Date.now() - 11 * 60 * 1000 })).status, 401);
  assert.equal((await call({ event: 'ping' }, { ts: null })).status, 401);
  assert.equal((await call('not json')).status, 400);
  assert.equal(docs.length, 0);
});

test('ping and unknown events (seo_fix) do not touch the site', async () => {
  assert.deepEqual((await call({ event: 'ping' })).body, { ok: true });
  const r = await call({ event: 'seo_fix', payload: { path: '/', title: 'x' } });
  assert.equal(r.status, 200); assert.equal(r.body.ignored, true); assert.match(r.body.note, /يدويًا/);
  assert.equal(docs.length, 0);
});

test('article: saved as a published post, sanitized, FAQ appended, URL + image returned, IndexNow pinged', async () => {
  const r = await call(art());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.url, 'https://mall-services.pages.dev/blog/sell-services-online');
  assert.equal(r.body.image_url, 'https://images.pexels.com/x-1.jpg');
  const f = docs[0].raw;
  assert.equal(f.published.booleanValue, true); assert.equal(f.source.stringValue, 'nashir'); assert.equal(f.aiGenerated.booleanValue, true);
  assert.equal(f.image.stringValue, 'https://images.pexels.com/x-1.jpg');
  const html = f.content.stringValue;
  assert.ok(!/script|onclick|onerror|javascript:|iframe|<img/i.test(html), html.slice(0, 300));
  assert.match(html, /<a href="https:\/\/ok\.example\/p" rel="noopener nofollow">سليم<\/a>/);
  assert.match(html, /<h2>أسئلة شائعة<\/h2><h3>من أين أبدأ؟<\/h3>/);
  assert.ok(pings.some(p => p.includes('sell-services-online')));
});

test('retry of the same article is idempotent; a different article on the same slug gets -2; reserved static slugs are never reused', async () => {
  const n = docs.length;
  const again = await call(art());
  assert.equal(again.status, 200); assert.equal(again.body.url, 'https://mall-services.pages.dev/blog/sell-services-online'); assert.equal(docs.length, n, 'no second post');
  const other = await call(art({ title: 'عنوان مختلف تمامًا' }));
  assert.equal(other.body.slug, 'sell-services-online-2'); assert.equal(docs.length, n + 1);
  const reserved = await call(art({ slug: 'freelancing-egypt-2025', title: 'عنوان تالت' }));
  assert.equal(reserved.body.slug, 'freelancing-egypt-2025-2');
});

test('cover image: only CSP-allowed hosts are stored (others fall back), but the agent still gets its own https image for social', async () => {
  const r = await call(art({ slug: 'cover-host-test', title: 'عنوان رابع', image_url: 'https://cdn.other.example/a.jpg' }));
  assert.equal(r.body.image_url, 'https://cdn.other.example/a.jpg');
  assert.match(docs.at(-1).raw.image.stringValue, /^https:\/\/images\.unsplash\.com\//);
  const http = await call(art({ slug: 'cover-http-test', title: 'عنوان خامس', image_url: 'http://images.pexels.com/a.jpg' }));
  assert.ok(!('image_url' in http.body));
});

test('validation: short body, missing title, bad slug → 400; Firestore error → 500 (never a duplicate post)', async () => {
  const n = docs.length;
  assert.equal((await call(art({ body_html: '<p>قصير</p>' }))).status, 400);
  assert.equal((await call(art({ title: '' }))).status, 400);
  assert.equal((await call(art({ slug: 'Bad Slug!' }))).status, 400);
  queryFails = true;
  assert.equal((await call(art({ slug: 'fresh-slug-here', title: 'عنوان سادس' }))).status, 500);
  queryFails = false;
  assert.equal(docs.length, n);
});

test('article images: inline + cover from the agent\'s own domain are kept, other hosts are dropped', async () => {
  const mine = 'https://auto-publisher.pages.dev/img/' + 'a'.repeat(24) + '.jpg';
  const r = await call(art({ slug: 'with-images', title: 'مقال بصور', image_url: mine, body_html: body.replace('<h2>مقدمة</h2>', `<h2>مقدمة</h2><p><img src="${mine}" alt="صورة &quot;أولى&quot;"></p><img src="https://evil.example/t.png"><img src="http://auto-publisher.pages.dev/img/x.jpg"><img src="javascript:alert(1)">`) }));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const f = docs.at(-1).raw, html = f.content.stringValue;
  assert.equal(f.image.stringValue, mine, 'غلاف من دومين ناشر');
  assert.equal((html.match(/<img /g) || []).length, 1); assert.match(html, /<img src="https:\/\/auto-publisher\.pages\.dev\/img\/a{24}\.jpg" alt="صورة &quot;أولى&quot;" loading="lazy">/);
  assert.ok(!/evil\.example|javascript:|http:\/\/auto/.test(html));
  const other = await call(art({ slug: 'other-host', title: 'مقال تاني', image_url: 'https://auto-publisher.pages.dev/img/' + 'b'.repeat(24) + '.jpg' }), { e: { ...env, NASHIR_IMAGE_HOSTS: 'my-agent.example' } });
  assert.match(docs.at(-1).raw.image.stringValue, /^https:\/\/images\.unsplash\.com\//, 'NASHIR_IMAGE_HOSTS بيغيّر الدومين المسموح');
});

test('sanitizeHtml: allow-list only', () => {
  const s = sanitizeHtml('<h2 onclick="x()">عنوان</h2><svg><script>1</script></svg><a href="//evil.example">x</a><a href="/blog/x">داخلي</a><style>*{}</style><p style="x">ن</p>');
  assert.equal(s, '<h2>عنوان</h2><a>x</a><a href="/blog/x">داخلي</a><p>ن</p>');
});
