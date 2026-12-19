/**
 * functions/_shared/invoice-binding.js
 * Binds a gateway invoice to the ONE thing it was created for (order / subscription / ad / store plan / marketer plan or dues).
 *
 * Why: the gateway's webhook signature covers only InvoiceId + InvoiceKey + PaymentMethod — NOT the `pay_load` that tells us
 * which order/subscription to activate. A valid signed webhook (e.g. from a cheap invoice the attacker paid honestly) could
 * therefore be replayed with a different pay_load and activate a different, more expensive item. Recording
 * invoiceKey → pay_load at creation time and checking it in the webhook closes that hole.
 *
 * Rollout: invoices created before this existed have no binding. They are accepted (with a warning) unless
 * env.FAWATERAK_STRICT_BINDING === 'true' — turn that on once old invoices have expired.
 */
import { fsGet, fsSet } from './gcp.js';

const KEYS = ['orderId', 'subscriptionId', 'adId', 'storeSubId', 'mktSubId', 'mktDuesId'];
const docId = (k) => String(k == null ? '' : k).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 128);

/** Canonical "what is this invoice for" string, e.g. "orderId:ABC123". null when the payload names nothing we know. */
export function payloadRef(payLoad) {
    if (!payLoad || typeof payLoad !== 'object') return null;
    const parts = KEYS.filter((k) => payLoad[k] !== undefined && payLoad[k] !== null && payLoad[k] !== '').map((k) => `${k}:${payLoad[k]}`);
    return parts.length ? parts.sort().join('|') : null;
}

/** Call right after the gateway returned a new invoice. Never throws (a binding failure must not break a payment). */
export async function bindInvoice(env, invoiceKey, payLoad) {
    const id = docId(invoiceKey), ref = payloadRef(payLoad);
    if (!id || !ref) { console.warn('[invoice-binding] cannot bind: missing invoiceKey or pay_load'); return false; }
    try { await fsSet(env, `gateway_invoices/${id}`, { ref, createdAt: new Date() }, true); return true; }
    catch (e) { console.error('[invoice-binding] write failed:', e.message); return false; }
}

/** Webhook side. { ok:true } = the signed invoice really belongs to this pay_load (or is a legacy unbound invoice). */
export async function invoiceMatches(env, invoiceKey, payLoad) {
    const strict = env.FAWATERAK_STRICT_BINDING === 'true';
    const ref = payloadRef(payLoad), id = docId(invoiceKey);
    if (!ref) return { ok: false, reason: 'no_ref' };
    if (!id) return strict ? { ok: false, reason: 'no_invoice_key' } : { ok: true, legacy: true };
    const doc = await fsGet(env, `gateway_invoices/${id}`).catch(() => null);
    if (!doc) return strict ? { ok: false, reason: 'unbound' } : { ok: true, legacy: true };
    return doc.ref === ref ? { ok: true } : { ok: false, reason: 'mismatch' };
}
