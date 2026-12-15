/**
 * functions/api/moderation.js — Route: POST /api/moderation   (Bearer Firebase ID token, ADMINS ONLY)
 * ============================================================================
 * Content removal WITH a reason the merchant is told. Replaces the old bare "delete" for admins.
 *
 *   { action:'remove',  serviceId, reasons:[codes], note?, mode:'hide'|'remove'|'delete' }
 *       hide    → listing is switched off until fixed (the owner can still edit it, but cannot switch it back on)
 *       remove  → listing is switched off and kept as evidence (default)
 *       delete  → permanent delete — only with a SEVERE reason; a text snapshot is saved first
 *   { action:'restore', actionId }          → re-publish a hidden/removed listing (admin changed his mind)
 *   { action:'appeal',  actionId, message } → the MERCHANT who owns the record objects (once, within the policy's window)
 *   { action:'decide',  actionId, decision:'accept'|'reject', note? } → admin answers the appeal (accept re-publishes; reject needs a reason)
 *
 * Every removal writes a record to `moderation_actions` (who, when, why, snapshot) and notifies the merchant in-app with the
 * reasons, what to fix and a reference number. The browser can read its own records but never write them (firestore.rules).
 * Reasons / texts live in functions/_shared/moderation.js (one source of truth, also generates /content-policy/).
 * ============================================================================
 */
import { verifyIdToken, fsGet, fsSet, fsCreate, fsDelete } from '../_shared/gcp.js';
import { validateRemoval, newActionId, refOf, buildNotice, canAppeal, validateAppeal, buildDecisionNotice } from '../_shared/moderation.js';

const json = (status, headers, obj) => new Response(JSON.stringify(obj), { status, headers });
const SAFE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_SNAPSHOT_IMAGE = 250000;   // chars — a larger photo stays only while the listing itself is kept

function snapshotOf(svc) {
    const first = typeof svc.image === 'string' && svc.image ? svc.image : (Array.isArray(svc.images) && typeof svc.images[0] === 'string' ? svc.images[0] : '');
    const snap = {
        title: String(svc.title || '').slice(0, 200), description: String(svc.description || '').slice(0, 3000),
        price: Number(svc.price) || 0, category: String(svc.category || ''), listingType: String(svc.listingType || 'service'),
        sellerId: String(svc.sellerId || ''), sellerName: String(svc.sellerName || ''), imageCount: Array.isArray(svc.images) ? svc.images.length : (first ? 1 : 0),
        storeId: String(svc.storeId || ''),
    };
    if (first && first.length <= MAX_SNAPSHOT_IMAGE) snap.image = first;
    return snap;
}

async function notify(env, userId, n, actionId) {
    try {
        await fsCreate(env, 'notifications', { userId, type: 'moderation', title: n.title, message: n.message, titleEn: n.titleEn, messageEn: n.messageEn, link: n.link,
            actionId, read: false, fromAdmin: true, createdAt: new Date() });
    } catch (e) { console.warn('[moderation] notify failed:', e && e.message); }
}

/** Re-publish a hidden/removed listing and mark the record. Throws a {status,message} when it cannot. */
async function restoreListing(env, rec, actionId, adminUid, extra = {}) {
    if (rec.state !== 'hidden' && rec.state !== 'removed') throw Object.assign(new Error('لا يمكن استعادة هذا الإجراء (محذوف نهائيًا أو مستعاد بالفعل)'), { status: 409 });
    const svc = await fsGet(env, `services/${rec.serviceId}`);
    if (!svc) throw Object.assign(new Error('الإعلان لم يعد موجودًا'), { status: 404 });
    await fsSet(env, `services/${rec.serviceId}`, { active: true, status: 'active', updatedAt: new Date(), moderation: { state: 'restored', actionId, at: new Date() } }, true);
    await fsSet(env, `moderation_actions/${actionId}`, { state: 'restored', restoredBy: adminUid, restoredAt: new Date(), ...extra }, true);
}

