// node tests/moderation.test.mjs — removing a listing WITH reasons the merchant is told
import test from 'node:test';
import assert from 'node:assert/strict';
import { installFake } from './_fake-env.mjs';
import { onRequest as modApi } from '../functions/api/moderation.js';
import { REASONS, CODES, validateRemoval, severityOf, buildNotice, newActionId, refOf, NOTE_MAX } from '../functions/_shared/moderation.js';

const fx = await installFake(async () => new Response('{}'));
fx.env.ADMIN_UIDS = 'admin1';
const call = (uid, body) => modApi({ request: new Request('http://x/api/moderation', { method: 'POST', headers: { Authorization: 'Bearer tok_' + uid, 'content-type': 'application/json' }, body: JSON.stringify(body) }), env: fx.env }).then(async r => ({ status: r.status, body: await r.json() }));
const seedSvc = (id, extra = {}) => fx.seed(`services/${id}`, { title: 'حذاء رياضي', description: 'وصف', price: 279, category: 'clothing', sellerId: 'seller1', sellerName: 'أحمد', active: true, status: 'active', image: 'data:image/jpeg;base64,AAAA', ...extra });
const notes = uid => [...fx.docs.keys()].filter(k => k.startsWith('notifications/')).map(k => fx.get(k)).filter(n => n.userId === uid);
const actions = () => [...fx.docs.keys()].filter(k => k.startsWith('moderation_actions/')).map(k => ({ id: k.split('/')[1], ...fx.get(k) }));

test('catalog: every reason is complete and has what the policy page needs', () => {
    assert.ok(CODES.length >= 15);
    for (const c of CODES) {
        const r = REASONS[c];
        assert.ok(['severe', 'major', 'minor'].includes(r.severity), c + ' severity');
        assert.ok(['prohibited', 'quality'].includes(r.group), c + ' group');
        for (const k of ['ar', 'en', 'what', 'fix']) assert.ok(typeof r[k] === 'string' && r[k].length > 5, `${c}.${k}`);
        assert.ok(Array.isArray(r.examples) && r.examples.length >= 1, c + ' examples');
        assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(JSON.stringify(r)), c + ' no emoji');
    }
    assert.equal(severityOf(['images_quality', 'hate']), 'severe');
    assert.equal(severityOf([]), '');
});

test('validateRemoval: reasons, note and permanent-delete rules', () => {
    assert.equal(validateRemoval({ reasons: [], action: 'remove' }).ok, false);
    assert.equal(validateRemoval({ reasons: ['nope'], action: 'remove' }).ok, false);
    assert.equal(validateRemoval({ reasons: ['sexual'], action: 'burn' }).ok, false);
    assert.equal(validateRemoval({ reasons: ['other'], action: 'remove', note: '' }).ok, false);
    assert.equal(validateRemoval({ reasons: ['other'], action: 'remove', note: 'سبب واضح' }).ok, true);
    assert.equal(validateRemoval({ reasons: ['images_mismatch'], action: 'delete' }).ok, false, 'minor reason cannot delete permanently');
    assert.equal(validateRemoval({ reasons: ['images_mismatch', 'illegal'], action: 'delete' }).ok, true, 'a severe reason can');
    assert.equal(validateRemoval({ reasons: ['images_mismatch'], action: 'hide', note: 'x'.repeat(2000) }).note.length, NOTE_MAX);
    assert.equal(validateRemoval({ reasons: CODES.slice(0, 7), action: 'remove' }).ok, false, 'max 6 reasons');
});

test('notice: tells the merchant the reason, what to fix, the reference and the policy anchor', () => {
    const id = newActionId(1_800_000_000_000, () => 0.5);
    const n = buildNotice({ action: 'hide', reasons: ['images_mismatch', 'off_platform'], note: 'الصورة الثالثة', title: 'حذاء رياضي', ref: id });
    assert.match(n.message, /الصور غير مطابقة للمنتج/);
    assert.match(n.message, /بيانات تواصل أو دفع خارج المنصة/);
    assert.match(n.message, /الصورة الثالثة/);
    assert.ok(n.message.includes(refOf(id)) && n.message.includes('/content-policy/#r-images_mismatch'));
    assert.match(n.message, /ارفع صورًا حقيقية/, 'fix instructions for a hide');
    assert.match(n.messageEn, /Reference: MOD-/);
    assert.ok(n.message.length < 900, 'readable length');
    const d = buildNotice({ action: 'delete', reasons: ['illegal'], note: '', title: 'x', ref: id });
    assert.ok(!/ارفع|عدّل/.test(d.message), 'a permanent delete does not promise a fix');
});

test('API: only an admin can remove', async () => {
    seedSvc('s1');
    const r = await call('seller1', { action: 'remove', serviceId: 's1', reasons: ['sexual'], mode: 'remove' });
    assert.equal(r.status, 403);
    assert.equal(fx.get('services/s1').active, true, 'nothing changed');
    assert.equal((await call('nobody', { action: 'remove', serviceId: 's1', reasons: ['sexual'], mode: 'remove' })).status, 403);
});

