// cron-worker/index.js — Cloudflare Worker with Cron Trigger
// Runs daily (see cron schedule in wrangler.toml): calls the Pages site's
// /api/ai-generate (action "tick": obeys the dashboard switch), /api/quality-score to
// recompute seller rankings, /api/subscription to bill due subscriptions,
// then pings Google's sitemap endpoint.
//
// Deploy separately from the Pages project:
//   cd cron-worker && npx wrangler deploy
// Set SITE_URL as a variable (below) or via `wrangler secret put SITE_URL`

export default {
  async scheduled(event, env, ctx) {
    // every minute: deliver new notifications as device pushes. once a day: the daily job.
    if (event.cron === '* * * * *') ctx.waitUntil(runPushSweep(env));
    else ctx.waitUntil(runDailyJob(env));
  },
  // Optional: allow manual trigger via HTTP for testing
  async fetch(request, env) {
    // SECURITY: this URL is public. Without a check, anyone could trigger the daily job
    // (AI article generation = paid API credits, subscription billing, dispute flagging).
    const sent = request.headers.get('x-admin-token') || '';
    const secret = String(env.ADMIN_SECRET || '');
    let diff = sent.length ^ secret.length;
    for (let i = 0; i < Math.max(sent.length, secret.length); i++) diff |= (sent.charCodeAt(i) || 0) ^ (secret.charCodeAt(i) || 0);
    if (!secret || diff !== 0) return new Response('Forbidden', { status: 403 });
    const result = await runDailyJob(env);
    return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } });
  },
};

