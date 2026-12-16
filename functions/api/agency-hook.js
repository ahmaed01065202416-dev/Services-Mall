/**
 * functions/api/agency-hook.js — Cloudflare Pages Function, route: /api/agency-hook
 * ============================================================================
 * Receives events from the "ناشر" (auto-publisher) marketing agent.
 *
 *   • Auth: header `x-signature` = HMAC-SHA256 (hex) of the RAW request body, keyed with the
 *     secret NASHIR_WEBHOOK_SECRET (the same value is saved as "webhook secret" in the site
 *     settings inside ناشر). No secret configured → the endpoint refuses everything (503).
 *   • Replay guard: the body carries `ts` (ms); anything older/newer than 10 minutes is refused.
 *   • event "ping"     → {ok:true}                      (the "test connection" button in ناشر)
 *   • event "article"  → saved into Firestore `blog_posts` as a PUBLISHED post (the approval
 *                        already happened inside ناشر; in "manual"/"semi" mode nothing is sent
 *                        before the owner approves). Answers {url, image_url} so ناشر can
 *                        promote the article on social media.
 *   • event "stats"    → {campaigns:[{campaign, visitors, accounts}]} for the last N days (default 14): how many visitors / accounts
 *                        came from each campaign name (utm_campaign), counted by /api/analytics. ناشر uses it to judge which audience works.
 *   • anything else    → {ignored:true}  (ناشر shows it as a manual task). This endpoint NEVER
 *                        edits the existing pages of the site (home-seo tests, JSON-LD, CSP).
 *
 * Sending the same article twice (a retry after a timeout) is safe: same slug + same title +
 * source "nashir" returns the existing URL instead of creating a second post.
 * ============================================================================
 */
import { fsQueryStrict, fsCreate } from '../_shared/gcp.js';
import { dayKey, dayMinus } from '../_shared/analytics.js';
import { pingIndexNow } from '../_shared/seo-writer.js';
import { STATIC_SLUGS } from '../blog/[slug].js';

const MAX_BODY = 1024 * 1024;           // 1 MB
const MAX_SKEW_MS = 10 * 60 * 1000;
const DEFAULT_IMAGE = 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=1200&q=80';
// Hosts allowed by the site's CSP `img-src` (a cover from any other host would simply be blocked in the browser).
const COVER_HOSTS = new Set(['images.unsplash.com', 'images.pexels.com']);
// ناشر بيولّد صور مجانية ويقدّمها من دومينه: NASHIR_IMAGE_HOSTS (مفصولة بفاصلة)، والافتراضي دومين ناشر. لازم نفس الدومين يكون في img-src بتاع الـ CSP.
const imageHosts = (env) => new Set([...COVER_HOSTS, ...String(env.NASHIR_IMAGE_HOSTS || 'auto-publisher.pages.dev').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)]);

const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const siteOf = (env) => String(env.SITE_URL || 'https://mall-services.pages.dev').trim().replace(/\/+$/, '');

async function hmacHex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const plain = (html) => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const httpsUrl = (v) => { try { const u = new URL(String(v || '').trim()); return u.protocol === 'https:' && !u.username && !u.password && u.href.length <= 800 ? u.href : ''; } catch (_) { return ''; } };

// Allow-list sanitizer (defence in depth: blog/index.html also renders through DOMPurify). Only plain article markup survives.
const OK_TAGS = new Set(['h2', 'h3', 'h4', 'p', 'ul', 'ol', 'li', 'strong', 'em', 'b', 'i', 'a', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'br', 'img']);
export function sanitizeHtml(src, hosts = COVER_HOSTS) {
  let s = String(src || '').replace(/<(script|style|iframe|object|embed|form|svg|math|noscript|template)[\s\S]*?<\/\1\s*>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<\/?([a-zA-Z][\w-]*)\b([^>]*)>/g, (m, tag, rest) => {
    const t = tag.toLowerCase(), closing = m.startsWith('</');
    if (!OK_TAGS.has(t)) return '';
    if (t === 'img') {   // صور المقال: https ومن دومينات مسموحة بس (الباقي بيتشال)، وبنعيد كتابة الوسم بسمات آمنة
      if (closing) return '';
      const sm = rest.match(/\bsrc\s*=\s*"([^"]*)"|\bsrc\s*=\s*'([^']*)'/i) || [], am = rest.match(/\balt\s*=\s*"([^"]*)"|\balt\s*=\s*'([^']*)'/i) || [];
      const u = httpsUrl(String(sm[1] ?? sm[2] ?? '').replace(/&amp;/g, '&'));
      return u && hosts.has(new URL(u).hostname.toLowerCase()) ? `<img src="${esc(u)}" alt="${esc(String(am[1] ?? am[2] ?? '').replace(/&quot;/g, '"').slice(0, 160))}" loading="lazy">` : '';
    }
    if (closing) return `</${t}>`;
    if (t === 'a') {
      const h = rest.match(/\bhref\s*=\s*"([^"]*)"|\bhref\s*=\s*'([^']*)'/i) || [];
      const href = (h[1] ?? h[2] ?? '').trim();
      if (!/^(https?:\/\/|\/(?!\/)|#)/i.test(href)) return '<a>';
      return `<a href="${esc(href)}"${/^https?:/i.test(href) ? ' rel="noopener nofollow"' : ''}>`;
    }
    return `<${t}>`;
  });
  return s.trim();
}

const validSlug = (s) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s) && s.length >= 3 && s.length <= 80;

