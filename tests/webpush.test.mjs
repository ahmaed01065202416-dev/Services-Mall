import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto as crypto } from 'node:crypto';
import { b64u, encryptPayload, vapidHeaders, sendWebPush } from '../functions/_shared/webpush.js';
globalThis.crypto ??= crypto;

const enc = new TextEncoder(), dec = new TextDecoder();
async function hkdf(salt, ikm, info, len) {
    const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };

// A browser, played by the test: makes a subscription and decrypts what the server sends (RFC 8291 §3.4).
async function makeBrowser() {
    const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const sub = { endpoint: 'https://push.example.test/send/abc', keys: { p256dh: b64u.enc(pub), auth: b64u.enc(auth) } };
    const decrypt = async (msg) => {
        const salt = msg.slice(0, 16), idlen = msg[20], asPub = msg.slice(21, 21 + idlen), cipher = msg.slice(21 + idlen);
        const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
        const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, kp.privateKey, 256));
        const ikm = await hkdf(auth, ecdh, cat(enc.encode('WebPush: info\0'), pub, asPub), 32);
        const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
        const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
        const k = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
        const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, k, cipher));
        assert.equal(plain[plain.length - 1], 2, 'padding delimiter');
        return dec.decode(plain.slice(0, -1));
    };
    return { sub, decrypt };
}
async function makeVapid() {
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
    const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
    return { env: { VAPID_PUBLIC_KEY: b64u.enc(pub), VAPID_PRIVATE_KEY: jwk.d, VAPID_SUBJECT: 'mailto:t@example.test' }, publicKey: kp.publicKey };
}

test('payload round-trips through aes128gcm (Arabic text included)', async () => {
    const b = await makeBrowser();
    const msg = JSON.stringify({ title: '🛒 طلب جديد', body: 'طلب على: تيشيرت' });
    assert.equal(await b.decrypt(await encryptPayload(b.sub, msg)), msg);
});
test('two sends of the same text differ (fresh salt + ephemeral key)', async () => {
    const b = await makeBrowser();
    const a = await encryptPayload(b.sub, 'x'), c = await encryptPayload(b.sub, 'x');
    assert.notDeepEqual(a, c);
});
test('VAPID JWT is a valid ES256 signature over header.claims for the endpoint origin', async () => {
    const v = await makeVapid();
    const h = await vapidHeaders(v.env, 'https://push.example.test/send/abc', 1_800_000_000_000);
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h.Authorization);
    assert.ok(m); assert.equal(m[4], v.env.VAPID_PUBLIC_KEY);
    const claims = JSON.parse(dec.decode(b64u.dec(m[2])));
    assert.equal(claims.aud, 'https://push.example.test'); assert.equal(claims.sub, 'mailto:t@example.test');
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, v.publicKey, b64u.dec(m[3]), enc.encode(m[1] + '.' + m[2]));
    assert.equal(ok, true);
});
test('sendWebPush posts the encrypted body with the right headers and reports dead subscriptions', async () => {
    const b = await makeBrowser(), v = await makeVapid();
    let seen;
    const fake = status => async (url, init) => { seen = { url, init }; return { status }; };
    const r = await sendWebPush(v.env, b.sub, { title: 'hi' }, fake(201));
    assert.deepEqual(r, { ok: true, status: 201, gone: false });
    assert.equal(seen.url, b.sub.endpoint); assert.equal(seen.init.headers['Content-Encoding'], 'aes128gcm'); assert.match(seen.init.headers.Authorization, /^vapid t=/);
    assert.equal(JSON.parse(await b.decrypt(seen.init.body)).title, 'hi');
    assert.equal((await sendWebPush(v.env, b.sub, {}, fake(410))).gone, true);
    assert.equal((await sendWebPush(v.env, b.sub, {}, fake(404))).gone, true);
    assert.equal((await sendWebPush(v.env, b.sub, {}, fake(500))).gone, false);
});
test('bad keys / missing VAPID config are rejected', async () => {
    await assert.rejects(() => encryptPayload({ keys: { p256dh: 'AAAA', auth: 'AAAA' } }, 'x'));
    await assert.rejects(() => vapidHeaders({}, 'https://x.test/p'));
});

import { validEndpoint } from '../functions/api/push.js';
test('only real push-service hosts are accepted as endpoints (no SSRF)', () => {
    for (const ok of ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/Qx', 'https://wns2-par02p.notify.windows.com/?token=1'])
        assert.equal(validEndpoint(ok), true, ok);
    for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example.com/', 'https://fcm.googleapis.com.evil.com/x', 'https://169.254.169.254/latest', 'https://localhost/x', 'not a url'])
        assert.equal(validEndpoint(bad), false, bad);
});
