// functions/api/ai-generate.js — Cloudflare Pages Function
// AI Article Generator — Gemini 1.5 Flash / OpenAI GPT-4o-mini
// Saves articles to Firebase Firestore automatically
// Route: /api/ai-generate (frontend calls this path directly)
//
// ⚠️ FIXED (was silently broken): this used to build its own raw Firestore
// REST call and authorize it with `env.FIREBASE_ACCESS_TOKEN` — a variable
// that was never set anywhere (not in .env.example, not derived from the
// service account). Every save ran with NO Authorization header, so
// `firestore.rules` (blog_posts requires isAdmin()) silently rejected every
// single write — articles were generated (burning Gemini/OpenAI credits)
// and then thrown away. Now reuses the same service-account auth as every
// other function (`_shared/gcp.js`), same pattern as payment.js/quality-score.js.
import { getAccessToken, verifyIdToken, fsGet } from '../_shared/gcp.js';
import { providerStatus } from '../_shared/ai-write.js';
import { generateArticle, suggestAngles, searchImages, runTick, getSettings, pingIndexNow } from '../_shared/seo-writer.js';
import { resetBudget } from '../_shared/budget.js';

function _tsEqual(a, b) {
  a = String(a || ''); b = String(b || '');
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}


// ── Topic bank ─────────────────────────────────────────────────────────────
const TOPICS = [
  { topic:'أفضل طرق الربح من الإنترنت في مصر 2025',        cat:'ربح-من-الانترنت', kw:['ربح من الإنترنت','دخل اون لاين','عمل من المنزل'] },
  { topic:'التسويق الرقمي للمبتدئين: دليل شامل',             cat:'تسويق-رقمي',       kw:['تسويق رقمي','فيسبوك أدس','سوشيال ميديا'] },
  { topic:'كيف تستخدم ChatGPT لتنمية أعمالك',               cat:'ذكاء-اصطناعي',     kw:['ChatGPT','ذكاء اصطناعي','AI'] },
  { topic:'إنشاء متجر إلكتروني ناجح خطوة بخطوة',            cat:'تجارة-الكترونية',   kw:['متجر إلكتروني','بيع أونلاين','Shopify'] },
  { topic:'العمل الحر: كيف تكسب 1000 دولار شهرياً',         cat:'عمل-حر',           kw:['فريلانسر','عمل حر','Upwork'] },
  { topic:'الدفع الإلكتروني للمتاجر الصغيرة: دليل المبتدئين', cat:'دفع-الكتروني',     kw:['دفع إلكتروني','متجر إلكتروني','تحصيل المدفوعات'] },
  { topic:'تصميم موقع احترافي بدون خبرة برمجية',            cat:'تصميم-مواقع',      kw:['تصميم موقع','WordPress','Webflow'] },
  { topic:'SEO العربي: تصدر جوجل في 30 يوم',                cat:'تحسين-بحث',        kw:['SEO عربي','تحسين محركات البحث','جوجل'] },
  { topic:'الاستثمار في العملات الرقمية للمبتدئين',          cat:'استثمار',           kw:['عملات رقمية','Bitcoin','استثمار'] },
  { topic:'أفضل تطبيقات الذكاء الاصطناعي المجانية 2025',    cat:'ذكاء-اصطناعي',     kw:['تطبيقات AI','أدوات ذكاء اصطناعي','مجانية'] },
  { topic:'كيف تبني قناة يوتيوب ناجحة وتجني منها المال',    cat:'ربح-من-الانترنت', kw:['يوتيوب','قناة يوتيوب','ربح من يوتيوب'] },
  { topic:'التسويق بالعمولة Affiliate Marketing شرح كامل',  cat:'تسويق-رقمي',       kw:['affiliate marketing','تسويق بالعمولة'] },
];

function slug(title) {
  return title.replace(/\s+/g,'-').replace(/[^\u0600-\u06FFa-zA-Z0-9-]/g,'').slice(0,70)
    + '-' + Date.now().toString(36);
}

function excerpt(html) {
  return html.replace(/<[^>]*>/g,'').trim().slice(0,160) + '…';
}

