// node tests/launch-offer.test.mjs — launch offer: no commission until a day chosen by the admin
import { normalizeConfig, commissionFor, launchOfferActive, normDate, DUES_DEFAULTS } from '../functions/_shared/dues.js';
import { publicOffer } from '../functions/api/launch-offer.js';
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log('FAIL', m); } else console.log('ok  ', m); };

ok(DUES_DEFAULTS.LAUNCH_FREE_UNTIL === '' && normalizeConfig(null).LAUNCH_FREE_UNTIL === '', 'off by default');
ok(normDate('2027-02-30') === '' && normDate('2027-2-3') === '' && normDate('hello') === '' && normDate(null) === '', 'bad dates are rejected');
ok(normDate('2027-02-28') === '2027-02-28', 'a real date is kept');

const on = normalizeConfig({ LAUNCH_FREE_UNTIL: '2027-01-31', COMMISSION: { products: { mode: 'percent', value: 10 }, services: { mode: 'fixed', value: 50 } } });
const d = (s) => new Date(s);
ok(commissionFor(on, 'products', 200, null, d('2027-01-15T10:00:00Z')) === 0, 'no commission during the offer (products)');
ok(commissionFor(on, 'services', 200, null, d('2027-01-15T10:00:00Z')) === 0, 'no commission during the offer (services)');
ok(commissionFor(on, 'products', 200, null, d('2027-01-31T21:00:00Z')) === 0, 'the last day counts until 23:59 Egypt time');
ok(commissionFor(on, 'products', 200, null, d('2027-01-31T22:30:00Z')) === 20, 'the day after: normal commission again');
ok(commissionFor(on, 'services', 30, null, d('2027-03-01T00:00:00Z')) === 30, 'normal rules (fixed, capped at the order value) after the offer');
ok(!launchOfferActive(normalizeConfig({}), d('2027-01-01T00:00:00Z')), 'no date → never active');
ok(commissionFor(normalizeConfig({}), 'products', 200) === 10, 'default config still charges 5%');
const ov = { mode: 'fixed', value: 7 };
ok(commissionFor(on, 'products', 200, ov, d('2027-01-15T10:00:00Z')) === 0, 'the launch offer also beats a per-merchant rate');
ok(commissionFor(on, 'products', 200, ov, d('2027-02-15T10:00:00Z')) === 7, 'after the offer the per-merchant rate applies again');

const pub = publicOffer(on, d('2027-01-10T00:00:00Z'));
ok(pub.active && pub.until === '2027-01-31', 'public payload while active');
const after = publicOffer(on, d('2027-02-10T00:00:00Z'));
ok(!after.active && after.until === '', 'public payload hides an expired offer');
process.exit(bad ? 1 : 0);
