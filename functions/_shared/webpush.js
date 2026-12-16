/**
 * functions/_shared/webpush.js — Web Push (RFC 8030 / 8291 aes128gcm / RFC 8292 VAPID) with WebCrypto only.
 * No third-party service: the browser's own push service (FCM for Chrome, Mozilla, Apple) delivers it.
 *
 * Env: VAPID_PUBLIC_KEY  (base64url, 65-byte uncompressed P-256 point)
 *      VAPID_PRIVATE_KEY (base64url, 32-byte private scalar "d")
 *      VAPID_SUBJECT     (optional, mailto:… or https://… — defaults to the site URL)
 * Generate the pair once with:  node scripts/gen-vapid.mjs
 */
const enc = new TextEncoder();

export const b64u = {
    enc(buf) { const b = new Uint8Array(buf); let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
    dec(str) { const s = String(str).replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4)); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; },
};
const concat = (...arrs) => { const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0)); let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; } return out; };

async function hkdf(salt, ikm, info, length) {
    const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** RFC 8291: encrypt `payload` (string|Uint8Array) for one subscription { keys: { p256dh, auth } }. */
export async function encryptPayload(sub, payload) {
    const body = typeof payload === 'string' ? enc.encode(payload) : payload;
    const uaPublic = b64u.dec(sub.keys.p256dh), authSecret = b64u.dec(sub.keys.auth);
    if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error('bad subscription keys');
    const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
    const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));
    const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
    const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
    const plain = concat(body, new Uint8Array([2]));                       // 0x02 = last (and only) record
    if (plain.length > 4096 - 17) throw new Error('payload too large');
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, plain));
    const rs = new Uint8Array([0, 0, 16, 0]);                              // record size 4096
    return concat(salt, rs, new Uint8Array([65]), asPublic, cipher);
}

/** RFC 8292 VAPID header for the push service that owns `endpoint`. */
export async function vapidHeaders(env, endpoint, now = Date.now()) {
    const pub = b64u.dec(env.VAPID_PUBLIC_KEY), d = env.VAPID_PRIVATE_KEY;
    if (pub.length !== 65 || !d) throw new Error('VAPID keys are not configured');
    const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d, x: b64u.enc(pub.slice(1, 33)), y: b64u.enc(pub.slice(33, 65)) }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const aud = new URL(endpoint).origin;
    const head = b64u.enc(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
    const claims = b64u.enc(enc.encode(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || 'mailto:admin@mall-services.pages.dev' })));
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + claims)));   // raw r||s (what JWS wants)
    return { Authorization: `vapid t=${head}.${claims}.${b64u.enc(sig)}, k=${env.VAPID_PUBLIC_KEY}` };
}

/** Send one push. Returns { ok, status, gone } — `gone` (404/410) means the subscription is dead and should be deleted. */
export async function sendWebPush(env, sub, payloadObj, fetchFn = fetch) {
    const body = await encryptPayload(sub, JSON.stringify(payloadObj));
    const res = await fetchFn(sub.endpoint, {
        method: 'POST',
        headers: { ...(await vapidHeaders(env, sub.endpoint)), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal' },
        body,
    });
    return { ok: res.status >= 200 && res.status < 300, status: res.status, gone: res.status === 404 || res.status === 410 };
}
