// Batch 2: merchant approval + SMS (server), print/share sheet, product orders without «تسليم الخدمة», today's orders, rules lock.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { installFake } from './_fake-env.mjs';
import { onRequest, normalizeEgPhone, sendSms } from '../functions/api/order-notify.js';

const rd = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const call = (env, body, token) => onRequest({ env, request: new Request('https://mall.example/api/order-notify', { method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }) });

async function world(extraEnv = {}) {
    const w = await installFake(async () => new Response('{}'));
    Object.assign(w.env, extraEnv);
    w.seed('orders/ord_ABCDEF123456', { sellerId: 'seller1', buyerId: 'buyer1', buyerName: 'Sara', serviceTitle: 'Mug', price: 90, status: 'payment_held',
        listingType: 'product', shippingInfo: { fullName: 'Sara A', phone: '01012345678', address: 'Mansoura' } });
    return w;
}

test('phone normalisation: Egyptian mobiles only', () => {
    assert.equal(normalizeEgPhone('01012345678'), '201012345678');
    assert.equal(normalizeEgPhone('+20 101 234 5678'), '201012345678');
    assert.equal(normalizeEgPhone('0020 1112345678'), '201112345678');
    assert.equal(normalizeEgPhone('0212345678'), '');
    assert.equal(normalizeEgPhone('abc'), '');
});

test('approve: only the order\'s seller; stamps approval once; notifies buyer; no SMS provider → honest "not_configured"', async () => {
    const { env, get, count } = await world();
    assert.equal((await call(env, { action: 'approve', orderId: 'ord_ABCDEF123456' })).status, 401);
    assert.equal((await call(env, { action: 'approve', orderId: 'ord_ABCDEF123456' }, 'tok_buyer1')).status, 403, 'buyer must not approve');
    assert.equal((await call(env, { action: 'approve', orderId: 'ord_ABCDEF123456' }, 'tok_stranger')).status, 403);
    assert.equal((await call(env, { action: 'approve', orderId: 'nope' }, 'tok_seller1')).status, 404);
    const r = await call(env, { action: 'approve', orderId: 'ord_ABCDEF123456' }, 'tok_seller1');
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.success, true); assert.equal(j.sms.sent, false); assert.equal(j.sms.reason, 'not_configured');
    assert.ok(get('orders/ord_ABCDEF123456').sellerApprovedAt, 'approval stamped');
    assert.equal(count('notifications'), 1, 'buyer got an in-app notification');
    const again = await (await call(env, { action: 'approve', orderId: 'ord_ABCDEF123456' }, 'tok_seller1')).json();
    assert.equal(again.alreadyApproved, true); assert.equal(count('notifications'), 1, 'no duplicate notification');
});

test('approve with a webhook SMS provider: exactly one SMS, to the customer\'s number, and never twice', async () => {
    const w = await world({ SMS_PROVIDER: 'webhook', SMS_WEBHOOK_URL: 'https://sms.example/send', SMS_WEBHOOK_TOKEN: 'k' });
    const sent = []; w.hooks.external = async (url, init) => { sent.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization }); return new Response('{}', { status: 200 }); };
    const j = await (await call(w.env, { action: 'approve', orderId: 'ord_ABCDEF123456' }, 'tok_seller1')).json();
    assert.equal(j.sms.sent, true);
    assert.equal(sent.length, 1); assert.equal(sent[0].body.to, '+201012345678'); assert.match(sent[0].body.message, /ABCDEF123456|#/); assert.equal(sent[0].auth, 'Bearer k');
    assert.ok(w.get('orders/ord_ABCDEF123456').approvalSmsAt);
    await call(w.env, { action: 'approve', orderId: 'ord_ABCDEF123456' }, 'tok_seller1');
    assert.equal(sent.length, 1, 'second approve must not text again');
});

