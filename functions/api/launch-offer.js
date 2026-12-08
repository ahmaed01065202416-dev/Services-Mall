/**
 * functions/api/launch-offer.js — GET /api/launch-offer
 * What the public /sell page may say, straight from the admin settings (settings/duesConfig), never hardcoded:
 *   { success, offer: { active, until }, commission: { products, services }, online: bool }
 * Edge-cached for a few minutes. Nothing private is exposed (no limits, no pay details).
 */
import { fsGet } from '../_shared/gcp.js';
import { edgeCached } from '../_shared/edge-cache.js';
import { normalizeConfig, launchOfferActive } from '../_shared/dues.js';

const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' };

/** Pure (unit-testable). */
export function publicOffer(cfg, now = new Date()) {
    const active = launchOfferActive(cfg, now);
    return { active, until: active ? cfg.LAUNCH_FREE_UNTIL : '' };
}

async function handle(context) {
    const { request, env } = context;
    if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: { ...HEADERS, 'Access-Control-Allow-Methods': 'GET, OPTIONS' } });
    if (request.method !== 'GET') return new Response(JSON.stringify({ success: false, error: 'method not allowed' }), { status: 405, headers: HEADERS });
    try {
        const cfg = normalizeConfig(await fsGet(env, 'settings/duesConfig').catch(() => null));
        const body = { success: true, offer: publicOffer(cfg), commission: cfg.COMMISSION, online: !!cfg.ONLINE_PAYMENT_VISIBLE };
        return new Response(JSON.stringify(body), { status: 200, headers: { ...HEADERS, 'Cache-Control': 'public, max-age=120' } });
    } catch (err) {
        console.error('[launch-offer]', err && err.message);
        return new Response(JSON.stringify({ success: false, error: 'unavailable' }), { status: 500, headers: HEADERS });
    }
}

export const onRequest = (context) => edgeCached(context, { params: [], cap: 300, ttl: 120, swr: 600, limit: 60 }, () => handle(context));
