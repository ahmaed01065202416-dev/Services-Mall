// Regression (batch 1): empty-avatar crash, refresh on #workspace-<id>, chat ghost messages, ship-before-deliver, push default-on.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const rd = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// 1) constants.js: an empty avatar <span> has firstChild === null → must not throw (was: "Cannot read properties of null (reading 'nodeValue')")
{
  const src = rd('js/constants.js');
  assert.ok(!/!av\.firstChild\.nodeValue\.trim\(\)/.test(src), 'unguarded firstChild.nodeValue is back');
  const m = src.match(/else if \(av && (\(!av\.firstChild[^\n]*?\))\) av\.textContent/);
  assert.ok(m, 'guarded condition not found');
  const cond = new Function('av', 'return !!(av && ' + m[1] + ')');
  assert.equal(cond({ firstChild: null }), true, 'empty avatar → fill with the letter, no throw');
  assert.equal(cond({ firstChild: { nodeValue: '  ' } }), true);
  assert.equal(cond({ firstChild: { nodeValue: 'م' } }), false);
}

// 2) a69fd080.js handleHash: refresh on #workspace-<id> waits for the PROFILE (not only Firebase) and opens the SAME order
{
  const src = rd('js/p/a69fd080.js');
  const a = src.indexOf('function handleHash()'), b = src.indexOf("window.addEventListener('popstate', handleHash);");
  assert.ok(a > 0 && b > a);
  const fn = src.slice(a, b);
  const run = ({ hash, fbUser }) => {
    const calls = [], opened = [];
    const win = { location: { hash }, safeId: (s) => s, auth: { currentUser: fbUser ? { uid: 'u1' } : null } };
    let ready; win._authReadyPromise = new Promise(r => { ready = r; });
    const ctx = { window: win, document: { getElementById: () => null }, AppState: { currentUser: null }, navigateTo: (p) => calls.push(p),
      openWorkspace: (id) => opened.push(id), showLoading() {}, hideLoading() {}, setTimeout, Date, Promise, console };
    vm.createContext(ctx); vm.runInContext(fn + '\nthis.handleHash = handleHash;', ctx); ctx.handleHash();
    return { calls, opened, ctx, ready };
  };
  const t = run({ hash: '#workspace-ord_123', fbUser: true });
  t.ready(); await sleep(150);
  assert.deepEqual(t.calls, [], 'must NOT go home while the profile is still loading');
  assert.deepEqual(t.opened, []);
  t.ctx.AppState.currentUser = { uid: 'u1' }; await sleep(150);
  assert.deepEqual(t.opened, ['ord_123'], 'must reopen the same order');
  assert.deepEqual(t.calls, [], 'never visited home');
  const t2 = run({ hash: '#workspace-ord_9', fbUser: false }); t2.ready(); await sleep(120);
  assert.deepEqual(t2.calls, ['home'], 'genuinely signed out → home');
}

// 3) order-workspace.js: chat + shipping guards (source-level: these functions need the live Firebase SDK)
{
  const s = rd('js/order-workspace.js');
  assert.ok(s.includes("ref.on('child_removed', onRemoved"), 'rolled-back message must be removed from the screen');
  assert.ok(/_linkChatParticipant\(_currentOrderId, order, AppState\.currentUser\.uid\)[\s\S]{0,400}await push\(\)/.test(s), 'chat slot must be linked before the push');
  assert.ok(s.includes('input.value = text'), 'text must be restored when sending fails');
  assert.ok(s.includes('_notifyOtherSide('), 'other side gets an in-app notification');
  assert.ok(/needsShip[\s\S]{0,700}markProductShipped\(orderId, orderDataOverride\)/.test(s), 'delivering an unshipped product must ask for tracking first');
}

// 4) push.js: default ON, but an explicit opt-out is respected
{
  const s = rd('js/push.js');
  assert.ok(s.includes('autoEnableOnFirstTap();'));
  assert.ok(s.includes("localStorage.setItem('pushOff', '1')") && s.includes("localStorage.removeItem('pushOff')"));
}

// 5) every changed asset carries a content stamp (scripts/stamp-assets.mjs) so browsers/SW can't serve the old files
{
  const h = rd('index.html');
  for (const f of ['js/constants.js', 'js/order-workspace.js', 'js/push.js', '/js/p/a69fd080.js']) assert.ok(new RegExp(f.replace(/[.]/g, '\\.') + '\\?v=[0-9a-f]{8}').test(h), f + ' has no content stamp');
  assert.ok(/mall-local-[0-9a-f]{8}/.test(rd('sw.js')), 'sw.js cache name is not content-derived');
}
console.log('stability-half1: ok');
