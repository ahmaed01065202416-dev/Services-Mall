import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, normalizeMethods, commissionFor, limitFor, isBlocked, applyPayment, kindOf, isImageData, nextDirectStatus, DUES_DEFAULTS } from '../functions/_shared/dues.js';

test('defaults: limit 100, online payment hidden', () => {
    const c = normalizeConfig(null);
    assert.equal(c.LIMIT, 100); assert.equal(c.ONLINE_PAYMENT_VISIBLE, false); assert.equal(c.DUES_ENABLED, true);
});
test('config values are clamped', () => {
    const c = normalizeConfig({ LIMIT: -5, COMMISSION: { products: { mode: 'percent', value: 900 }, services: { mode: 'fixed', value: -3 } } });
    assert.equal(c.LIMIT, 1); assert.equal(c.COMMISSION.products.value, 100); assert.equal(c.COMMISSION.services.value, 0);
});
test('commission percent / fixed, never above order value', () => {
    const c = normalizeConfig({ COMMISSION: { products: { mode: 'percent', value: 10 }, services: { mode: 'fixed', value: 50 } } });
    assert.equal(commissionFor(c, 'products', 200), 20);
    assert.equal(commissionFor(c, 'services', 200), 50);
    assert.equal(commissionFor(c, 'services', 30), 30);
    assert.equal(commissionFor(c, 'products', -10), 0);
});
test('kind detection', () => {
    assert.equal(kindOf({ listingType: 'product' }), 'products');
    assert.equal(kindOf({ listingType: 'service' }), 'services');
    assert.equal(kindOf(null), 'services');
});
test('blocking at the limit and per-merchant override', () => {
    const c = normalizeConfig({ LIMIT: 100 });
    assert.equal(isBlocked(99.99, limitFor(c, null)), false);
    assert.equal(isBlocked(100, limitFor(c, null)), true);
    assert.equal(limitFor(c, { limitOverride: 250 }), 250);
    assert.equal(isBlocked(100, limitFor(c, { limitOverride: 250 })), false);
});
test('payment: zeroing and partial payments', () => {
    assert.deepEqual(applyPayment(120, 120, 100), { newOwed: 0, unblocked: true });
    assert.deepEqual(applyPayment(300, 100, 100), { newOwed: 200, unblocked: false });
    assert.deepEqual(applyPayment(50, 80, 100), { newOwed: 0, unblocked: true });
});
test('payment methods: only admin-enabled ones are enabled', () => {
    const m = normalizeMethods({ vodafone: { enabled: true, details: '010...' } });
    assert.equal(m.vodafone.enabled, true); assert.equal(m.fawry.enabled, false); assert.equal(m.bank.label, 'تحويل بنكي');
});
test('proof image validation', () => {
    assert.equal(isImageData('data:image/jpeg;base64,/9j/4AAQ'), true);
    assert.equal(isImageData('data:text/html;base64,AAAA'), false);
    assert.equal(isImageData('javascript:alert(1)'), false);
});

test('direct order status machine', () => {
    const o = (status, extra = {}) => ({ paymentMode: 'direct', sellerId: 'S', buyerId: 'B', status, ...extra });
    assert.equal(nextDirectStatus(o('accepted'), 'S', 'delivered'), 'delivered');
    assert.equal(nextDirectStatus(o('accepted'), 'B', 'delivered'), null);          // buyer cannot deliver
    assert.equal(nextDirectStatus(o('pending'), 'S', 'delivered'), null);           // must be accepted first
    assert.equal(nextDirectStatus(o('delivered'), 'B', 'completed'), 'completed');
    assert.equal(nextDirectStatus(o('delivered'), 'S', 'completed'), null);         // seller cannot self-complete
    assert.equal(nextDirectStatus(o('in_progress'), 'S', 'cancelled'), 'cancelled');
    assert.equal(nextDirectStatus(o('accepted'), 'B', 'cancelled'), 'cancelled');
    assert.equal(nextDirectStatus(o('in_progress'), 'B', 'cancelled'), null);       // buyer cannot cancel mid-work
    assert.equal(nextDirectStatus(o('delivered'), 'S', 'cancelled'), null);
    assert.equal(nextDirectStatus(o('accepted', { heldForDues: true }), 'S', 'delivered'), null);
    assert.equal(nextDirectStatus({ ...o('accepted'), paymentMode: 'escrow' }, 'S', 'delivered'), null);
});
