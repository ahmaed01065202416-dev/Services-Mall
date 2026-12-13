// Public error messages never leak infrastructure details; deliberate (Arabic) business errors pass through.
import test from 'node:test';
import assert from 'node:assert/strict';
import { safeError } from '../functions/_shared/errors.js';

test('infrastructure errors become the generic fallback', () => {
    for (const m of ['Firestore GET users/abc: permission denied', 'Google auth failed: {"error":1}', 'RTDB GET chats/x failed: 500',
        'Payment gateway is not configured (FAWATERAK_API_KEY missing)', 'Server not configured: FIREBASE_SERVICE_ACCOUNT env var is missing',
        'fetch failed', 'Cannot read properties of undefined (reading \'x\')']) {
        assert.equal(safeError(new Error(m), 'Internal error'), 'Internal error', m);
    }
});
test('deliberate business errors pass through unchanged', () => {
    assert.equal(safeError(new Error('الخدمة دي مش متاحة حالياً')), 'الخدمة دي مش متاحة حالياً');
});
test('empty / non-error values use the fallback', () => {
    assert.equal(safeError(null, 'x'), 'x');
    assert.equal(safeError({}, 'y'), 'y');
});