test('a failing provider is reported, and the approval still stands', async () => {
    const w = await world({ SMS_PROVIDER: 'webhook', SMS_WEBHOOK_URL: 'https://sms.example/send' });
    w.hooks.external = async () => new Response('x', { status: 500 });
    const j = await (await call(w.env, { action: 'approve', orderId: 'ord_ABCDEF123456' }, 'tok_seller1')).json();
    assert.equal(j.sms.sent, false); assert.equal(j.sms.reason, 'provider_error');
    assert.ok(w.get('orders/ord_ABCDEF123456').sellerApprovedAt);
    assert.equal(w.get('orders/ord_ABCDEF123456').approvalSmsAt, undefined, 'not marked as sent');
});

test('approve refuses finished/cancelled orders; bad phone → bad_number', async () => {
    const w = await world();
    w.seed('orders/ord_DONE', { sellerId: 'seller1', buyerId: 'buyer1', status: 'completed', serviceTitle: 'x', price: 1 });
    assert.equal((await call(w.env, { action: 'approve', orderId: 'ord_DONE' }, 'tok_seller1')).status, 409);
    assert.deepEqual(await sendSms({ SMS_PROVIDER: 'webhook', SMS_WEBHOOK_URL: 'https://x' }, '123', 'hi'), { sent: false, reason: 'bad_number' });
});

// ── print/share sheet (browser module, run with a stub window) ──
function loadPrint() {
    const printed = [];
    const win = { AppState: { language: 'ar', currentUser: { uid: 'seller1' }, currentOrder: null }, formatCurrency: n => n + ' ج.م', getStatusText: s => 'S:' + s,
        addEventListener() {}, removeEventListener() {}, print() { printed.push(1); } };
    const layer = { id: 'printLayer', innerHTML: '', setAttribute() {} };
    const body = { appendChild() {}, classList: { add() {}, remove() {} } };
    const ctx = { window: win, AppState: win.AppState, document: { getElementById: () => layer, createElement: () => layer, body }, location: { origin: 'https://mall.example' },
        navigator: {}, setTimeout: (f) => f(), console };
    win.document = ctx.document; vm.createContext(ctx); vm.runInContext(rd('js/order-print.js'), ctx);
    return { OP: win.OrderPrint, layer, printed };
}
const ord = { id: 'ord_ABCDEF123456', buyerName: 'Sara', sellerName: 'Alice', serviceTitle: 'Mug', price: 90, shippingFee: 20, status: 'payment_held', listingType: 'product',
    shippingInfo: { fullName: 'Sara A', phone: '01012345678', address: 'Mansoura', notes: 'Call first' }, selectedFields: { a: { label: 'Color', value: 'Red' } } };

test('print sheet: full details, options, shipping + total; share text hides contact unless asked', () => {
    const { OP, layer, printed } = loadPrint();
    OP.printOrder(ord, true);
    assert.match(layer.innerHTML, /01012345678/); assert.match(layer.innerHTML, /Mansoura/); assert.match(layer.innerHTML, /Color: Red/); assert.match(layer.innerHTML, /110 ج\.م/);
    assert.equal(printed.length, 1);
    assert.ok(!/<[^>]+ style=/.test(layer.innerHTML), 'no inline styles (strict CSP)');
    assert.ok(!OP.shareText(ord, false).includes('01012345678'), 'share without contact must not leak the phone');
    assert.ok(OP.shareText(ord, true).includes('01012345678'));
    OP.printMany([ord, { ...ord, id: 'ord_ZZZ999999999' }], 'طلبات اليوم');
    assert.equal((layer.innerHTML.match(/class="op-order"/g) || []).length, 2, 'every order is in the report');
    assert.match(layer.innerHTML, /220 ج\.م/, 'report total = sum of price + shipping');
    printed.length = 0; OP.printMany([], 'x'); assert.equal(printed.length, 0, 'nothing to print → no dialog');
});

