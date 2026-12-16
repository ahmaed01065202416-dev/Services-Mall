// Reviews are publicly readable: a reviewer's e-mail address must never be stored or shown as his name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const rd = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const src = rd('js/constants.js');
const fn = src.slice(src.indexOf('window.publicPersonName = function'), src.indexOf('window.encName = function'));
const ctx = { window: {} };
vm.runInNewContext(fn, ctx);
const pub = ctx.window.publicPersonName;

test('publicPersonName never exposes an e-mail address', () => {
    assert.equal(pub('Ahmed Ali'), 'Ahmed Ali');
    assert.equal(pub('ahmed.ali@gmail.com'), 'ah***');
    assert.equal(pub(''), 'مشتري');
    assert.equal(pub(null), 'مشتري');
    assert.ok(!pub('x@y.com').includes('@'));
});

test('review writers use it instead of falling back to the e-mail', () => {
    assert.ok(!/reviewerName:[^\n]*\.email/.test(rd('js/reviews.js')));
    assert.ok(!/reviewerName:[^\n]*\.email/.test(rd('js/order-workspace.js')));
    assert.ok(rd('js/reviews.js').includes('publicPersonName(user.displayName)'));
});
