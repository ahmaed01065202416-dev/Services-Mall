/** fetch() with a hard timeout, so a hung upstream (Google APIs, payment gateway, AI/image services) cannot hold a request open. */
export function tfetch(url, opts = {}, ms = 15000) {
    if (opts && opts.signal) return fetch(url, opts);
    return fetch(url, { ...(opts || {}), signal: AbortSignal.timeout(ms) });
}