async function saveArticle(env, p) {
  const title = str(p.title, 120), description = str(p.description, 170), keyword = str(p.keyword, 80);
  const hosts = imageHosts(env), body = sanitizeHtml(p.body_html, hosts);
  if (!title || plain(body).length < 300) return { status: 400, body: { error: 'article too short or missing title' } };
  let slug = str(p.slug, 80).toLowerCase();
  if (!validSlug(slug)) return { status: 400, body: { error: 'invalid slug (lowercase english letters, digits and dashes)' } };

  // Unique slug. Same slug + same title + source "nashir" = a retry of the same article → answer with the existing URL.
  const site = siteOf(env), urlOf = (s) => `${site}/blog/${encodeURIComponent(s)}`;
  const cover = httpsUrl(p.image_url);
  const reply = (s, id) => ({ status: 200, body: { ok: true, id, slug: s, url: urlOf(s), ...(cover ? { image_url: cover } : {}) } });
  const base = slug;
  for (let n = 1; n <= 6; n++) {
    const reserved = STATIC_SLUGS.has(slug);
    const rows = reserved ? [] : await fsQueryStrict(env, { from: [{ collectionId: 'blog_posts' }], where: { fieldFilter: { field: { fieldPath: 'slug' }, op: 'EQUAL', value: { stringValue: slug } } }, limit: 5 });
    if (!reserved && !rows.length) break;   // free
    const same = rows.find(r => r.source === 'nashir' && r.title === title);
    if (same) return reply(slug, same.id);
    if (n === 6) return { status: 409, body: { error: 'slug already taken' } };
    slug = `${base}-${n + 1}`;
  }

  const faq = (Array.isArray(p.faq) ? p.faq : []).slice(0, 6).map(f => ({ q: str(f && f.q, 200), a: str(f && f.a, 800) })).filter(f => f.q && f.a);
  const content = [body, faq.length ? '<h2>أسئلة شائعة</h2>' + faq.map(f => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join('') : ''].filter(Boolean).join('\n');
  const ts = new Date().toISOString();
  const image = cover && hosts.has(new URL(cover).hostname.toLowerCase()) ? cover : DEFAULT_IMAGE;
  const post = {
    title, slug, content,
    excerpt: description || plain(content).slice(0, 155),
    metaTitle: `${title} | مول الخدمات`.slice(0, 70),
    metaDescription: description || plain(content).slice(0, 155),
    image, imageCredit: null,
    category: /^[a-z0-9\u0600-\u06FF-]{2,40}$/i.test(str(p.category, 40)) ? str(p.category, 40) : 'عام',
    keywords: keyword ? [keyword] : [],
    faq, video: '', topic: keyword, angle: '', wordCount: plain(content).split(/\s+/).filter(Boolean).length,
    writer: { provider: 'nashir', model: '' }, source: 'nashir',
    published: true, needsReview: false, humanReviewed: false, aiGenerated: true, views: 0,
    createdAt: ts, updatedAt: ts, publishedAt: ts,
  };
  const saved = await fsCreate(env, 'blog_posts', post);
  try { await pingIndexNow(env, [urlOf(slug)]); } catch (_) { /* best effort */ }
  return reply(slug, saved && saved.id);
}

async function campaignStats(env, days) {
  const n = Math.min(90, Math.max(1, Math.round(Number(days) || 14)));
  const rows = await fsQueryStrict(env, { from: [{ collectionId: 'campaign_daily' }], where: { fieldFilter: { field: { fieldPath: 'day' }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: dayMinus(dayKey(), n - 1) } } }, limit: 2000 });
  const by = new Map();
  for (const r of rows) { const k = String(r.campaign || ''); if (!k) continue; const o = by.get(k) || { campaign: k, visitors: 0, accounts: 0 }; o.visitors += Number(r.visitors) || 0; o.accounts += Number(r.accounts) || 0; by.set(k, o); }
  return { ok: true, days: n, campaigns: [...by.values()].sort((a, b) => b.visitors - a.visitors).slice(0, 50) };
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method !== 'POST') return json(405, { error: 'POST only' });
  const secret = String(env.NASHIR_WEBHOOK_SECRET || '');
  if (!secret) return json(503, { error: 'not configured' });   // fail closed

  const len = parseInt(request.headers.get('Content-Length') || '0', 10);
  if (len > MAX_BODY) return json(413, { error: 'too large' });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return json(413, { error: 'too large' });

  const sent = String(request.headers.get('x-signature') || '').trim().toLowerCase();
  if (!sent || !safeEqual(sent, await hmacHex(secret, raw))) return json(401, { error: 'bad signature' });

  let msg;
  try { msg = JSON.parse(raw); } catch (_) { return json(400, { error: 'bad json' }); }
  if (!msg || typeof msg !== 'object' || Math.abs(Date.now() - Number(msg.ts)) > MAX_SKEW_MS) return json(401, { error: 'stale or missing timestamp' });

  try {
    if (msg.event === 'ping') return json(200, { ok: true });
    if (msg.event === 'stats') return json(200, await campaignStats(env, (msg.payload || {}).days));
    if (msg.event === 'article') {
      const r = await saveArticle(env, msg.payload || {});
      return json(r.status, r.body);
    }
    return json(200, { ok: true, ignored: true, note: 'الموقع مابيعدّلش صفحاته الحالية تلقائيًا: نفّذ التعديل ده يدويًا' });
  } catch (err) {
    console.error('[agency-hook] error:', err && err.message);
    return json(500, { error: 'server error' });
  }
}
