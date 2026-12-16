// Generates the VAPID key pair for Web Push. Run once:  node scripts/gen-vapid.mjs
// Put VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in the Cloudflare Pages project (Settings → Variables and Secrets;
// the private one as a *secret*). Never commit them.
import { webcrypto as crypto } from 'node:crypto';
const b64u = b => Buffer.from(b).toString('base64url');
const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
console.log('VAPID_PUBLIC_KEY=' + b64u(pub));
console.log('VAPID_PRIVATE_KEY=' + jwk.d);
