// functions/api/admin-tool.js — Route: /api/admin-tool
// Serves the admin-only tools (AI article generator, topic bank, auto-publish, SEO tools, SEO checklist, articles panel).
// They are NOT in the public HTML or in any public script: the markup and the two scripts live in /admin-tools/ (blocked for direct
// access in functions/_middleware.js) and reach the browser only through this endpoint, after the SERVER has verified the admin.
//
//   POST { }  Authorization: Bearer <Firebase ID token>   → { ticket, exp }   (admin only: ADMIN_UIDS or users/{uid}.role == 'admin')
//   GET  ?name=<allow-listed file>&ticket=<ticket>        → the file          (ticket = HMAC-signed uid+expiry, valid 2 minutes)
// The ticket (not the ID token) is what travels in the script URL, so the long-lived credential never appears in a URL.
import { verifyIdToken, fsGet } from '../_shared/gcp.js';

export const FILES = {
    'blog-admin.html': 'text/html; charset=utf-8',
    'admin-ai.js': 'application/javascript; charset=utf-8',
    'seo-admin.js': 'application/javascript; charset=utf-8',
    'admin-dashboard.js': 'application/javascript; charset=utf-8',
    'admin-users.js': 'application/javascript; charset=utf-8',
};
const TTL_MS = 2 * 60 * 1000;
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function hmac(env, data) {
    const secret = env.ADMIN_TOOL_SECRET || env.ADMIN_SECRET || env.FIREBASE_SERVICE_ACCOUNT || '';
    if (!secret) return null;   // nothing to sign with → fail closed
    const key = await crypto.subtle.importKey('raw', enc.encode('admin-tool:' + secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
export async function makeTicket(env, uid, now = Date.now()) {
    const exp = now + TTL_MS; const body = `${uid}.${exp}`; const sig = await hmac(env, body);
    return sig ? { ticket: `${b64u(enc.encode(body))}.${sig}`, exp } : null;
}
export async function checkTicket(env, ticket, now = Date.now()) {
    const [p, sig] = String(ticket || '').split('.');
    if (!p || !sig) return false;
    let body; try { body = atob(p.replace(/-/g, '+').replace(/_/g, '/')); } catch (_) { return false; }
    const exp = Number(body.split('.').pop());
    if (!Number.isFinite(exp) || exp < now) return false;
    const want = await hmac(env, body);
    if (!want || want.length !== sig.length) return false;
    let d = 0; for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ sig.charCodeAt(i);
    return d === 0;
}
export async function isAdminToken(env, bearer) {
    const who = bearer ? await verifyIdToken(bearer, env).catch(() => null) : null;
    if (!who) return null;
    const uids = (env.ADMIN_UIDS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (uids.includes(who.uid)) return who.uid;
    const u = await fsGet(env, `users/${who.uid}`).catch(() => null);
    return u && u.role === 'admin' ? who.uid : null;
}

const H = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff' };
const deny = (status = 403) => new Response('Forbidden', { status, headers: H });

export async function onRequest(context) {
    const { request, env } = context;
    if (request.method === 'POST') {
        const bearer = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
        const uid = await isAdminToken(env, bearer);
        if (!uid) return deny();
        const t = await makeTicket(env, uid);
        if (!t) return deny(503);
        return new Response(JSON.stringify({ success: true, ...t }), { status: 200, headers: { ...H, 'Content-Type': 'application/json; charset=utf-8' } });
    }
    if (request.method !== 'GET') return deny(405);
    const url = new URL(request.url);
    const name = url.searchParams.get('name') || '';
    if (!Object.prototype.hasOwnProperty.call(FILES, name) || !(await checkTicket(env, url.searchParams.get('ticket')))) return deny();
    const asset = await env.ASSETS.fetch(new URL('/admin-tools/' + name, url.origin));
    if (!asset.ok) return deny(404);
    return new Response(await asset.text(), { status: 200, headers: { ...H, 'Content-Type': FILES[name] } });
}
