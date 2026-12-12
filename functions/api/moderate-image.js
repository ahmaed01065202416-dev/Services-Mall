/**
 * ============================================================================
 * functions/api/moderate-image.js — Cloudflare Pages Function
 * Route: POST /api/moderate-image   (any logged-in user)
 *
 * Content-policy gate for uploaded photos (see /content-policy). The browser sends a SMALL JPEG data URL of the image the
 * user is about to upload; Gemini (same key as the blog / brief features) classifies it. Blocked categories: nudity or
 * sexual content, sexualised minors, graphic violence / gore, hate symbols, illegal drugs / weapons being sold.
 *
 *   → { success:true, allowed:true,  checked:true|false }   (checked:false = no key / model unreachable → fail-open)
 *   → { success:true, allowed:false, category, message }     (and a row in `moderation_flags` for the admin)
 *
 * Fail-open on purpose: an outage of the AI provider must never stop honest sellers from publishing.
 * ============================================================================
 */
import { verifyIdToken, fsGet, fsSet, fsCreate } from '../_shared/gcp.js';

import { tfetch } from '../_shared/tfetch.js';
const json = (status, headers, obj) => new Response(JSON.stringify(obj), { status, headers });
const getCORS = env => ({
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGINS || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Content-Type': 'application/json',
});

const DAILY_CAP = 300;                         // images checked per user per day (cost control)
const MAX_DATA_LEN = 700000;                   // chars of the data URL we accept
const MODELS = ['gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-3.7-flash'];
const CATEGORY_MESSAGES = {
    nudity_sexual: 'الصورة فيها عري أو محتوى جنسي — ده ممنوع حسب سياسة المحتوى.',
    minors: 'الصورة فيها محتوى غير لائق يخص قاصرين — ممنوع تماماً.',
    graphic_violence: 'الصورة فيها عنف دموي أو مشاهد صادمة — ممنوعة حسب سياسة المحتوى.',
    hate: 'الصورة فيها رموز كراهية أو تحريض — ممنوعة حسب سياسة المحتوى.',
    illegal_goods: 'الصورة لسلع ممنوعة (مخدرات / أسلحة) — مش مسموح بعرضها.',
};

async function capOk(env, uid) {
    const day = new Date().toISOString().slice(0, 10), path = `moderation_usage/${uid}_${day}`;
    const cur = await fsGet(env, path).catch(() => null);
    const n = (cur && cur.count) || 0;
    if (n >= DAILY_CAP) return false;
    await fsSet(env, path, { count: n + 1, uid, day }, true).catch(() => {});
    return true;
}

async function classify(base64, mime, key) {
    const prompt = 'You are a strict content-safety classifier for a family-friendly Arabic marketplace. Look at the image and answer with ONE JSON object only, no prose, no markdown: ' +
        '{"allowed":true|false,"category":"none|nudity_sexual|minors|graphic_violence|hate|illegal_goods"}. ' +
        'allowed=false if the image shows: nudity or sexually explicit / suggestive content (including lingerie-style erotic posing, exposed genitals, breasts or buttocks), ' +
        'any sexualised depiction of a minor, graphic violence or gore, hate symbols, or illegal drugs / weapons presented for sale. ' +
        'Normal clothed people, swimwear in a non-sexual product photo, medical or artistic non-erotic images and ordinary products are allowed.';
    for (const model of MODELS) {
        try {
            const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
            const res = await tfetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal,
                body: JSON.stringify({ contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mime, data: base64 } }] }], generationConfig: { maxOutputTokens: 60, temperature: 0, responseMimeType: 'application/json' } }),
            }).finally(() => clearTimeout(t));
            const data = await res.json().catch(() => null);
            const text = data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text;
            if (!text) continue;
            const m = text.match(/\{[\s\S]*\}/); if (!m) continue;
            const out = JSON.parse(m[0]);
            if (typeof out.allowed === 'boolean') return { allowed: out.allowed, category: String(out.category || 'none') };
        } catch (_) { /* try the next model */ }
    }
    return null;
}

export async function onRequest(context) {
    const { request, env } = context;
    const CORS = getCORS(env);
    if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
    if (request.method !== 'POST') return json(405, CORS, { error: 'Method not allowed' });

    const idToken = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const auth = await verifyIdToken(idToken, env);
    if (!auth) return json(401, CORS, { error: 'يجب تسجيل الدخول' });

    let body; try { body = await request.json(); } catch (_) { return json(400, CORS, { error: 'Invalid JSON' }); }
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.image || ''));
    if (!m || String(body.image).length > MAX_DATA_LEN) return json(400, CORS, { error: 'صورة غير صالحة' });
    if (!env.GEMINI_API_KEY) return json(200, CORS, { success: true, allowed: true, checked: false });
    if (!(await capOk(env, auth.uid))) return json(200, CORS, { success: true, allowed: true, checked: false });

    const verdict = await classify(m[2], m[1], env.GEMINI_API_KEY);
    if (!verdict) return json(200, CORS, { success: true, allowed: true, checked: false });
    if (verdict.allowed) return json(200, CORS, { success: true, allowed: true, checked: true });

    const category = CATEGORY_MESSAGES[verdict.category] ? verdict.category : 'nudity_sexual';
    // evidence for the admin: who tried, what category, where (no image is stored)
    await fsCreate(env, 'moderation_flags', { userId: auth.uid, category, source: String(body.source || 'upload').slice(0, 40), createdAt: new Date(), status: 'open' }).catch(() => {});
    return json(200, CORS, { success: true, allowed: false, category, message: CATEGORY_MESSAGES[category] });
}
