/**
 * ============================================================================
 * functions/api/fawaterak-webhook.js — Route: /api/fawaterak-webhook
 * ============================================================================
 * Fawaterak calls this directly from their own server once an invoice is
 * paid (per their docs: "this web hook only fires when invoice status
 * changed to Paid"). We verify the HMAC-SHA256 signature they send, then
 * finalize the matching pending_payments record — same pattern as Paymob.
 *
 * Set this URL in Fawaterak Dashboard → Integrations → Webhook URL as a
 * fallback (we also send it per-invoice via redirectionUrls.webhookUrl,
 * which takes priority, so this works even before you paste it there).
 * ============================================================================
 */
import { finalizePendingPayment, hmacHex, timingSafeEqual } from './payment.js';
import { activateSubscriptionToken } from './subscription.js';
import { activateAdPayment } from './ads.js';
import { activateStorePayment } from './stores.js';
import { activateMarketerPayment } from './affiliate.js';
import { invoiceMatches } from '../_shared/invoice-binding.js';

export async function onRequest(context) {
    const { request, env } = context;
    if (request.method !== 'POST') return new Response('OK', { status: 200 });

    let data;
    try {
        data = await request.json();
    } catch (_) {
        return new Response('OK', { status: 200 });
    }

    try {
        if (env.FAWATERAK_API_KEY) {
            const queryParam = `InvoiceId=${data.invoice_id}&InvoiceKey=${data.invoice_key}&PaymentMethod=${data.payment_method}`;
            const computed = await hmacHex(env.FAWATERAK_API_KEY, queryParam, 'SHA-256');
            const provided = data.hashKey || data.hashkey || '';
            // Timing-safe comparison — a plain !== leaks timing info that can
            // theoretically help an attacker forge a valid signature byte-by-byte.
            if (!timingSafeEqual(computed, String(provided))) {
                console.error('[FawaterakWebhook] hash mismatch');
                return new Response('Invalid signature', { status: 400 });
            }
        } else if (env.ALLOW_SIMULATED_PAYMENTS === 'true') {
            // No key configured yet = demo mode, and the operator has explicitly
            // opted into it (same flag payment.js requires). We still process
            // the webhook so the demo/dev flow works end-to-end.
            console.warn('[FawaterakWebhook] FAWATERAK_API_KEY not set — signature NOT verified (ALLOW_SIMULATED_PAYMENTS=true, demo mode only)');
        } else {
            // ⚠️ CRITICAL FIX (found in audit): this branch used to fall through
            // and finalize the payment anyway with zero verification whenever
            // the key was simply missing — meaning ANYONE could POST a fake
            // "paid" event straight to this URL for any pending order id and
            // get it marked paid for free, with no key required at all. Now:
            // without a key AND without the explicit demo-mode opt-in, refuse.
            console.error('[FawaterakWebhook] FAWATERAK_API_KEY not set and ALLOW_SIMULATED_PAYMENTS not enabled — refusing unsigned webhook');
            return new Response('Payment gateway not configured', { status: 400 });
        }

        // payLoad was set to { orderId } for a normal purchase, or
        // { subscriptionId } for a recurring subscription's first payment —
        // Fawaterak echoes it back as-is (may arrive as a JSON string or object).
        let payLoad = data.pay_load;
        if (typeof payLoad === 'string') { try { payLoad = JSON.parse(payLoad); } catch (_) { payLoad = null; } }

        // The signature above does NOT cover pay_load, so confirm this signed invoice was really created for the item
        // pay_load names (see _shared/invoice-binding.js). Otherwise a replayed/edited pay_load could activate someone else's item.
        if (payLoad) {
            const m = await invoiceMatches(env, data.invoice_key, payLoad);
            if (!m.ok) {
                console.error('[FawaterakWebhook] invoice/pay_load mismatch — refused:', m.reason);
                return new Response('Invoice mismatch', { status: 400 });
            }
            if (m.legacy) console.warn('[FawaterakWebhook] invoice has no binding (created before binding existed) — accepted');
        }

        if (payLoad && payLoad.subscriptionId) {
            // ⚠️ See functions/api/subscription.js header note: the exact field
            // Fawaterak uses to return a saved-card token isn't confirmed from
            // public docs, so we defensively check the common names. Whatever
            // arrives gets logged either way, so you can check real logs after
            // a test subscription and adjust this list if needed.
            const token = data.customer_token || data.customerToken || data.card_token || data.token || null;
            console.log('[FawaterakWebhook] subscription first payment for', payLoad.subscriptionId, '— token present:', !!token, token ? '' : 'payload keys: ' + Object.keys(data || {}).join(','));   // keys only — the full payload can hold customer/card data
            await activateSubscriptionToken(env, payLoad.subscriptionId, token || 'UNCONFIRMED_NO_TOKEN_RECEIVED');
            return new Response('OK', { status: 200 });
        }

        // Seller paid for an ad placement (see functions/api/ads.js) — moves it
        // from pending_payment to pending_review. Signature already verified above.
        if (payLoad && payLoad.adId) {
            const r = await activateAdPayment(env, payLoad.adId, data.invoice_id);
            console.log('[FawaterakWebhook] ad payment:', payLoad.adId, JSON.stringify(r));
            return new Response('OK', { status: 200 });
        }

        // Seller paid for a featured-store package (see functions/api/stores.js).
        if (payLoad && payLoad.storeSubId) {
            const r = await activateStorePayment(env, payLoad.storeSubId, data.invoice_id);
            console.log('[FawaterakWebhook] store plan payment:', payLoad.storeSubId, JSON.stringify(r));
            return new Response('OK', { status: 200 });
        }

        // Marketer program: subscription plan or settlement of fees owed (see functions/api/affiliate.js).
        if (payLoad && (payLoad.mktSubId || payLoad.mktDuesId)) {
            const r = await activateMarketerPayment(env, payLoad, data.invoice_id);
            console.log('[FawaterakWebhook] marketer payment:', JSON.stringify(payLoad), JSON.stringify(r));
            return new Response('OK', { status: 200 });
        }

        const orderId = payLoad && payLoad.orderId;
        if (!orderId) {
            console.error('[FawaterakWebhook] no orderId in pay_load');
            return new Response('OK', { status: 200 });
        }

        const result = await finalizePendingPayment(orderId, env, { paymentId: data.invoice_id, method: 'fawaterak' });
        console.log('[FawaterakWebhook] processed:', JSON.stringify(result));
    } catch (err) {
        console.error('[FawaterakWebhook] Error:', err.message);
        return new Response('Server error', { status: 500 });
    }

    return new Response('OK', { status: 200 });
}