// ── screens & rules (source-level: need the live app/Firebase) ──
test('workspace: no service-delivery panel for physical products, approval gates shipping, print/share in header', () => {
    const s = rd('js/order-workspace.js');
    assert.ok(/\$\{isSeller && !_isPhysicalProduct\(order\) && \(order\.status === ORDER_STATUS\.PAYMENT_HELD/.test(s), 'delivery panel must be hidden for physical products');
    assert.ok(s.includes("!order.dropship && status !== 'delivered' && !_needsApproval(order)"), 'ship buttons wait for approval');
    assert.ok(/markProductShipped\(orderId, orderDataOverride\) \{\s*if \(_needsApproval/.test(s), 'ship action guarded too');
    assert.ok(s.includes("'/api/order-notify', 'approve'"), 'approve + accept both go through the server');
    assert.ok(s.includes('OrderPrint.printCurrent()') && s.includes('OrderPrint.shareCurrent()'));
    assert.ok(s.includes("prod ? (isAr ? 'تم تسليم المنتج'"), 'timeline wording for products');
});
test('store orders tab: today filter, print-all, per-order print/share', () => {
    const s = rd('js/stores.js');
    for (const k of ["today: isToday", 'StoresManager.printOrdersList()', 'StoresManager.printOne(', 'StoresManager.shareOne(', 'printMany(this._shownOrders']) assert.ok(s.includes(k), k);
});
test('firestore.rules: clients cannot forge the approval or the SMS marker', () => {
    const r = rd('firestore.rules');
    assert.ok(r.includes("get('sellerApprovedAt', null) == resource.data.get('sellerApprovedAt', null)"));
    assert.ok(r.includes("get('approvalSmsAt', null)    == resource.data.get('approvalSmsAt', null)"));
});
test('index.html loads the new files', () => {
    const h = rd('index.html');
    assert.ok(h.includes('css/bundle-late.css') && rd('css/bundle-late.css').includes('==== css/order-print.css ====') && h.includes('js/order-print.js'));
});

// ── «تم الشحن / تم التسليم» on DIRECT-sale product orders (root cause of the "تعذّر") ──
import { onRequest as disputes } from '../functions/api/disputes.js';
const ship = (env, orderId, token) => disputes({ env, request: new Request('https://mall.example/api/disputes', { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ action: 'markShipped', orderId, carrier: 'Bosta', trackingNumber: 'TRK12345' }) }) });
test('markShipped: a DIRECT-sale order in "accepted" can be shipped; an escrow order in "accepted" still cannot', async () => {
    const w = await installFake(async () => new Response('{}'));
    const base = { sellerId: 'seller1', buyerId: 'buyer1', listingType: 'product', serviceTitle: 'Mug', price: 90, shippingInfo: { phone: '01012345678' } };
    w.seed('orders/ord_DIRECT0001', { ...base, paymentMode: 'direct', status: 'accepted' });
    w.seed('orders/ord_ESCROW0001', { ...base, status: 'accepted' });
    w.seed('orders/ord_HELD00001', { ...base, paymentMode: 'direct', status: 'accepted', heldForDues: true });
    const r = await ship(w.env, 'ord_DIRECT0001', 'tok_seller1');
    assert.equal(r.status, 200); const o = w.get('orders/ord_DIRECT0001');
    assert.equal(o.shippingStatus, 'shipped'); assert.equal(o.trackingNumber, 'TRK12345');
    assert.equal((await ship(w.env, 'ord_ESCROW0001', 'tok_seller1')).status, 409);
    assert.equal((await ship(w.env, 'ord_HELD00001', 'tok_seller1')).status, 409, 'orders held for unpaid dues stay blocked');
    assert.equal((await ship(w.env, 'ord_DIRECT0001', 'tok_buyer1')).status, 403);
});
test('workspace: «تم التسليم» on a direct order goes through DuesClient.directStatus', () => {
    const s = rd('js/order-workspace.js');
    assert.ok(/paymentMode === 'direct'\) \{[\s\S]{0,500}DuesClient\.directStatus\(orderId, 'delivered'\)/.test(s));
});

test('store edits purge the server copy of the store page (storeId passed to _cacheBust)', () => {
    const s = rd('js/stores.js');
    assert.equal((s.match(/_cacheBust\(\{ storeId: st\.id \}\)/g) || []).length >= 3, true);
});