async function fetchJSON(url, options, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    try { return JSON.parse(text); } catch (_) { return { raw: text }; }
  } catch (err) {
    if (err.name === 'AbortError') return { raw: `client-side timeout after ${timeoutMs}ms` };
    return { raw: `fetch error: ${err.message}` };
  } finally {
    clearTimeout(timer);
  }
}

// ── Gemini API call ──────────────────────────────────────────────────────────
// ⚠️ FIXED: two separate problems found together —
// 1. The model name was "gemini-1.5-flash", which Google fully retired
//    (all Gemini 1.0/1.5 models now 404) — every single call was failing.
//    Updated to a currently-supported model. Google renames/retires models
//    fairly often; if this starts failing again, check
//    https://ai.google.dev/gemini-api/docs/models for the current name.
// 2. fetchJSON() never checked the HTTP status, so a 404/error response body
//    (which still parses as valid JSON) silently fell through to "Empty
//    Gemini response" — hiding the real reason. Now surfaces whatever error
//    message Google actually returned.
// ⚠️ ADDED: gemini-3.7-flash has been hitting a well-documented, ongoing
// Google-side capacity issue ("This model is currently experiencing high
// demand") — not something our retries alone fix if Google's compute for
// that specific model is tight. Fall through to sibling models instead.
const GEMINI_MODELS = ['gemini-3.7-flash', 'gemini-3.5-flash', 'gemini-3.1-flash-lite'];

async function callGemini(topic, keywords, key) {
  if (!key) throw new Error('GEMINI_API_KEY missing');

  const prompt = `أنت كاتب محتوى SEO عربي محترف.
اكتب مقالاً شاملاً بالعربية عن: "${topic}"
الكلمات المفتاحية: ${keywords.join(', ')}

الطول: 1500-2000 كلمة
التنسيق: HTML جاهز للنشر فقط (بدون أي نص خارج الـ HTML)

الهيكل المطلوب:
- مقدمة جذابة <p>
- 4-5 أقسام رئيسية <h2>
- نقاط فرعية <h3> عند الحاجة
- قوائم <ul><li>
- جدول مقارنة <table> إذا ناسب
- قسم أسئلة شائعة <h2>الأسئلة الشائعة</h2> مع <h3> و<p>
- خاتمة مع call to action

ابدأ مباشرة بالـ HTML بدون أي مقدمة نصية.`;

  // Try each model once, falling through immediately on any failure
  // (timeout, error JSON, empty text) until one returns real usable text.
  // ⚠️ FIXED (found in audit, round 3): the 10s-per-model timeout below was
  // based on an incorrect assumption that Cloudflare would kill the whole
  // Function around ~30s. Cloudflare's real hard limit on a Pages Function
  // request is 100 seconds (the standard Cloudflare edge/gateway timeout —
  // not configurable outside Enterprise), and time spent waiting on fetch()
  // does NOT count against the separate CPU-time billing limit at all. The
  // 10s cutoff was simply too tight for a real 1500-2000 word / 4096-token
  // article — production logs showed all 3 Gemini models hitting this exact
  // same "client-side timeout after 10000ms" ceiling back-to-back, which is
  // the signature of a genuinely-in-progress generation being cut off early,
  // not a broken key or a dead endpoint (those fail in under a second).
  // 22s × 3 models = 66s worst case, still well clear of the 100s limit even
  // after the OpenAI fallback below (which fails near-instantly, not slowly,
  // whenever OPENAI_API_KEY is simply unset — see callOpenAI).
  let json, lastErrorMsg = 'Unknown error';
  for (const model of GEMINI_MODELS) {
    json = await fetchJSON(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 4096, thinkingConfig: { thinkingLevel: 'low' } },
        }),
      },
      22000
    );
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (text) break;                              // real answer — stop immediately
    lastErrorMsg = json?.error?.message || (json?.raw ? `HTTP error — raw: ${json.raw.slice(0,200)}` : 'Empty response');
  }

  if (json.error) throw new Error(`Gemini API error: ${json.error.message || JSON.stringify(json.error)}`);
  const text = json.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!text) throw new Error(`All Gemini models failed — last error: ${lastErrorMsg}`);
  return text;
}

