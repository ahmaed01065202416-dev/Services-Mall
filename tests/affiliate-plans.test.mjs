import test from 'node:test';
import assert from 'node:assert/strict';
import { planGrant, freeClaimWait, accessStatus } from '../functions/_shared/affiliate.js';

const DAY = 86400000, NOW = Date.UTC(2026, 10, 30);
test('weekly plan with a click quota', () => {
    const g = planGrant(null, { days: 7, clicks: 100 }, NOW);
    assert.equal(g.subscriptionUntil.getTime(), NOW + 7 * DAY); assert.equal(g.clicksLimited, true); assert.equal(g.clicksLeft, 100);
});
test('unlimited plan has no click limit', () => {
    const g = planGrant({ clicksLimited: true, clicksLeft: 5 }, { days: 30, clicks: 0 }, NOW);
    assert.equal(g.clicksLimited, false); assert.equal(g.clicksLeft, 0);
});
test('renewing while active keeps unused clicks and extends the period', () => {
    const acct = { subscriptionUntil: new Date(NOW + 3 * DAY), clicksLimited: true, clicksLeft: 40 };
    const g = planGrant(acct, { days: 30, clicks: 100 }, NOW);
    assert.equal(g.subscriptionUntil.getTime(), NOW + 33 * DAY); assert.equal(g.clicksLeft, 140);
});
test('renewing after expiry does not carry old clicks', () => {
    const acct = { subscriptionUntil: new Date(NOW - DAY), clicksLimited: true, clicksLeft: 40 };
    assert.equal(planGrant(acct, { days: 7, clicks: 50 }, NOW).clicksLeft, 50);
});
test('free plan: one claim per period', () => {
    assert.equal(freeClaimWait(null, { days: 7 }, NOW), 0);
    assert.ok(freeClaimWait({ lastFreeAt: new Date(NOW - 2 * DAY) }, { days: 7 }, NOW) > 0);
    assert.equal(freeClaimWait({ lastFreeAt: new Date(NOW - 8 * DAY) }, { days: 7 }, NOW), 0);
});
test('access is refused when the click quota is used up (only when subscriptions are required)', () => {
    const cfg = { AFF_ENABLED: true, AFF_SUB_ENABLED: true, AFF_SUB_REQUIRED: true, AFF_DEBT_LIMIT: 0 };
    const acct = { subscriptionUntil: new Date(Date.now() + DAY), clicksLimited: true, clicksLeft: 0 };
    const r = accessStatus(cfg, acct);
    assert.equal(r.ok, false); assert.equal(r.reason, 'clicks');
    assert.equal(accessStatus(cfg, { ...acct, clicksLeft: 3 }).ok, true);
    assert.equal(accessStatus({ ...cfg, AFF_SUB_REQUIRED: false }, acct).ok, true);
});

test('AFF_CLICKS_ENFORCED stops a marketer with 0 clicks even when the subscription is optional (default stays off)', async () => {
  const { normalizeAff } = await import('../functions/_shared/affiliate.js');
  const acct = { subscriptionUntil: new Date(Date.now() + DAY), clicksLimited: true, clicksLeft: 0 };
  const base = { AFF_ENABLED: true, AFF_SUB_ENABLED: true, AFF_SUB_REQUIRED: false, AFF_DEBT_LIMIT: 0 };
  assert.equal(accessStatus(base, acct).ok, true);                                              // default behaviour unchanged
  const r = accessStatus({ ...base, AFF_CLICKS_ENFORCED: true }, acct);
  assert.equal(r.ok, false); assert.equal(r.reason, 'clicks');
  assert.equal(accessStatus({ ...base, AFF_CLICKS_ENFORCED: true }, { ...acct, clicksLeft: 3 }).ok, true);
  assert.equal(accessStatus({ ...base, AFF_SUB_ENABLED: false, AFF_CLICKS_ENFORCED: true }, acct).ok, true);   // no plans ⇒ no click limit
  assert.equal(normalizeAff({}).AFF_CLICKS_ENFORCED, false);
});
