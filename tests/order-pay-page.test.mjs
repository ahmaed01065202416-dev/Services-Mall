import test from 'node:test';
import assert from 'node:assert/strict';
import { payTimingOf, depositPercentOf, hasElectronicPay, orderPayAmounts, isProofImage, PROOF_MAX_CHARS } from '../functions/_shared/dues.js';

test('payTiming: explicit value wins, old owners keep their old meaning', () => {
    assert.equal(payTimingOf({ payTiming: 'deposit', cashDelivery: true }), 'deposit');
    assert.equal(payTimingOf({ cashDelivery: true }), 'cod');
    assert.equal(payTimingOf({ cashInPerson: true }), 'cod');
    assert.equal(payTimingOf({ vodafone: '010' }), 'advance');
    assert.equal(payTimingOf(null), 'advance');
    assert.equal(payTimingOf({ payTiming: 'weird' }), 'advance');
});
test('deposit percent is clamped to 1..99 (default 30)', () => {
    assert.equal(depositPercentOf({ depositPercent: 25 }), 25);
    assert.equal(depositPercentOf({ depositPercent: 0 }), 30);
    assert.equal(depositPercentOf({ depositPercent: 150 }), 30);
    assert.equal(depositPercentOf({}), 30);
});
test('electronic numbers are detected', () => {
    assert.equal(hasElectronicPay({ vodafone: '010' }), true);
    assert.equal(hasElectronicPay({ bank: 'CIB 123' }), true);
    assert.equal(hasElectronicPay({ note: 'x', cashText: 'y' }), false);
    assert.equal(hasElectronicPay(null), false);
});
test('amounts: advance = everything now, deposit = a percentage now, cod = nothing now', () => {
    assert.deepEqual(orderPayAmounts({ price: 200, shipOnline: 30, timing: 'advance' }), { total: 230, payNow: 230, remaining: 0, timing: 'advance', depositPercent: 0 });
    assert.deepEqual(orderPayAmounts({ price: 200, shipOnline: 30, timing: 'deposit', depositPercent: 25 }), { total: 230, payNow: 57.5, remaining: 172.5, timing: 'deposit', depositPercent: 25 });
    assert.deepEqual(orderPayAmounts({ price: 200, shipOnline: 0, timing: 'cod' }), { total: 200, payNow: 0, remaining: 200, timing: 'cod', depositPercent: 0 });
});
test('amounts: bad input never produces a negative or NaN amount', () => {
    const a = orderPayAmounts({ price: -5, shipOnline: 'x', timing: 'deposit', depositPercent: 'abc' });
    assert.equal(a.total, 0); assert.equal(a.payNow, 0); assert.equal(a.remaining, 0);
    const b = orderPayAmounts({ price: 100, shipOnline: 0, timing: 'deposit', depositPercent: 500 });
    assert.equal(b.depositPercent, 99); assert.equal(b.payNow, 99);
});
test('proof image: small data-URL images only', () => {
    assert.equal(isProofImage('data:image/jpeg;base64,/9j/4AAQ'), true);
    assert.equal(isProofImage('data:image/webp;base64,UklGR'), true);
    assert.equal(isProofImage('data:image/svg+xml;base64,PHN2Zz4='), false);
    assert.equal(isProofImage('https://x.test/a.jpg'), false);
    assert.equal(isProofImage('data:image/jpeg;base64,' + 'A'.repeat(PROOF_MAX_CHARS)), false);   // over the cap
    assert.equal(isProofImage('data:image/jpeg;base64,' + 'A'.repeat(PROOF_MAX_CHARS - 30)), true);
    assert.equal(isProofImage(null), false);
});
