import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('listing views: counted server-side once per call, owner excluded, shown to the seller', () => {
  const a = read('functions/api/analytics.js');
  assert.match(a, /body\.kind === 'listing'/); assert.match(a, /listing_daily\/\$\{listingId\}_\$\{today\}/);
  assert.match(a, /!\(auth && auth\.uid === svc\.sellerId\)/); assert.match(a, /currentDocument: \{ exists: true \}/);
  assert.match(a, /views: \{ last30: views30/);
  const c = read('js/analytics-track.js');
  assert.match(c, /ms_lv_/); assert.match(c, /listing\(serviceId, s\.sellerId\)/);
  assert.match(read('firestore.rules'), /match \/listing_daily\/\{id\}\s+\{ allow read, write: if false; \}/);
  assert.match(read('js/stores.js'), /Listing views \(30 days\)/);
});

test('chat push: participants only, 5-minute throttle, no message text, wired from the chat', () => {
  const p = read('functions/api/push.js');
  assert.match(p, /CHAT_PING_GAP = 5 \* 60 \* 1000/); assert.match(p, /case 'chatPing'/); assert.match(p, /مش طرف في الطلب ده/);
  assert.ok(!/body\.text|msg\.text/.test(p.slice(p.indexOf('async function chatPing'), p.indexOf('function urlFor'))), 'the message text never enters the notification');
  const w = read('js/order-workspace.js');
  assert.ok((w.match(/_pingChat\(_currentOrderId\)/g) || []).length === 2, 'text + file messages both ping');
  assert.match(read('firestore.rules'), /match \/chat_ping\/\{id\}\s+\{ allow read, write: if false; \}/);
});

test('admin: Escrow wording follows the real payment mode; dues cards exist', () => {
  const d = read('js/dashboard.js') + read('admin-tools/admin-dashboard.js');
  assert.match(d, /id="adminModePill"/); assert.match(d, /const escrowMode = window\.DuesClient \? !!window\.DuesClient\.online\(\) : true/);
  assert.match(d, /نظام الدفع المباشر/); assert.match(d, /_loadDuesCards/); assert.match(d, /adminOverview/);
  assert.ok(!/\$\{isAr\?'نظام الضمان Escrow نشط':'Escrow system active'\}\n/.test(d.replace(/\r/g, '')), 'no hard-coded "Escrow active" pill left');
});

test('dues pages: English layer (dictionary + composite sentences), Arabic kept as the default', () => {
  const s = read('js/dues.js');
  assert.match(s, /function isEn\(\)/); assert.match(s, /function localize\(root\)/); assert.match(s, /T\('الدفع <b>نقدي ل'/);
  assert.match(s, /toLocaleString\(isEn\(\) \? 'en-GB' : 'ar-EG'/); assert.match(s, /' EGP'/);
  for (const k of ['Dues & commission', 'Submit proof', 'Platform commission rate', 'Previous payment proofs']) assert.ok(s.includes(k), k);
});
