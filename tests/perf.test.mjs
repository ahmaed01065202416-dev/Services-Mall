import test from 'node:test';
import assert from 'node:assert/strict';
import { bucketIndex, parseBeacon, mergeCounts, percentile, summarize, METRICS } from '../functions/_shared/perf.js';

test('bucketIndex: edges belong to the lower bucket, beyond the last bound goes to the overflow bucket', () => {
    assert.equal(bucketIndex('lcp', 0), 0);
    assert.equal(bucketIndex('lcp', 500), 0);
    assert.equal(bucketIndex('lcp', 501), 1);
    assert.equal(bucketIndex('lcp', 15000), METRICS.lcp.length - 1);
    assert.equal(bucketIndex('lcp', 99999), METRICS.lcp.length);
});

test('parseBeacon keeps only valid numbers and needs a device flag', () => {
    assert.deepEqual(parseBeacon({ dev: 'm', m: { lcp: 1800, ttfb: 'x', inp: -5, cls: 12 } }).map((x) => x.field), ['lcp_m_3', 'cls_m_1']);
    assert.deepEqual(parseBeacon({ dev: 'z', m: { lcp: 1 } }), []);
    assert.deepEqual(parseBeacon({ dev: 'd' }), []);
    assert.deepEqual(parseBeacon(null), []);
    assert.deepEqual(parseBeacon({ dev: 'd', m: { lcp: 9e9 } }), []);   // absurd values are dropped
});

test('percentiles come from bucket counts and expose the slow tail that an average hides', () => {
    // 95 fast loads (≤ 1 s) + 5 very slow ones (> 15 s): the mean looks fine, p99 must not
    const docs = [{ lcp_m_1: 95, [`lcp_m_${METRICS.lcp.length}`]: 5 }];
    const c = mergeCounts(docs, 'lcp', ['m']);
    assert.equal(percentile('lcp', c, 50).value, 1000);
    assert.equal(percentile('lcp', c, 95).value, 1000);
    const p99 = percentile('lcp', c, 99);
    assert.equal(p99.over, true);
    assert.equal(p99.value, 15000);
});

test('summarize: counts add up across days and devices; empty data gives null, CLS is scaled', () => {
    const docs = [{ lcp_m_2: 3, lcp_d_0: 1, cls_m_1: 2 }, { lcp_m_2: 1 }];
    const s = summarize(docs);
    assert.equal(s.lcp.n, 5);
    assert.equal(s.lcp.p50.value, 1500);
    assert.equal(s.cls.p50.value, 0.025);
    assert.equal(s.inp.n, 0);
    assert.equal(s.inp.p95, null);
    assert.equal(summarize(docs, ['d']).lcp.n, 1);
});
