/**
 * functions/api/support-notify.js — e-mails the admin when a support ticket / user reply arrives.
 * POST { action:'notify', ticketId, kind?: 'new'|'reply' }  (Authorization: Bearer <Firebase ID token>)
 *
 * The e-mail text is built from the ticket stored in Firestore (never from client input), and only the ticket's
 * owner can trigger it. Mail is optional: set RESEND_API_KEY (+ SUPPORT_ADMIN_EMAIL, optional SUPPORT_FROM_EMAIL)
 * in Cloudflare Pages → Settings → Environment variables. Without them this is a harmless no-op ({emailed:false}).
 * Resend free tier: 3,000 mails/month, 100/day.
 */
import { verifyIdToken, fsGet } from '../_shared/gcp.js';
import { tfetch } from '../_shared/tfetch.js';

function json(status, headers, obj) { return new Response(JSON.stringify(obj), { status, headers }); }
function getCORS(request, env) {
    const origin = request.headers.get('origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    return {
        'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : (allowed[0] || '*'),
        'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Content-Type': 'application/json', 'Vary': 'Origin',
    };
}
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function onRequest(context) {
    const { request, env } = context;
    const CORS = getCORS(request, env);
    if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
    if (request.method !== 'POST') return json(405, CORS, { error: 'Method not allowed' });

    let body; try { body = await request.json(); } catch (_) { return json(400, CORS, { error: 'Invalid JSON' }); }
    const auth = await verifyIdToken((request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, ''), env);
    if (!auth) return json(401, CORS, { error: 'Unauthorized' });

    const ticketId = String(body.ticketId || '');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(ticketId)) return json(400, CORS, { error: 'Bad ticket id' });
    const t = await fsGet(env, `support_tickets/${ticketId}`).catch(() => null);
    if (!t || t.userId !== auth.uid) return json(403, CORS, { error: 'Forbidden' });

    if (!env.RESEND_API_KEY || !env.SUPPORT_ADMIN_EMAIL) return json(200, CORS, { ok: true, emailed: false });
    const reply = body.kind === 'reply';
    try {
        const r = await tfetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                from: env.SUPPORT_FROM_EMAIL || 'Mall Support <onboarding@resend.dev>',
                to: [env.SUPPORT_ADMIN_EMAIL],
                subject: (reply ? 'رد جديد على شكوى: ' : 'شكوى / دعم جديد: ') + String(t.subject || t.type || '').slice(0, 100),
                html: `<div dir="rtl"><p><b>${esc(t.subject || t.type)}</b></p><pre>${esc(String(t.message || '').slice(0, 1500))}</pre><hr><p>${esc(t.name)} — ${esc(t.email)} — ${esc(t.phone)}</p><p>افتح لوحة الإدارة ← الشكاوى والدعم للرد.</p></div>`,
            }),
        });
        return json(200, CORS, { ok: true, emailed: r.ok });
    } catch (_) { return json(200, CORS, { ok: true, emailed: false }); }
}
