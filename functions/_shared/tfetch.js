/** fetch() with a hard timeout, so a hung upstream (Google APIs, payment gateway, AI/image services) cannot hold a request open. */
export function tfetch(url, opts = {}, ms = 15000) {
    if (opts && opts.signal) return fetch(url, opts);
    return fetch(url, { ...(opts || {}), signal: AbortSignal.timeout(ms) });
}

/**
 * Retry for READ-ONLY calls (Firestore reads, runQuery…): exponential backoff + jitter so a burst of failing requests does
 * not hammer a recovering upstream all at the same moment. Retries only on a network error / timeout, 429 or 503 — never on
 * other statuses (a 400/403/500 will not get better by asking again) and never for writes: pass `idempotent: true`
 * explicitly for a POST that only reads (runQuery). Without it a non-GET request is sent exactly once.
 *   attempt n waits  base·2ⁿ/2 + random(base·2ⁿ/2)   (capped), so about 75–150 ms, then 150–300 ms with the defaults.
 */
export async function rfetch(url, opts = {}, o = {}) {
    const { ms = 15000, retries = 2, base = 150, cap = 1500, idempotent } = o;
    const method = String((opts && opts.method) || 'GET').toUpperCase();
    const safe = idempotent === true || (idempotent !== false && (method === 'GET' || method === 'HEAD'));
    for (let attempt = 0; ; attempt++) {
        try {
            const r = await tfetch(url, opts, ms);
            if (!safe || attempt >= retries || (r.status !== 429 && r.status !== 503)) return r;
        } catch (e) {
            if (!safe || attempt >= retries) throw e;
        }
        const wait = Math.min(cap, base * 2 ** attempt);
        await new Promise((res) => setTimeout(res, wait / 2 + Math.random() * (wait / 2)));
    }
}
