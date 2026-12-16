// Store kinds (products / services / affiliate) must stay in sync across the client, the rules and the API.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('firestore.rules: storeType is allowed on create/update, validated and locked once set', () => {
    const r = read('firestore.rules');
    assert.ok(/'categories','storeType','status','createdAt','updatedAt'/.test(r), 'create allow-list');
    assert.ok(/'categories','storeType','status','updatedAt','productAnim','customTheme','sortMode'/.test(r), 'update allow-list');
    assert.equal((r.match(/get\('storeType', 'products'\) in \['products','services','affiliate','digital'\]/g) || []).length, 2);
    assert.ok(/request\.resource\.data\.storeType == resource\.data\.storeType/.test(r), 'type is locked once set');
});

test('client: the same three kinds everywhere, tabs follow the kind, forms are locked to it', () => {
    const s = read('js/stores.js');
    assert.ok(/\['products', .*\['services', .*\['digital', .*\['affiliate', /s.test(s.split('const isType')[0]));
    assert.ok(/if \(ty !== 'affiliate'\) tabs\.push\(\['products'/.test(s) && /if \(ty === '' \|\| ty === 'affiliate'\) tabs\.push\(\['affiliate'/.test(s));
    assert.ok(/storeType\b/.test(s) && /renderMarketerTab\(body, this\._D\.cur\)/.test(s));
    const v = read('js/services.js');
    assert.ok(/_applyStoreType\(\)/.test(v) && /x\.storeType !== 'affiliate'/.test(v));
});

test('API: link import is marketer-only, https-only, and affiliate products are rejected for non-affiliate stores', () => {
    const a = read('functions/api/affiliate.js');
    assert.ok(/handlers = \{ saveProduct, fetchLink,/.test(a));
    assert.ok(/async function fetchLink\(body, env, auth\) \{\s*await requireMarketer/.test(a));
    assert.ok(/redirect: 'manual'/.test(a) && /hostOk\(u\.hostname\)/.test(a));
    assert.ok(/store\.storeType !== 'affiliate'/.test(a));
    assert.ok(/'storeType'/.test(read('functions/api/home-feed.js')));
});
