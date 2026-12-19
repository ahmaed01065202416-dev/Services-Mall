/**
 * functions/api/dues-callback.js — Route: POST /api/dues-callback
 * The owner's payment hub (Pay-me) rings this when a dues payment arrives. It is only a doorbell:
 * the signature is checked, then activateDuesPayment() ASKS the hub directly and compares with our own record
 * before anything changes. Replays / forged calls therefore cannot settle anything.
 */
import { fsGet } from '../_shared/gcp.js';
import { verifySignature } from '../_shared/dues-online.js';
import { activateDuesPayment, revokeDuesPayment } from './dues.js';

const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const safeId = v => { const s = String(v == null ? '' : v); return /^[A-Za-z0-9_\-]{1,128}$/.test(s) ? s : null; };

export async function onRequestPost({ request, env }) {
    if (!env.PAYME_CALLBACK_SECRET || !env.PAYME_URL || !env.PAYME_API_KEY) return json(503, { error: 'not_configured' });
    const raw = await request.text();
    if (raw.length > 20000) return json(413, { error: 'too_large' });
    if (!await verifySignature(env.PAYME_CALLBACK_SECRET, raw, request.headers.get('x-signature'))) return json(401, { error: 'bad_signature' });
    let b; try { b = JSON.parse(raw); } catch (_) { return json(400, { error: 'bad_json' }); }
    if ((b.event !== 'payment.confirmed' && b.event !== 'payment.revoked') || b.kind !== 'custom') return json(200, { ok: true, ignored: true });
    const id = safeId(b.ref_id);
    const rec = id && await fsGet(env, `dues_payments/${id}`).catch(() => null);
    if (!rec || rec.payOrderId !== String(b.order_id)) return json(404, { error: 'unknown_payment' });
    try {
        const r = b.event === 'payment.revoked' ? await revokeDuesPayment(env, rec) : await activateDuesPayment(env, rec, 'callback');
        return json(r.ok ? 200 : 409, r);   // non-2xx ⇒ the hub marks the callback failed and the owner can resend it
    } catch (e) {
        console.error('[dues-callback]', e.message);
        return json(500, { error: 'server_error' });
    }
}
export const onRequest = ctx => ctx.request.method === 'POST' ? onRequestPost(ctx) : json(405, { error: 'method_not_allowed' });
