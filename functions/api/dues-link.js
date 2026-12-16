/**
 * functions/api/dues-link.js — Route: POST /api/dues-link   { token }
 * Public (no login): the merchant's SECRET pay link (pay-dues.html?t=TOKEN, also as a QR) opens a hub payment for his CURRENT
 * debt. The token only identifies the merchant; the amount is always read from the database here. Rate-limited in _middleware.js.
 */
import { fsGet } from '../_shared/gcp.js';
import { openPayment } from './dues.js';

const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function onRequestPost({ request, env }) {
    let b; try { b = await request.json(); } catch (_) { return json(400, { error: 'طلب غير صالح' }); }
    const token = String(b && b.token || '');
    if (!/^[A-Za-z0-9_-]{24,64}$/.test(token)) return json(404, { error: 'رابط غير صالح' });
    const link = await fsGet(env, `dues_links/${token}`).catch(() => null);
    if (!link || link.revoked || !link.sellerId) return json(404, { error: 'رابط غير صالح أو اتلغى' });
    const dues = await fsGet(env, `seller_dues/${link.sellerId}`).catch(() => null);
    const sellerName = String((dues && dues.sellerName) || '').slice(0, 80);
    if (!dues || !(Number(dues.owed) >= 1)) return json(200, { ok: true, clear: true, sellerName });
    try {
        const r = await openPayment(env, link.sellerId, {});
        return json(200, { ok: true, sellerName, owed: r.owed, payAmount: r.payAmount, url: r.url, expiresAt: r.expiresAt, phoneOnline: r.phoneOnline == null ? null : r.phoneOnline });
    } catch (e) {
        return json(e.status || 500, { error: e.status ? e.message : 'حصل خطأ — حاول تاني' });
    }
}
export const onRequest = ctx => ctx.request.method === 'POST' ? onRequestPost(ctx) : json(405, { error: 'method_not_allowed' });
