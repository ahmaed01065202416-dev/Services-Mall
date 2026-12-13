/**
 * functions/_shared/errors.js
 * Public error messages. A handler's catch-block used to return `err.message` straight to the browser, which leaks
 * internals (Firestore paths, Google/RTDB error text, env-var names, upstream JSON). Deliberate business errors
 * (Arabic text thrown on purpose, e.g. «الخدمة دي مش متاحة حالياً») pass through unchanged; anything that looks like
 * an infrastructure error is logged server-side and replaced by a generic message.
 */
const INTERNAL = /firestore|rtdb|google|googleapis|gcp|service.?account|server not configured|not configured|_API_KEY|_SECRET|FIREBASE_|ADMIN_|PAYME_|projects\/|https?:\/\/|fetch failed|failed to fetch|network|timeout|timed out|aborted|ECONN|ENOTFOUND|unexpected token|is not a function|is not defined|cannot read|undefined|\bat \S+:\d+/i;

export function safeError(err, fallback = 'Internal server error') {
    const msg = String((err && err.message) || '');
    if (!msg || INTERNAL.test(msg)) {
        if (msg) console.error('[internal-error]', msg.slice(0, 300));
        return fallback;
    }
    return msg.length > 300 ? fallback : msg;
}