test('API: hide → listing off, record written, merchant notified with the reasons', async () => {
    seedSvc('s2');
    const r = await call('admin1', { action: 'remove', serviceId: 's2', reasons: ['images_mismatch'], note: 'الصور ليست للمنتج', mode: 'hide' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const svc = fx.get('services/s2');
    assert.equal(svc.active, false); assert.equal(svc.status, 'hidden');
    const rec = fx.get(`moderation_actions/${r.body.actionId}`);
    assert.equal(rec.sellerId, 'seller1'); assert.equal(rec.adminId, 'admin1'); assert.equal(rec.applied, true);
    assert.equal(rec.state, 'hidden'); assert.equal(rec.severity, 'minor');
    const n = notes('seller1').find(x => x.actionId === r.body.actionId);
    assert.ok(n && n.type === 'moderation' && n.read === false);
    assert.match(n.message, /الصور غير مطابقة/); assert.ok(n.message.includes(r.body.ref));
});

test('API: remove keeps the listing document as evidence', async () => {
    seedSvc('s3');
    const r = await call('admin1', { action: 'remove', serviceId: 's3', reasons: ['ip'], mode: 'remove' });
    assert.equal(r.status, 200);
    assert.ok(fx.get('services/s3'), 'still there');
    assert.equal(fx.get('services/s3').active, false); assert.equal(fx.get('services/s3').status, 'removed');
});

test('API: permanent delete needs a severe reason, saves a snapshot, then deletes', async () => {
    seedSvc('s4');
    const bad = await call('admin1', { action: 'remove', serviceId: 's4', reasons: ['duplicate_spam'], mode: 'delete' });
    assert.equal(bad.status, 400); assert.ok(fx.get('services/s4'), 'not deleted');
    const r = await call('admin1', { action: 'remove', serviceId: 's4', reasons: ['illegal'], mode: 'delete' });
    assert.equal(r.status, 200);
    assert.equal(fx.get('services/s4'), null, 'deleted');
    const rec = actions().find(a => a.id === r.body.actionId);
    assert.equal(rec.state, 'deleted');
    const snap = fx.docs.get(`moderation_actions/${r.body.actionId}`).fields.snapshot.mapValue.fields;
    assert.equal(snap.title.stringValue, 'حذاء رياضي', 'snapshot keeps the title');
    assert.equal(snap.sellerId.stringValue, 'seller1', 'and the owner');
});

test('API: bad input is rejected before anything changes', async () => {
    seedSvc('s5');
    const before = actions().length;
    for (const body of [
        { action: 'remove', serviceId: 's5', reasons: [], mode: 'remove' },
        { action: 'remove', serviceId: 's5', reasons: ['zzz'], mode: 'remove' },
        { action: 'remove', serviceId: '../x', reasons: ['sexual'], mode: 'remove' },
        { action: 'remove', serviceId: 'missing', reasons: ['sexual'], mode: 'remove' },
        { action: 'remove', serviceId: 's5', reasons: ['other'], mode: 'remove', note: '' },
        { action: 'wat' },
    ]) { const r = await call('admin1', body); assert.ok(r.status >= 400, JSON.stringify(body)); }
    assert.equal(actions().length, before); assert.equal(fx.get('services/s5').active, true);
});

test('API: restore re-publishes a hidden listing once, and tells the merchant', async () => {
    seedSvc('s6');
    const r = await call('admin1', { action: 'remove', serviceId: 's6', reasons: ['wrong_category'], mode: 'hide' });
    assert.equal((await call('seller1', { action: 'restore', actionId: r.body.actionId })).status, 403);
    const ok = await call('admin1', { action: 'restore', actionId: r.body.actionId });
    assert.equal(ok.status, 200);
    assert.equal(fx.get('services/s6').active, true); assert.equal(fx.get(`moderation_actions/${r.body.actionId}`).state, 'restored');
    assert.ok(notes('seller1').some(n => /إعادة نشر/.test(n.title)));
    assert.equal((await call('admin1', { action: 'restore', actionId: r.body.actionId })).status, 409, 'second restore refused');
});

test('rules: moderated listings cannot be re-enabled or deleted by the owner; records are server-written', async () => {
    const fs = await import('node:fs');
    const rules = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
    assert.match(rules, /match \/moderation_actions\/\{actionId\}[\s\S]*?allow write: if false/);
    assert.match(rules, /get\('state', ''\) in \['hidden', 'removed'\][\s\S]{0,200}hasAny\(\['active', 'status'\]\)/);
    const del = rules.match(/allow delete: if \(isSellerOwner\(resource\.data\.sellerId\)[\s\S]*?isAdmin\(\);/)[0];
    assert.match(del, /moderation/);
    for (const [o, c] of [['(', ')'], ['[', ']'], ['{', '}']]) assert.equal(rules.split(o).length, rules.split(c).length, 'balanced ' + o);
});

// ───────────────── phase 3: appeals, decisions, strikes ─────────────────
import { strikePoints, suggestAction, canAppeal, validateAppeal, APPEAL_DAYS } from '../functions/_shared/moderation.js';
const DAY = 86400000;

test('strikes: only active actions inside the window count; suggestion climbs with points', () => {
    const now = Date.now(), at = (d) => new Date(now - d * DAY).toISOString();
    const h = [{ state: 'removed', severity: 'minor', createdAt: at(5) }, { state: 'hidden', severity: 'major', createdAt: at(30) }, { state: 'restored', severity: 'severe', createdAt: at(2) }, { state: 'removed', severity: 'severe', createdAt: at(400) }];
    assert.equal(strikePoints(h, now), 3, 'minor 1 + major 2; restored and >180-day ones ignored');
    assert.equal(suggestAction([], 'minor', now).code, 'warn');
    assert.equal(suggestAction(h, 'minor', now).code, 'remove', '3+1 = 4 points → remove + written warning');
    assert.equal(suggestAction(h, 'major', now).code, 'suspend_store', '3+2 = 5 points');
    assert.equal(suggestAction([], 'severe', now).code, 'suspend_account', 'a severe violation always escalates');
});

test('canAppeal / validateAppeal', () => {
    const now = Date.now();
    assert.equal(canAppeal({ state: 'removed', createdAt: new Date(now - 3 * DAY).toISOString() }, now).ok, true);
    assert.equal(canAppeal({ state: 'removed', createdAt: new Date(now - (APPEAL_DAYS + 1) * DAY).toISOString() }, now).ok, false, 'window over');
    assert.equal(canAppeal({ state: 'deleted', createdAt: new Date(now).toISOString() }, now).ok, false, 'permanent deletes are not appealed here');
    assert.equal(canAppeal({ state: 'removed', createdAt: new Date(now).toISOString(), appeal: { state: 'pending' } }, now).ok, false, 'one appeal only');
    assert.equal(validateAppeal('قصير').ok, false);
    assert.equal(validateAppeal('غيّرت الصور لصور حقيقية للمنتج').ok, true);
});

test('API: appeal → admins notified → accept restores the listing and tells the merchant', async () => {
    seedSvc('a1');
    const rm = await call('admin1', { action: 'remove', serviceId: 'a1', reasons: ['images_mismatch'], mode: 'hide' });
    const id = rm.body.actionId;
    assert.equal((await call('seller2', { action: 'appeal', actionId: id, message: 'اعتراض من تاجر آخر لا يملك الإعلان' })).status, 404, "another merchant cannot touch it (and learns nothing)");
    assert.equal((await call('seller1', { action: 'appeal', actionId: id, message: 'قصير' })).status, 400);
    const ap = await call('seller1', { action: 'appeal', actionId: id, message: 'استبدلت الصور بصور حقيقية للمنتج' });
    assert.equal(ap.status, 200, JSON.stringify(ap.body));
    assert.equal((await call('seller1', { action: 'appeal', actionId: id, message: 'اعتراض ثانٍ على نفس الإجراء' })).status, 409, 'once only');
    assert.ok(notes('admin1').some(n => n.actionId === id && /اعتراض/.test(n.title)), 'admin is told');
    assert.equal((await call('seller1', { action: 'decide', actionId: id, decision: 'accept' })).status, 403, 'a merchant cannot decide');
    assert.equal((await call('admin1', { action: 'decide', actionId: id, decision: 'reject', note: '' })).status, 400, 'a rejection needs a reason');
    const ok = await call('admin1', { action: 'decide', actionId: id, decision: 'accept', note: 'الصور الجديدة مطابقة' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(fx.get('services/a1').active, true);
    assert.equal(fx.get(`moderation_actions/${id}`).state, 'restored');
    assert.ok(notes('seller1').some(n => /قبول اعتراضك/.test(n.title) && n.actionId === id));
    assert.equal((await call('admin1', { action: 'decide', actionId: id, decision: 'accept' })).status, 409, 'already decided');
});

test('API: a declined appeal keeps the listing off and tells the merchant why', async () => {
    seedSvc('a2');
    const rm = await call('admin1', { action: 'remove', serviceId: 'a2', reasons: ['ip'], mode: 'remove' });
    await call('seller1', { action: 'appeal', actionId: rm.body.actionId, message: 'الصورة من تصويري الشخصي وأملك الأصل' });
    const r = await call('admin1', { action: 'decide', actionId: rm.body.actionId, decision: 'reject', note: 'لم نجد ما يثبت ملكية الصورة' });
    assert.equal(r.status, 200);
    assert.equal(fx.get('services/a2').active, false);
    const n = notes('seller1').find(x => /رفض اعتراضك/.test(x.title) && x.actionId === rm.body.actionId);
    assert.ok(n && n.message.includes('لم نجد ما يثبت ملكية الصورة'));
});

test('API: a deleted listing cannot be appealed through the API', async () => {
    seedSvc('a3');
    const rm = await call('admin1', { action: 'remove', serviceId: 'a3', reasons: ['illegal'], mode: 'delete' });
    const r = await call('seller1', { action: 'appeal', actionId: rm.body.actionId, message: 'أرجو إعادة النظر في هذا القرار' });
    assert.equal(r.status, 409);
});
