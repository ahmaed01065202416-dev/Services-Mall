/**
 * functions/_shared/dues-online.js — pure helpers for paying dues through the owner's payment hub (Pay-me).
 * No network here, so everything is unit-tested in tests/dues-online.test.mjs.
 *
 * Trust model: the hub's callback is only a DOORBELL. Before anything is settled the server asks the hub
 * directly (GET /api/status with the secret API key) and compares the answer with ITS OWN record
 * (dues_payments/{id}: merchant + amount were written by the server when the payment was opened).
 */
export const PAY_TTL_MS = 24 * 3600 * 1000;
const enc = new TextEncoder();
export const toCents = v => { const n = Math.round(Number(v) * 100); return Number.isFinite(n) ? n : NaN; };

/** Egyptian mobile (wallet) number → 01xxxxxxxxx, or '' when it is not one. */
export function normalizePhone(p) {
    let d = String(p == null ? '' : p).replace(/\D/g, '');
    if (d.startsWith('0020')) d = d.slice(4); else if (d.startsWith('20') && d.length === 12) d = d.slice(2);
    if (d.length === 10 && d[0] === '1') d = '0' + d;
    return /^01[0125]\d{8}$/.test(d) ? d : '';
}

export async function hmacHex(secret, data) {
    const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(data)))].map(b => b.toString(16).padStart(2, '0')).join('');
}
export function timingSafeEq(a, b) {
    a = String(a || ''); b = String(b || '');
    if (a.length !== b.length) return false;
    let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return r === 0;
}
export async function verifySignature(secret, rawBody, sig) {
    if (!secret || !sig) return false;
    return timingSafeEq(await hmacHex(secret, rawBody), String(sig).toLowerCase());
}

/**
 * Compare the hub's own answer (remote) with the server's record (rec). Returns { ok, reason, paidEgp }.
 *  - paid, custom-amount order
 *  - the order belongs to THIS merchant and THIS payment record
 *  - the base amount equals what the server asked for
 *  - the paid amount = base + 1..99 piasters (the identifier cents the hub adds)
 */
export function verifyRemote(rec, remote, opts = {}) {
    if (!rec || !remote) return { ok: false, reason: 'no_data' };
    if (remote.status !== 'paid') return { ok: false, reason: 'not_paid' };
    if (remote.verified === 'sandbox' && !opts.allowSandbox) return { ok: false, reason: 'sandbox' };   // test payments never settle real debt
    if (remote.kind !== 'custom') return { ok: false, reason: 'wrong_kind' };
    if (String(remote.customer_ref) !== String(rec.sellerId)) return { ok: false, reason: 'wrong_merchant' };
    if (String(remote.ref_id || '') !== String(rec.id)) return { ok: false, reason: 'wrong_record' };
    const base = toCents(rec.amount), remoteBase = toCents(remote.base_amount), paid = toCents(remote.amount);
    if (!Number.isFinite(base) || base !== remoteBase) return { ok: false, reason: 'amount_mismatch' };
    if (!Number.isFinite(paid) || paid - base < 1 || paid - base > 99) return { ok: false, reason: 'paid_mismatch' };
    return { ok: true, paidEgp: paid / 100 };
}