// ── OpenAI fallback ──────────────────────────────────────────────────────────
async function callOpenAI(topic, keywords, key) {
  if (!key) throw new Error('OPENAI_API_KEY missing');

  const json = await fetchJSON('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
    body: JSON.stringify({
      model: 'gpt-4o-mini', max_tokens: 3500, temperature: 0.75,
      messages: [
        { role:'system', content:'أنت كاتب محتوى SEO عربي. تكتب HTML مباشرة بدون أي نص خارجه.' },
        { role:'user',   content:`اكتب مقالاً شاملاً 1500 كلمة بالعربية HTML عن: "${topic}". الكلمات المفتاحية: ${keywords.join(', ')}. ابدأ مباشرة بـ <p> أو <h2>.` },
      ],
    }),
  });

  const text = json.choices?.[0]?.message?.content || '';
  if (json.error) throw new Error(`OpenAI API error: ${json.error.message || JSON.stringify(json.error)}`);
  if (!text) throw new Error('Empty OpenAI response');
  return text;
}

// ── Unsplash image ───────────────────────────────────────────────────────────
async function fetchImage(query, key) {
  const fallback = 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=1200&q=80';
  if (!key) return fallback;
  try {
    const j = await fetchJSON(
      `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=1&orientation=landscape`,
      { headers: { Authorization: `Client-ID ${key}` } }
    );
    return j.results?.[0]?.urls?.regular || fallback;
  } catch (_) { return fallback; }
}

