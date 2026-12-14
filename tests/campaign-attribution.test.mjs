// Run: node --test tests/campaign-attribution.test.mjs
// First-touch campaign attribution in /api/analytics (visitors + accounts per utm_campaign) and the signed "stats" event of /api/agency-hook.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { installFake } from './_fake-env.mjs';
import { cleanSrc, dayKey } from '../functions/_shared/analytics.js';

const F = await installFake(() => new Response('{}'));
const env = { ...F.env, NASHIR_WEBHOOK_SECRET: 'whsec' };
const { onRequest: analytics } = await import('../functions/api/analytics.js');
const { onRequest: hook } = await import('../functions/api/agency-hook.js');
const today = dayKey(), VID = (n) => `visitor-${String(n).padStart(10, '0')}-abcdef`;
const track = async (vid, src, uid) => {
  const r = await analytics({ env, request: new Request('https://m.example/api/analytics', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '1.1.1.' + vid.length + Math.random(), ...(uid ? { authorization: 'Bearer tok_' + uid } : {}) }, body: JSON.stringify({ action: 'track', vid, kind: 'visit', ...(src ? { src } : {}) }) }) });
  assert.equal(r.status, 200); return r.json();
};

test('cleanSrc keeps only safe campaign names', () => {
  assert.deepEqual(cleanSrc({ c: 'Sellers', s: 'social', m: 'organic' }), { c: 'sellers', s: 'social', m: 'organic' });
  assert.deepEqual(cleanSrc({ c: 'a_b-1', s: '<script>', m: 'x'.repeat(50) }), { c: 'a_b-1', s: '', m: '' });
  assert.equal(cleanSrc({ c: 'has space' }), null); assert.equal(cleanSrc({ c: '' }), null); assert.equal(cleanSrc(null), null); assert.equal(cleanSrc('x'), null);
});

test('first touch: campaign stored once on the visitor and counted once per day', async () => {
  await track(VID(1), { c: 'sellers', s: 'social', m: 'organic' });
  assert.equal(F.get(`visitors/${VID(1)}`).campaign, 'sellers');
  assert.equal(F.get(`campaign_daily/${today}_sellers`).visitors, 1);
  await track(VID(1), { c: 'buyers', s: 'social', m: 'paid' });                 // a later campaign never overwrites the first touch
  assert.equal(F.get(`visitors/${VID(1)}`).campaign, 'sellers'); assert.equal(F.get(`campaign_daily/${today}_buyers`), null);
  assert.equal(F.get(`campaign_daily/${today}_sellers`).visitors, 1);
  await track(VID(2), { c: 'sellers' }); assert.equal(F.get(`campaign_daily/${today}_sellers`).visitors, 2);
  await track(VID(3), null); assert.equal(F.get(`visitors/${VID(3)}`).campaign, undefined, 'visit without a campaign stays unattributed');
});

test('account linked later counts once for the campaign; a visitor without campaign counts for none', async () => {
  await track(VID(1), null, 'u1');                                               // VID(1) came from "sellers", now logs in
  assert.equal(F.get(`campaign_daily/${today}_sellers`).accounts, 1);
  await track(VID(1), null, 'u1'); await track(VID(1), null, 'u1');
  assert.equal(F.get(`campaign_daily/${today}_sellers`).accounts, 1, 'no double counting');
  await track(VID(3), null, 'u3');
  assert.equal(F.count('campaign_daily'), 1, 'no campaign doc for unattributed visitors');
  await track(VID(4), { c: 'buyers' }, 'u4');                                    // lands from a campaign already logged in
  assert.deepEqual([F.get(`campaign_daily/${today}_buyers`).visitors, F.get(`campaign_daily/${today}_buyers`).accounts], [1, 1]);
});

const call = async (msg, secret = 'whsec') => { const raw = JSON.stringify({ ts: Date.now(), ...msg }); const r = await hook({ env, request: new Request('https://m.example/api/agency-hook', { method: 'POST', headers: { 'x-signature': createHmac('sha256', secret).update(raw).digest('hex') }, body: raw }) }); return { status: r.status, body: await r.json() }; };

test('agency-hook "stats": per-campaign totals for the period, signed requests only', async () => {
  F.seed('campaign_daily/20200101_sellers', { day: '20200101', campaign: 'sellers', visitors: 99, accounts: 99 });   // old: outside the window
  const r = await call({ event: 'stats', payload: { days: 14 } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.campaigns.find((c) => c.campaign === 'sellers'), { campaign: 'sellers', visitors: 2, accounts: 1 });
  assert.deepEqual(r.body.campaigns.find((c) => c.campaign === 'buyers'), { campaign: 'buyers', visitors: 1, accounts: 1 });
  assert.equal(r.body.days, 14);
  assert.equal((await call({ event: 'stats' }, 'wrong')).status, 401);
});