export async function onRequest(context) {
    const { request, env } = context;
    const CORS = {
        'Access-Control-Allow-Origin': env.ALLOWED_ORIGINS || '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Content-Type': 'application/json',
    };
    if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
    if (request.method !== 'POST') return json(405, CORS, { error: 'Method not allowed' });
    try {
        const idToken = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
        const auth = idToken ? await verifyIdToken(idToken, env) : null;
        if (!auth) return json(401, CORS, { error: 'سجّل دخولك الأول' });
        const admins = (env.ADMIN_UIDS || '').split(',').map(s => s.trim()).filter(Boolean);
        let body; try { body = await request.json(); } catch (_) { return json(400, CORS, { error: 'Invalid JSON' }); }
        const action = String(body.action || '');

        // ── appeal (the merchant) ─────────────────────────────────────────
        if (action === 'appeal') {
            const actionId = String(body.actionId || '');
            if (!SAFE.test(actionId)) return json(400, CORS, { error: 'رقم المرجع غير صحيح' });
            const rec = await fsGet(env, `moderation_actions/${actionId}`);
            if (!rec || rec.sellerId !== auth.uid) return json(404, CORS, { error: 'المرجع غير موجود' });      // never reveal other merchants' records
            const can = canAppeal(rec);
            if (!can.ok) return json(409, CORS, { error: can.error });
            const v = validateAppeal(body.message);
            if (!v.ok) return json(400, CORS, { error: v.error });
            await fsSet(env, `moderation_actions/${actionId}`, { appeal: { message: v.message, state: 'pending', at: new Date() } }, true);
            const t = String((rec.snapshot && rec.snapshot.title) || '').slice(0, 60);
            for (const adminUid of admins) {
                await notify(env, adminUid, { title: 'اعتراض جديد على إزالة إعلان', message: `اعترض تاجر على إزالة «${t}». الرقم المرجعي: ${refOf(actionId)}. راجعه من تبويب «الإشراف».`,
                    titleEn: 'New content appeal', messageEn: `A merchant appealed the removal of "${t}". Reference: ${refOf(actionId)}.`, link: '#admin' }, actionId);
            }
            return json(200, CORS, { success: true, state: 'pending' });
        }

        if (!admins.includes(auth.uid)) return json(403, CORS, { error: 'للإدارة فقط' });

        // ── remove ─────────────────────────────────────────────────────────
        if (action === 'remove') {
            const serviceId = String(body.serviceId || '');
            if (!SAFE.test(serviceId)) return json(400, CORS, { error: 'رقم الإعلان غير صحيح' });
            const v = validateRemoval({ reasons: body.reasons, action: body.mode, note: body.note });
            if (!v.ok) return json(400, CORS, { error: v.error });
            const svc = await fsGet(env, `services/${serviceId}`);
            if (!svc) return json(404, CORS, { error: 'الإعلان غير موجود (ربما اتحذف قبل كده)' });
            if (!svc.sellerId) return json(409, CORS, { error: 'الإعلان بدون صاحب — لا يمكن إشعاره' });

            const id = newActionId();
            const record = {
                serviceId, sellerId: String(svc.sellerId), adminId: auth.uid, mode: v.action, reasons: v.reasons, severity: v.severity, note: v.note,
                state: v.action === 'delete' ? 'deleted' : (v.action === 'hide' ? 'hidden' : 'removed'), snapshot: snapshotOf(svc), applied: false, createdAt: new Date(),
            };
            await fsCreate(env, 'moderation_actions', record, id);
            try {
                if (v.action === 'delete') await fsDelete(env, `services/${serviceId}`);
                else await fsSet(env, `services/${serviceId}`, {
                    active: false, status: record.state, featured: false, updatedAt: new Date(),
                    moderation: { state: record.state, actionId: id, reasons: v.reasons, severity: v.severity, at: new Date() },
                }, true);
            } catch (e) {                                   // the listing was NOT changed: do not leave a record claiming it was
                await fsDelete(env, `moderation_actions/${id}`).catch(() => {});
                throw e;
            }
            await fsSet(env, `moderation_actions/${id}`, { applied: true }, true).catch(() => {});
            await notify(env, record.sellerId, buildNotice({ action: v.action, reasons: v.reasons, note: v.note, title: record.snapshot.title, ref: id }), id);
            return json(200, CORS, { success: true, actionId: id, ref: refOf(id), state: record.state });
        }

        // ── restore ────────────────────────────────────────────────────────
        if (action === 'restore') {
            const actionId = String(body.actionId || '');
            if (!SAFE.test(actionId)) return json(400, CORS, { error: 'رقم المرجع غير صحيح' });
            const rec = await fsGet(env, `moderation_actions/${actionId}`);
            if (!rec) return json(404, CORS, { error: 'المرجع غير موجود' });
            await restoreListing(env, rec, actionId, auth.uid);
            await notify(env, rec.sellerId, {
                title: 'تمت إعادة نشر إعلانك', message: `تمت إعادة نشر إعلانك «${String((rec.snapshot && rec.snapshot.title) || '').slice(0, 60)}». الرقم المرجعي: ${refOf(actionId)}.`,
                titleEn: 'Your listing was restored', messageEn: `Your listing was restored. Reference: ${refOf(actionId)}.`, link: '/content-policy/',
            }, actionId);
            return json(200, CORS, { success: true, state: 'restored' });
        }

        // ── decide (admin answers an appeal) ──────────────────────────────
        if (action === 'decide') {
            const actionId = String(body.actionId || '');
            if (!SAFE.test(actionId)) return json(400, CORS, { error: 'رقم المرجع غير صحيح' });
            const decision = String(body.decision || '');
            if (decision !== 'accept' && decision !== 'reject') return json(400, CORS, { error: 'القرار غير صحيح' });
            const note = String(body.note == null ? '' : body.note).trim().slice(0, 500);
            if (decision === 'reject' && note.length < 5) return json(400, CORS, { error: 'اكتب سبب رفض الاعتراض' });
            const rec = await fsGet(env, `moderation_actions/${actionId}`);
            if (!rec) return json(404, CORS, { error: 'المرجع غير موجود' });
            if (!rec.appeal || rec.appeal.state !== 'pending') return json(409, CORS, { error: 'لا يوجد اعتراض معلّق على هذا الإجراء' });
            const appeal = { message: rec.appeal.message, at: rec.appeal.at, state: decision === 'accept' ? 'accepted' : 'rejected', decidedBy: auth.uid, decidedAt: new Date(), note };
            if (decision === 'accept') await restoreListing(env, rec, actionId, auth.uid, { appeal });
            else await fsSet(env, `moderation_actions/${actionId}`, { appeal }, true);
            await notify(env, rec.sellerId, buildDecisionNotice({ decision, note, ref: actionId, title: rec.snapshot && rec.snapshot.title }), actionId);
            return json(200, CORS, { success: true, appeal: appeal.state });
        }

        return json(400, CORS, { error: 'Unknown action' });
    } catch (err) {
        if (err && err.status) return json(err.status, CORS, { error: err.message });
        console.error('[moderation]', err && err.message ? err.message : err);
        return json(500, CORS, { error: 'حصل خطأ في السيرفر — حاول تاني' });
    }
}