// ── Save to Firestore REST API (no SDK needed) ────────────────────────────────
// Authorizes with a real service-account OAuth token (see header note above) —
// required because blog_posts writes are gated by isAdmin() in firestore.rules.
async function saveToFirestore(env, postData) {
  const accessToken = await getAccessToken(env);
  const fields = Object.fromEntries(
    Object.entries(postData).map(([k, v]) => {
      if (typeof v === 'string')  return [k, { stringValue: v }];
      if (typeof v === 'boolean') return [k, { booleanValue: v }];
      if (typeof v === 'number')  return [k, { integerValue: String(v) }];
      if (Array.isArray(v))       return [k, { arrayValue: { values: v.map(s => ({ stringValue: s })) } }];
      return [k, { nullValue: null }];
    })
  );

  return await fetchJSON(`https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/blog_posts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ fields }),
  });
}

// ── Core generate-one-article logic (reused by 'generate' and 'bulk') ───────
async function generateOne(bodyIn, env) {
  // The old single-prompt generator was replaced by the multi-step pipeline in _shared/seo-writer.js
  // (Cloudflare Workers AI first, Gemini as fallback; keyword research, parallel sections, images, FAQ, keyword slug).
  const t = bodyIn.topic
    ? { topic: bodyIn.topic, cat: bodyIn.category || '', kw: Array.isArray(bodyIn.keywords) ? bodyIn.keywords : [] }
    : TOPICS[Math.floor(Math.random() * TOPICS.length)];
  return await generateArticle(env, {
    topic: t.topic, category: t.cat, keywords: t.kw,
    angle: bodyIn.angle || '', slug: bodyIn.slug || '',
    publish: bodyIn.publish === true, force: bodyIn.force === true,
  });
}

function json(statusCode, headers, obj) {
  return new Response(JSON.stringify(obj), { status: statusCode, headers });
}

// ── Main handler ──────────────────────────────────────────────────────────────
export async function onRequest(context) {
  const { request, env } = context;
  const CORS = {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGINS || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Token, Authorization',
    'Content-Type': 'application/json',
  };

  if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
  if (request.method !== 'POST') return json(405, CORS, { error: 'Method not allowed' });

  // ⚠️ FIXED: this used to be "if ADMIN_SECRET is set, ONLY the secret is
  // accepted — ADMIN_UIDS is only checked when ADMIN_SECRET is unset". But
  // the dashboard button (index.html AdminAI._fetchAI) always sends the
  // logged-in admin's Firebase uid as X-Admin-Token, never the secret — so
  // setting ADMIN_SECRET (which the docs call "highly recommended", for the
  // cron job) silently 403'd the dashboard button. Now: EITHER a matching
  // secret OR a whitelisted admin uid is accepted, independently.
  // ⚠️ SECURITY FIX (critical): the second mechanism used to accept a BARE uid
  // string in X-Admin-Token as proof of being an admin. A Firebase uid is not
  // a secret — it's the `sellerId` on every public service document (and
  // seed.js publishes the admin's as sellerId) — so anyone could send it and
  // burn the AI API credits / write blog posts as admin. Now it requires a
  // real, server-verified Firebase ID token belonging to a whitelisted
  // (ADMIN_UIDS) or role=='admin' account; the shared secret (cron) is
  // compared in constant time.
  const adminSecret = env.ADMIN_SECRET;
  const adminUids = (env.ADMIN_UIDS || '').split(',').map(s => s.trim()).filter(Boolean);
  const sentToken = request.headers.get('x-admin-token') || '';

  // CRON_TOKEN: a separate token used only by the GitHub Action / cron, so ADMIN_SECRET (also used by payment/KYC)
  // never has to be rotated or shared with GitHub.
  const cronToken = env.CRON_TOKEN;
  const okBySecret = (!!adminSecret && _tsEqual(sentToken, adminSecret)) || (!!cronToken && _tsEqual(sentToken, cronToken));
  let okByUid = false;
  if (!okBySecret) {
    const bearer = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    const who = bearer ? await verifyIdToken(bearer, env).catch(() => null) : null;
    if (who) {
      okByUid = adminUids.includes(who.uid);
      if (!okByUid) {
        const u = await fsGet(env, `users/${who.uid}`).catch(() => null);
        okByUid = !!(u && u.role === 'admin');
      }
    }
  }

  if (!okBySecret && !okByUid) {
    // If neither mechanism is configured at all, fail closed (deny) rather
    // than silently allowing anyone — this endpoint spends AI API credits.
    return json(403, CORS, { error: 'Forbidden: Admin access only' });
  }

  resetBudget();   // fresh per-request subrequest budget (see _shared/budget.js)
  try {
    const body = await request.json().catch(() => ({}));
    const action = body.action || 'generate';

    if (action === 'generate') {
      const result = await generateOne(body, env);
      return json(200, CORS, result);
    }

    if (action === 'bulk') {
      const count = Math.min(body.count || 2, 5);
      const results = [];
      for (let i = 0; i < count; i++) {
        try {
          results.push(await generateOne({ action: 'generate' }, env));
          if (i < count - 1) await new Promise(r => setTimeout(r, 3000));
        } catch (e) {
          results.push({ error: e.message });
        }
      }
      return json(200, CORS, { success: true, results, count: results.filter(r => r.success).length });
    }

    // ── SEO automation actions (admin dashboard + GitHub Action scheduler) ──
    if (action === 'status') {
      const st = providerStatus(env);
      const settings = await getSettings(env);
      return json(200, CORS, { ...st, firestore: !!(env.FIREBASE_PROJECT_ID && env.FIREBASE_SERVICE_ACCOUNT), adminSecret: !!(env.ADMIN_SECRET || env.CRON_TOKEN), settings });
    }
    if (action === 'angles') {
      const settings = await getSettings(env);
      const topic = String(body.topic || '').trim();
      if (!topic) return json(400, CORS, { error: 'topic is required' });
      return json(200, CORS, await suggestAngles(env, { topic, count: Math.min(5, Math.max(2, Number(body.count) || 3)), order: settings.providerOrder }));
    }
    if (action === 'tick' || action === 'auto-tick') {
      return json(200, CORS, await runTick(env, { force: body.force === true }));
    }
    if (action === 'image') {
      return json(200, CORS, { images: await searchImages(env, String(body.query || '').slice(0, 80), 8) });
    }
    if (action === 'ping') {
      const site = String(env.SITE_URL || 'https://mall-services.pages.dev').replace(/\/+$/, '');
      const urls = (Array.isArray(body.slugs) ? body.slugs : []).slice(0, 20).map(sl => `${site}/blog/${encodeURIComponent(String(sl))}`);
      return json(200, CORS, { status: urls.length ? await pingIndexNow(env, urls) : 0 });
    }

    if (action === 'topics') {
      return json(200, CORS, { topics: TOPICS.map(t => t.topic) });
    }

    return json(400, CORS, { error: 'Unknown action' });

  } catch (err) {
    console.error('[AI] Error:', err.message);
    return json(500, CORS, { error: err.message });
  }
}
