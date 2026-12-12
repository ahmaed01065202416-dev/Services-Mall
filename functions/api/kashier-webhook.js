/**
 * ============================================================================
 * functions/api/kashier-webhook.js — Route: /api/kashier-webhook
 * ============================================================================
 * ⚠️ SCAFFOLD, NOT VERIFIED. Mirrors fawaterak-webhook.js's structure (same
 * finalizePendingPayment pipeline) so this is a small diff once it's real —
 * but the signature-verification method and field names below are
 * PLACEHOLDERS. I don't have access to Kashier's real webhook docs (behind a
 * merchant login), so this intentionally does NOT verify any signature yet
 * and logs a loud warning instead of pretending to be secure.
 *
 * Before going live with real payments through Kashier:
 *   1. Log into the Kashier merchant dashboard → find their webhook/redirect
 *      signature docs (method — HMAC? which hash? which fields are signed?
 *      which header or body field carries the signature?).
 *   2. Replace the TODO block below with the real verification, following
 *      the exact pattern fawaterak-webhook.js uses (hmacHex + timingSafeEqual
 *      are already available, imported from payment.js).
 *   3. Replace `data.TODO_*` field reads with Kashier's real payload shape —
 *      set this URL in the Kashier dashboard's webhook config once confirmed.
 * Until step 2 is done, do NOT rely on this endpoint for real money — anyone
 * could POST a fake "paid" event to it.
 * ============================================================================
 */

export async function onRequest(context) {
    const { request } = context;
    if (request.method !== 'POST') return new Response('OK', { status: 200 });
    // SECURITY: finalizing a payment without verifying the provider's signature would let anyone POST a fake "paid" event.
    // Signature verification is not implemented yet (see header note), so this endpoint refuses to finalize anything.
    console.error('[KashierWebhook] Blocked — signature verification not implemented yet (see file header).');
    return new Response('Not implemented', { status: 501 });
}
