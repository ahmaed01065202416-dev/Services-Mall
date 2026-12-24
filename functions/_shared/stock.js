/**
 * functions/_shared/stock.js — stock handling shared by every flow that sells a stock-limited listing.
 * The old code read `stockLimit`, subtracted 1 and wrote the result back: two buyers paying at the same moment both wrote
 * the same value (a lost update → oversell). The decrement is now one atomic server-side increment; the listing is switched
 * off once the stock reaches zero.
 */
import { fsGet, fsSet, fsCommit, writeIncrement } from './gcp.js';

export async function decrementStockLimit(env, serviceId, n = 1) {
    await fsCommit(env, [writeIncrement(env, `services/${serviceId}`, 'stockLimit', -Math.max(1, Math.floor(Number(n)) || 1))]);
    const s = await fsGet(env, `services/${serviceId}`).catch(() => null);
    if (s && Number(s.stockLimit) <= 0) await fsSet(env, `services/${serviceId}`, { stockLimit: 0, active: false }, true);
}
