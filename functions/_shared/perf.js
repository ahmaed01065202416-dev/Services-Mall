/**
 * functions/_shared/perf.js — real-user performance numbers (p50 / p75 / p95 / p99), stored as HISTOGRAMS.
 *
 * Why histograms and not the average: the average hides the slow visitors (a few 9-second loads vanish inside a "1.2 s"
 * mean). Each browser sends ONE small beacon with its LCP / TTFB / INP / CLS; the server only adds +1 to the bucket the value
 * falls in (`perf_daily/<day>`, fields like `lcp_m_4`). Nothing identifies the visitor — no id, no IP, no user-agent. A percentile
 * is then read from the bucket counts (it is the UPPER edge of the bucket the percentile falls in, i.e. a safe, slightly
 * pessimistic number). Pure functions only, so they are unit-tested (tests/perf.test.mjs).
 */
export const METRICS = {
    lcp:  [500, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000, 15000],   // ms  — Largest Contentful Paint
    ttfb: [100, 200, 400, 600, 800, 1000, 1500, 2000, 3000, 5000],                 // ms  — time to first byte
    inp:  [50, 100, 200, 300, 500, 800, 1200, 2000, 5000],                         // ms  — slowest interaction (Interaction to Next Paint)
    cls:  [10, 25, 50, 100, 150, 250, 500, 1000],                                  // layout shift × 1000
};
export const DEVICES = ['m', 'd'];   // mobile / desktop

/** Index of the bucket a value falls into (the last index = "above the last bound"). */
export function bucketIndex(metric, value) {
    const b = METRICS[metric];
    for (let i = 0; i < b.length; i++) if (value <= b[i]) return i;
    return b.length;
}

/** Validates a beacon body → [{ field, metric }] (at most 4 entries); anything odd is dropped silently. */
export function parseBeacon(body) {
    const dev = body && body.dev === 'm' ? 'm' : body && body.dev === 'd' ? 'd' : null;
    if (!dev || !body.m || typeof body.m !== 'object') return [];
    const out = [];
    for (const metric of Object.keys(METRICS)) {
        const v = Number(body.m[metric]);
        if (!Number.isFinite(v) || v < 0 || v > 600000) continue;
        out.push({ metric, field: `${metric}_${dev}_${bucketIndex(metric, v)}` });
    }
    return out;
}

/** Sums bucket counts of several daily docs for one metric (devices: 'm', 'd' or both) → number[] (length = bounds + 1). */
export function mergeCounts(docs, metric, devices = DEVICES) {
    const n = METRICS[metric].length + 1, sum = new Array(n).fill(0);
    for (const d of docs || []) for (const dev of devices) for (let i = 0; i < n; i++) sum[i] += Number(d && d[`${metric}_${dev}_${i}`]) || 0;
    return sum;
}

/** Percentile p (0-100) from bucket counts → { value, over } (value = upper edge in the metric's unit; over = it is beyond the last bound). */
export function percentile(metric, counts, p) {
    const total = counts.reduce((a, b) => a + b, 0);
    if (!total) return null;
    const need = Math.ceil((p / 100) * total), bounds = METRICS[metric];
    let run = 0;
    for (let i = 0; i < counts.length; i++) {
        run += counts[i];
        if (run >= need) return i < bounds.length ? { value: bounds[i], over: false } : { value: bounds[bounds.length - 1], over: true };
    }
    return null;
}

/** { lcp: { n, p50, p75, p95, p99 }, … } for one device group. CLS is returned in real units (÷1000). */
export function summarize(docs, devices = DEVICES) {
    const out = {};
    for (const metric of Object.keys(METRICS)) {
        const counts = mergeCounts(docs, metric, devices), n = counts.reduce((a, b) => a + b, 0), k = metric === 'cls' ? 1000 : 1;
        const pick = (p) => { const r = percentile(metric, counts, p); return r ? { value: r.value / k, over: r.over } : null; };
        out[metric] = { n, p50: pick(50), p75: pick(75), p95: pick(95), p99: pick(99) };
    }
    return out;
}