async function runDailyJob(env) {
  console.log('[CRON] Daily job started:', new Date().toISOString());
  const baseUrl = env.SITE_URL || 'https://your-site.pages.dev';

  try {
    const res = await fetch(`${baseUrl}/api/ai-generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(env.ADMIN_SECRET ? { 'X-Admin-Token': env.ADMIN_SECRET } : {}),
      },
      // 'tick' obeys the dashboard switch (settings/seoAuto.enabled) and publishMode; the old 'bulk' call wrote
      // articles every day no matter what the switch said (and collided with the marketing agent's articles).
      body: JSON.stringify({ action: 'tick' }),
    });
    const result = await res.json();
    console.log('[CRON] SEO tick:', JSON.stringify(result).slice(0, 300));

    // Ping Google sitemap
    const pingUrl = `https://www.google.com/ping?sitemap=${encodeURIComponent(baseUrl + '/sitemap.xml')}`;
    fetch(pingUrl).catch(() => {});

    // Recompute every seller's Quality Score (rating + completion rate +
    // activity — see functions/api/quality-score.js for the formula).
    let qualityResult = null;
    try {
      const qRes = await fetch(`${baseUrl}/api/quality-score`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(env.ADMIN_SECRET ? { 'X-Admin-Token': env.ADMIN_SECRET } : {}),
        },
        body: JSON.stringify({}),
      });
      qualityResult = await qRes.json();
      console.log('[CRON] Quality scores recomputed for:', qualityResult.sellersProcessed, 'sellers');
    } catch (qErr) {
      console.error('[CRON] Quality score job failed:', qErr.message);
    }

    // Charge any due recurring subscriptions (checks nextBillingDate itself,
    // so calling this daily is safe — nothing bills more than once/month).
    let subsResult = null;
    try {
      const sRes = await fetch(`${baseUrl}/api/subscription`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(env.ADMIN_SECRET ? { 'X-Admin-Token': env.ADMIN_SECRET } : {}),
        },
        body: JSON.stringify({ action: 'chargeDue' }),
      });
      subsResult = await sRes.json();
      console.log('[CRON] Subscriptions charged:', subsResult.processed);
    } catch (sErr) {
      console.error('[CRON] Subscription billing job failed:', sErr.message);
    }

    // Flag orders stuck in DELIVERED past AUTO_DISPUTE_DAYS with no dispute
    // opened — opens a dispute for admin review (does NOT auto-pay the
    // seller; the delivery could still be legitimately in transit). See
    // functions/api/payment.js (autoFlagStaleDeliveries).
    let autoDisputeResult = null;
    try {
      const arRes = await fetch(`${baseUrl}/api/payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(env.ADMIN_SECRET ? { 'X-Admin-Token': env.ADMIN_SECRET } : {}),
        },
        body: JSON.stringify({ action: 'autoFlagStaleDeliveries' }),
      });
      autoDisputeResult = await arRes.json();
      console.log('[CRON] Auto-flagged stale deliveries:', autoDisputeResult.flagged);
    } catch (arErr) {
      console.error('[CRON] Auto-flag job failed:', arErr.message);
    }

    // Ads: end finished ads, send the "ending soon" reminder, drop abandoned
    // unpaid requests (see functions/api/ads.js expireSweep). The public feed
    // also filters by endAt, so ads vanish at their exact end time regardless.
    let adsResult = null;
    try {
      const adRes = await fetch(`${baseUrl}/api/ads`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(env.ADMIN_SECRET ? { 'X-Admin-Token': env.ADMIN_SECRET } : {}),
        },
        body: JSON.stringify({ action: 'expireSweep' }),
      });
      adsResult = await adRes.json();
      console.log('[CRON] Ads sweep:', JSON.stringify(adsResult));
    } catch (adErr) {
      console.error('[CRON] Ads sweep failed:', adErr.message);
    }

    // Ratings: re-derive every service's rating/reviewCount from the real
    // reviews (heals anything missed + reviews deleted by admin).
    let ratingsResult = null;
    try {
      const rtRes = await fetch(`${baseUrl}/api/ratings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(env.ADMIN_SECRET ? { 'X-Admin-Token': env.ADMIN_SECRET } : {}),
        },
        body: JSON.stringify({ action: 'syncAll' }),
      });
      ratingsResult = await rtRes.json();
      console.log('[CRON] Ratings synced:', JSON.stringify(ratingsResult));
    } catch (rtErr) {
      console.error('[CRON] Ratings sync failed:', rtErr.message);
    }

    // Dropshipping: remind suppliers (and resellers) about orders not shipped within the SLA.
    let dropshipResult = null;
    try {
      const dsRes = await fetch(`${baseUrl}/api/dropship`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(env.ADMIN_SECRET ? { 'X-Admin-Token': env.ADMIN_SECRET } : {}) },
        body: JSON.stringify({ action: 'slaSweep' }),
      });
      dropshipResult = await dsRes.json();
      console.log('[CRON] Dropship SLA sweep:', JSON.stringify(dropshipResult));
    } catch (dsErr) {
      console.error('[CRON] Dropship SLA sweep failed:', dsErr.message);
    }

      // ── Delivery follow-up: ask buyers whether the order arrived once the merchant's delivery period passed (functions/api/delivery-followup.js)
      try {
        const dfRes = await fetch(`${baseUrl}/api/delivery-followup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(env.ADMIN_SECRET ? { 'X-Admin-Token': env.ADMIN_SECRET } : {}) },
          body: JSON.stringify({ action: 'sweep' }),
        });
        console.log('[CRON] Delivery follow-up:', JSON.stringify(await dfRes.json()).slice(0, 300));
      } catch (dfErr) {
        console.error('[CRON] Delivery follow-up failed:', dfErr.message);
      }

    return { ok: true, dropship: dropshipResult, ads: adsResult, ratings: ratingsResult, generated: result.count, qualityScores: qualityResult && qualityResult.sellersProcessed, subscriptionsCharged: subsResult && subsResult.processed, autoFlagged: autoDisputeResult && autoDisputeResult.flagged };
  } catch (err) {
    console.error('[CRON] Failed:', err.message);
    return { error: err.message };
  }
}


async function runPushSweep(env) {
  const baseUrl = env.SITE_URL || 'https://your-site.pages.dev';
  try {
    const res = await fetch(`${baseUrl}/api/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(env.ADMIN_SECRET ? { 'X-Admin-Token': env.ADMIN_SECRET } : {}) },
      body: JSON.stringify({ action: 'sweep' }),
    });
    const r = await res.json().catch(() => ({}));
    if (r.sent) console.log('[CRON] push sweep:', JSON.stringify(r));
  } catch (e) { console.warn('[CRON] push sweep failed:', e && e.message); }
}
