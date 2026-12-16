/**
 * js/moderation.js — admin "remove with reasons" dialog + helpers for showing the reasons to the merchant.
 * The list below is a MIRROR of functions/_shared/moderation.js (the source of truth). tests/moderation-ui.test.mjs fails if they differ.
 * The server (functions/api/moderation.js) re-validates everything: this file only collects the admin's choice.
 */
window.MOD_REASONS = [
    ["sexual", "severe", "prohibited", "محتوى جنسي أو عري", "Sexual or nude content"],
    ["minors", "severe", "prohibited", "محتوى غير لائق يخص قاصرين", "Inappropriate content involving minors"],
    ["violence", "severe", "prohibited", "عنف أو محتوى دموي أو صادم", "Violence or graphic content"],
    ["hate", "severe", "prohibited", "كراهية أو تمييز أو رموز متطرفة", "Hate, discrimination or extremist symbols"],
    ["illegal", "severe", "prohibited", "مخدرات أو أسلحة أو سلعة يحظرها القانون", "Drugs, weapons or illegal goods"],
    ["fraud", "severe", "prohibited", "احتيال أو سلعة أو خدمة وهمية أو انتحال", "Fraud, fake offers or impersonation"],
    ["harassment", "major", "prohibited", "ابتزاز أو تهديد أو ألفاظ نابية أو مضايقة", "Blackmail, threats, abusive language or harassment"],
    ["ip", "major", "prohibited", "انتهاك الملكية الفكرية (صور أو أعمال أو علامة للغير)", "Intellectual property violation"],
    ["counterfeit", "major", "prohibited", "منتج مقلّد أو مغشوش", "Counterfeit goods"],
    ["prohibited_text", "major", "prohibited", "نص أو وصف مخالف", "Prohibited text or description"],
    ["images_mismatch", "minor", "quality", "الصور غير مطابقة للمنتج أو الخدمة", "Images do not match the product or service"],
    ["images_quality", "minor", "quality", "صور غير واضحة أو عليها كتابات أو علامات أو بيانات تواصل", "Unclear images or images with overlays or contact details"],
    ["off_platform", "minor", "quality", "بيانات تواصل أو دفع خارج المنصة داخل الإعلان", "Contact or payment details outside the platform"],
    ["misleading_price", "minor", "quality", "سعر خادع أو مضلّل", "Misleading price"],
    ["wrong_category", "minor", "quality", "قسم أو نوع إعلان غير مناسب", "Wrong category or listing type"],
    ["duplicate_spam", "minor", "quality", "إعلان مكرر أو سبام", "Duplicate or spam listing"],
    ["other", "major", "prohibited", "سبب آخر (موضّح في الملاحظة)", "Other (see note)"]
];

(function () {
    'use strict';
    var R = window.MOD_REASONS;
    function isEn() { return window.AppState && window.AppState.language === 'en'; }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    function title(code) { for (var i = 0; i < R.length; i++) if (R[i][0] === code) return isEn() ? R[i][4] : R[i][3]; return code; }
    function toast(msg, type) { if (typeof window.showToast === 'function') window.showToast(msg, type || 'info'); else window.alert(msg); }
    var SEV = { severe: ['جسيمة', 'Severe', 'bg-red-100 text-red-700'], major: ['كبيرة', 'Major', 'bg-orange-100 text-orange-700'], minor: ['بسيطة', 'Minor', 'bg-yellow-100 text-yellow-700'] };

    var ModerationUI = {
        /** "Hidden: <reasons>" line for the merchant's own listing row; '' when the listing is not moderated. */
        noticeFor: function (svc) {
            var m = svc && svc.moderation;
            if (!m || (m.state !== 'hidden' && m.state !== 'removed')) return '';
            var names = (m.reasons || []).map(title).join(isEn() ? ', ' : '، ');
            var ref = m.actionId ? String(m.actionId).toUpperCase() : '';
            return (isEn() ? (m.state === 'hidden' ? 'Hidden by the admin' : 'Removed by the admin') : (m.state === 'hidden' ? 'مخفي بواسطة الإدارة' : 'أزالته الإدارة')) + ': ' + names + (ref ? ' — ' + ref : '');
        },
        isModerated: function (svc) { var m = svc && svc.moderation; return !!(m && (m.state === 'hidden' || m.state === 'removed')); },

        open: function (serviceId, listingTitle) {
            if (document.getElementById('modOverlay')) return;
            var en = isEn();
            var rows = R.slice().sort(function (a, b) { var o = { severe: 0, major: 1, minor: 2 }; return o[a[1]] - o[b[1]]; }).map(function (r) {
                var s = SEV[r[1]];
                return '<label class="flex items-start gap-2 p-2 rounded-lg hover:bg-gray-50 cursor-pointer">' +
                    '<input type="checkbox" class="mod-reason mt-1" value="' + r[0] + '" data-sev="' + r[1] + '">' +
                    '<span class="flex-1 text-sm text-gray-800">' + esc(en ? r[4] : r[3]) + '</span>' +
                    '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full ' + s[2] + '">' + (en ? s[1] : s[0]) + '</span></label>';
            }).join('');
            var el = document.createElement('div');
            el.id = 'modOverlay';
            el.className = 'fixed inset-0 z-[99999] flex items-start sm:items-center justify-center p-3 bg-black/60 overflow-y-auto';
            el.innerHTML =
                '<div class="bg-white rounded-2xl shadow-2xl w-full max-w-lg my-4" dir="' + (en ? 'ltr' : 'rtl') + '">' +
                '<div class="p-5 border-b border-gray-100"><h3 class="font-bold text-lg text-gray-900">' + (en ? 'Remove listing' : 'إزالة الإعلان') + '</h3>' +
                '<p class="text-xs text-gray-500 mt-1">' + esc(listingTitle || '') + '</p>' +
                '<p class="text-xs text-gray-500 mt-1">' + (en ? 'The merchant receives a notice with the reasons you pick.' : 'سيصل للتاجر إشعار بالأسباب التي تختارها ورقم مرجعي.') + '</p></div>' +
                '<div class="p-5 space-y-4">' +
                '<p id="modHistory" class="hidden text-xs bg-amber-50 border border-amber-100 text-amber-900 rounded-xl p-2"></p>' +
                '<div><p class="text-sm font-bold text-gray-700 mb-1">' + (en ? 'Reasons (pick one or more)' : 'الأسباب (اختر سببًا أو أكثر)') + '</p><div class="max-h-60 overflow-y-auto border border-gray-100 rounded-xl p-1">' + rows + '</div></div>' +
                '<div><p class="text-sm font-bold text-gray-700 mb-1">' + (en ? 'Action' : 'الإجراء') + '</p>' +
                '<label class="flex items-start gap-2 text-sm py-1"><input type="radio" name="modMode" value="hide" class="mt-1"><span>' + (en ? 'Hide until fixed — the merchant can edit it' : 'إخفاء لحين التعديل — يستطيع التاجر تصحيح الإعلان') + '</span></label>' +
                '<label class="flex items-start gap-2 text-sm py-1"><input type="radio" name="modMode" value="remove" checked class="mt-1"><span>' + (en ? 'Remove and keep a copy (recommended)' : 'إزالة مع الاحتفاظ بنسخة (موصى به)') + '</span></label>' +
                '<label class="flex items-start gap-2 text-sm py-1 opacity-50" id="modDeleteRow"><input type="radio" name="modMode" value="delete" disabled class="mt-1"><span>' + (en ? 'Delete permanently — only for severe violations' : 'حذف نهائي — للمخالفات الجسيمة فقط') + '</span></label></div>' +
                '<div><p class="text-sm font-bold text-gray-700 mb-1">' + (en ? 'Note to the merchant (required for "Other")' : 'ملاحظة للتاجر (إلزامية عند اختيار «سبب آخر»)') + '</p>' +
                '<textarea id="modNote" maxlength="500" rows="3" class="w-full border border-gray-200 rounded-xl p-2 text-sm" placeholder="' + (en ? 'e.g. the third photo shows another shop\'s logo' : 'مثال: الصورة الثالثة عليها شعار متجر آخر') + '"></textarea></div>' +
                '<p id="modErr" class="text-sm text-red-600 hidden"></p></div>' +
                '<div class="p-5 border-t border-gray-100 flex gap-2 justify-end">' +
                '<button type="button" id="modCancel" class="px-4 py-2 rounded-xl bg-gray-100 text-gray-700 text-sm font-bold">' + (en ? 'Cancel' : 'إلغاء') + '</button>' +
                '<button type="button" id="modSubmit" class="px-4 py-2 rounded-xl bg-red-600 text-white text-sm font-bold">' + (en ? 'Confirm removal' : 'تأكيد الإزالة') + '</button></div></div>';
            document.body.appendChild(el);

            function close() { if (el.parentNode) el.parentNode.removeChild(el); }
            function selected() { return Array.prototype.map.call(el.querySelectorAll('.mod-reason:checked'), function (c) { return c.value; }); }
            function syncDelete() {
                var severe = Array.prototype.some.call(el.querySelectorAll('.mod-reason:checked'), function (c) { return c.getAttribute('data-sev') === 'severe'; });
                var radio = el.querySelector('input[value="delete"]');
                radio.disabled = !severe; el.querySelector('#modDeleteRow').style.opacity = severe ? '1' : '0.5';
                if (!severe && radio.checked) el.querySelector('input[value="remove"]').checked = true;
            }
            el.addEventListener('change', syncDelete);
            if (ModerationUI._historyBanner) ModerationUI._historyBanner(el, serviceId);
            el.querySelector('#modCancel').addEventListener('click', close);
            el.addEventListener('click', function (e) { if (e.target === el) close(); });
            el.querySelector('#modSubmit').addEventListener('click', async function () {
                var err = el.querySelector('#modErr'), btn = el.querySelector('#modSubmit');
                var reasons = selected(), mode = (el.querySelector('input[name="modMode"]:checked') || {}).value, note = el.querySelector('#modNote').value.trim();
                err.classList.add('hidden');
                if (!reasons.length) { err.textContent = en ? 'Pick at least one reason.' : 'اختر سببًا واحدًا على الأقل.'; err.classList.remove('hidden'); return; }
                if (reasons.indexOf('other') >= 0 && note.length < 5) { err.textContent = en ? 'Write a note for "Other".' : 'اكتب ملاحظة توضّح السبب.'; err.classList.remove('hidden'); return; }
                if (mode === 'delete' && !window.confirm(en ? 'Delete permanently? This cannot be undone.' : 'حذف نهائي؟ لا يمكن التراجع.')) return;
                btn.disabled = true; btn.textContent = en ? 'Working…' : 'جارٍ التنفيذ…';
                try {
                    var token = await window.firebase.auth().currentUser.getIdToken();
                    var r = await fetch('/api/moderation', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
                        body: JSON.stringify({ action: 'remove', serviceId: serviceId, reasons: reasons, note: note, mode: mode }) });
                    var j = await r.json().catch(function () { return {}; });
                    if (!r.ok || !j.success) throw new Error(j.error || 'failed');
                    close();
                    toast((en ? 'Done. Reference ' : 'تم. الرقم المرجعي ') + j.ref, 'success');
                    var row = document.querySelector('[data-service-id="' + serviceId + '"]');
                    if (row) { if (mode === 'delete') row.remove(); else { row.style.opacity = '0.5'; row.title = j.ref; } }
                    if (window.ServicesManager && typeof window.ServicesManager.loadServices === 'function' && !row) window.ServicesManager.loadServices(true);
                } catch (e) {
                    btn.disabled = false; btn.textContent = en ? 'Confirm removal' : 'تأكيد الإزالة';
                    err.textContent = e && e.message ? e.message : 'Error'; err.classList.remove('hidden');
                }
            });
        },
        reasonTitle: title,
    };

    // ───── phase 3: strikes (mirror of strikePoints/suggestAction in functions/_shared/moderation.js; a test keeps them equal) ─────
    var POINTS = { minor: 1, major: 2, severe: 4 }, WINDOW_DAYS = 180, APPEAL_DAYS = 14;
    var SUGGEST = {
        warn: 'تنبيه كتابي للتاجر (هذه مخالفة أولى أو بسيطة).',
        remove: 'إزالة الإعلان + إنذار كتابي: تكررت المخالفات.',
        suspend_store: 'إيقاف مؤقت للمتجر أو منع نشر إعلانات جديدة: مخالفات متكررة.',
        suspend_account: 'مراجعة إيقاف الحساب وحجز المستحقات المرتبطة بالمخالفة: مخالفة جسيمة أو تكرار شديد.'
    };
    function toMs(v) { return (v && typeof v.toMillis === 'function') ? v.toMillis() : (v && typeof v.seconds === 'number') ? v.seconds * 1000 : typeof v === 'number' ? v : Date.parse(v); }
    function strikePoints(history, now) {
        var total = 0; now = now == null ? Date.now() : now;
        (history || []).forEach(function (h) {
            if (!h || ['hidden', 'removed', 'deleted'].indexOf(h.state) < 0) return;
            var t = toMs(h.createdAt);
            if (isFinite(t) && now - t > WINDOW_DAYS * 86400000) return;
            total += POINTS[h.severity] || 0;
        });
        return total;
    }
    function suggestAction(history, sev, now) {
        var points = strikePoints(history, now) + (POINTS[sev] || 0);
        var code = (sev === 'severe' || points >= 8) ? 'suspend_account' : points >= 5 ? 'suspend_store' : points >= 3 ? 'remove' : 'warn';
        return { points: points, code: code, text: SUGGEST[code] };
    }
    function canAppeal(rec, now) {
        if (!rec || (rec.state !== 'hidden' && rec.state !== 'removed') || rec.appeal) return false;
        var t = toMs(rec.createdAt); now = now == null ? Date.now() : now;
        return !(isFinite(t) && now - t > APPEAL_DAYS * 86400000);
    }
    ModerationUI.strikePoints = strikePoints; ModerationUI.suggestAction = suggestAction; ModerationUI.canAppeal = canAppeal;

    async function call(body) {
        var token = await window.firebase.auth().currentUser.getIdToken();
        var r = await fetch('/api/moderation', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body) });
        var j = await r.json().catch(function () { return {}; });
        if (!r.ok || !j.success) throw new Error(j.error || 'failed');
        return j;
    }
    function fmtDate(v) { var t = toMs(v); return isFinite(t) ? new Date(t).toLocaleDateString(isEn() ? 'en-GB' : 'ar-EG') : '—'; }
    function modal(inner) {
        var el = document.createElement('div');
        el.className = 'fixed inset-0 z-[99999] flex items-start sm:items-center justify-center p-3 bg-black/60 overflow-y-auto';
        el.innerHTML = '<div class="bg-white rounded-2xl shadow-2xl w-full max-w-md my-4" dir="' + (isEn() ? 'ltr' : 'rtl') + '">' + inner + '</div>';
        document.body.appendChild(el);
        el.addEventListener('click', function (e) { if (e.target === el) el.remove(); });
        return el;
    }

    // ───── the merchant: removed-content card + appeal ─────
    var STATE_AR = { hidden: 'مخفي لحين التعديل', removed: 'أزالته الإدارة', deleted: 'حُذف نهائيًا', restored: 'أُعيد نشره' };
    var STATE_EN = { hidden: 'Hidden until fixed', removed: 'Removed by the admin', deleted: 'Permanently deleted', restored: 'Restored' };
    var appealCache = {};
    ModerationUI.renderSellerNotices = async function (el, kind) {
        if (!el || !window.db || !window.AppState || !window.AppState.currentUser) return;
        var en = isEn();
        try {
            var snap = await window.db.collection('moderation_actions').where('sellerId', '==', window.AppState.currentUser.uid).get();
            var rows = snap.docs.map(function (d) { var x = d.data(); x.id = d.id; appealCache[x.id] = x; return x; })
                .filter(function (x) { return x.state !== 'restored' && ((x.snapshot && x.snapshot.listingType) === 'product') === (kind === 'product'); })
                .sort(function (a, b) { return toMs(b.createdAt) - toMs(a.createdAt); });
            if (!rows.length) { el.innerHTML = ''; return; }
            el.innerHTML = '<div class="bg-red-50 border border-red-100 rounded-2xl p-4 mb-5"><h4 class="font-black text-red-700 mb-1"><i class="fa-solid fa-shield-halved me-2"></i>' + (en ? 'Content removed by the admin' : 'محتوى تمت إزالته بواسطة الإدارة') + '</h4>' +
                '<p class="text-xs text-gray-600 mb-3">' + (en ? 'You can object once per item within 14 days. ' : 'يمكنك الاعتراض مرة واحدة على كل إجراء خلال ١٤ يومًا. ') + '<a href="/content-policy/" target="_blank" rel="noopener noreferrer" class="underline">' + (en ? 'Content policy' : 'سياسة المحتوى') + '</a></p>' +
                rows.map(function (x) {
                    var ref = String(x.id).toUpperCase(), a = x.appeal;
                    var appealLine = a ? '<p class="text-xs mt-1 ' + (a.state === 'rejected' ? 'text-red-700' : a.state === 'accepted' ? 'text-green-700' : 'text-amber-700') + ' font-bold">' +
                        (a.state === 'pending' ? (en ? 'Appeal under review' : 'الاعتراض قيد المراجعة') : a.state === 'accepted' ? (en ? 'Appeal accepted' : 'تم قبول الاعتراض') : (en ? 'Appeal declined' : 'تم رفض الاعتراض') + (a.note ? ': ' + esc(a.note) : '')) + '</p>' : '';
                    return '<div class="bg-white rounded-xl p-3 mb-2 border border-red-100"><div class="flex items-start justify-between gap-2"><p class="font-bold text-sm text-gray-900">' + esc((x.snapshot && x.snapshot.title) || '—') + '</p>' +
                        '<span class="text-[10px] font-bold px-2 py-1 rounded-full bg-red-100 text-red-700 whitespace-nowrap">' + (en ? STATE_EN : STATE_AR)[x.state] + '</span></div>' +
                        '<p class="text-xs text-gray-600 mt-1">' + (en ? 'Reasons: ' : 'الأسباب: ') + esc((x.reasons || []).map(title).join(en ? ', ' : '، ')) + '</p>' +
                        (x.note ? '<p class="text-xs text-gray-600 mt-1">' + (en ? 'Admin note: ' : 'ملاحظة الإدارة: ') + esc(x.note) + '</p>' : '') +
                        '<p class="text-[11px] text-gray-400 mt-1">' + ref + ' · ' + fmtDate(x.createdAt) + '</p>' + appealLine +
                        (canAppeal(x) ? '<button type="button" data-appeal="' + esc(x.id) + '" class="mt-2 text-xs px-3 py-1.5 bg-navy-50 text-navy-700 rounded-lg font-bold hover:bg-navy-100">' + (en ? 'Object / ask to republish' : 'اعتراض / طلب إعادة النشر') + '</button>' : '') + '</div>';
                }).join('') + '</div>';
            Array.prototype.forEach.call(el.querySelectorAll('[data-appeal]'), function (b) {
                b.addEventListener('click', function () { ModerationUI.openAppeal(b.getAttribute('data-appeal'), function () { ModerationUI.renderSellerNotices(el, kind); }); });
            });
        } catch (e) { console.warn('[moderation] notices:', e && e.message); }
    };
    ModerationUI.openAppeal = function (actionId, done) {
        var en = isEn();
        var el = modal('<div class="p-5 border-b border-gray-100"><h3 class="font-bold text-gray-900">' + (en ? 'Object to this decision' : 'الاعتراض على القرار') + '</h3><p class="text-xs text-gray-500 mt-1">' + String(actionId).toUpperCase() + '</p></div>' +
            '<div class="p-5 space-y-3"><textarea id="apMsg" maxlength="500" rows="5" class="w-full border border-gray-200 rounded-xl p-2 text-sm" placeholder="' + (en ? 'Explain what you fixed or why the decision is wrong (10+ characters)' : 'اشرح ما صحّحته أو لماذا ترى أن القرار غير صحيح (١٠ أحرف على الأقل)') + '"></textarea>' +
            '<p id="apErr" class="text-sm text-red-600 hidden"></p></div>' +
            '<div class="p-5 border-t border-gray-100 flex gap-2 justify-end"><button type="button" id="apCancel" class="px-4 py-2 rounded-xl bg-gray-100 text-gray-700 text-sm font-bold">' + (en ? 'Cancel' : 'إلغاء') + '</button>' +
            '<button type="button" id="apSend" class="px-4 py-2 rounded-xl bg-navy-600 text-white text-sm font-bold">' + (en ? 'Send' : 'إرسال الاعتراض') + '</button></div>');
        el.querySelector('#apCancel').addEventListener('click', function () { el.remove(); });
        el.querySelector('#apSend').addEventListener('click', async function () {
            var btn = el.querySelector('#apSend'), err = el.querySelector('#apErr'), msg = el.querySelector('#apMsg').value.trim();
            err.classList.add('hidden');
            if (msg.length < 10) { err.textContent = en ? 'Please write at least 10 characters.' : 'اكتب ١٠ أحرف على الأقل.'; err.classList.remove('hidden'); return; }
            btn.disabled = true;
            try { await call({ action: 'appeal', actionId: actionId, message: msg }); el.remove(); toast(en ? 'Your appeal was sent.' : 'تم إرسال اعتراضك.', 'success'); if (done) done(); }
            catch (e) { btn.disabled = false; err.textContent = e.message; err.classList.remove('hidden'); }
        });
    };

    // ───── the admin: appeals queue + log (tab «الإشراف») ─────
    ModerationUI.renderAdminTab = async function (container) {
        var en = isEn();
        container.innerHTML = '<div class="text-center py-8"><i class="fa-solid fa-spinner fa-spin text-navy-500 text-2xl"></i></div>';
        try {
            var recent = (await window.db.collection('moderation_actions').orderBy('createdAt', 'desc').limit(60).get()).docs.map(function (d) { var x = d.data(); x.id = d.id; return x; });
            // every pending appeal, however old (not only those among the latest 60 actions)
            var pending = (await window.db.collection('moderation_actions').where('appeal.state', '==', 'pending').get()).docs.map(function (d) { var x = d.data(); x.id = d.id; return x; })
                .sort(function (a, b) { return toMs(a.appeal.at) - toMs(b.appeal.at); });
            var st = function (x) { return (en ? STATE_EN : STATE_AR)[x.state] || x.state; };
            var row = function (x, withActions) {
                var a = x.appeal;
                return '<div class="bg-white rounded-xl p-3 mb-2 border border-gray-100" data-act="' + esc(x.id) + '"><div class="flex items-start justify-between gap-2"><p class="font-bold text-sm text-gray-900">' + esc((x.snapshot && x.snapshot.title) || '—') + '</p><span class="text-[10px] font-bold px-2 py-1 rounded-full bg-gray-100 text-gray-700 whitespace-nowrap">' + st(x) + '</span></div>' +
                    '<p class="text-xs text-gray-600 mt-1">' + esc((x.reasons || []).map(title).join(en ? ', ' : '، ')) + (x.note ? ' — ' + esc(x.note) : '') + '</p>' +
                    '<p class="text-[11px] text-gray-400 mt-1">' + String(x.id).toUpperCase() + ' · ' + fmtDate(x.createdAt) + ' · ' + (en ? 'seller ' : 'التاجر ') + esc(x.sellerId) + '</p>' +
                    (a ? '<p class="text-xs mt-1 bg-amber-50 rounded-lg p-2 text-gray-800"><b>' + (en ? 'Appeal: ' : 'الاعتراض: ') + '</b>' + esc(a.message || '') + (a.state !== 'pending' ? ' — <b>' + (a.state === 'accepted' ? (en ? 'accepted' : 'مقبول') : (en ? 'declined' : 'مرفوض')) + '</b>' : '') + '</p>' : '') +
                    (withActions === 'appeal' ? '<div class="flex gap-2 mt-2"><button type="button" data-decide="accept" class="text-xs px-3 py-1.5 bg-green-600 text-white rounded-lg font-bold">' + (en ? 'Accept & restore' : 'قبول وإعادة النشر') + '</button><button type="button" data-decide="reject" class="text-xs px-3 py-1.5 bg-red-600 text-white rounded-lg font-bold">' + (en ? 'Decline' : 'رفض') + '</button></div>' : '') +
                    (withActions === 'log' && (x.state === 'hidden' || x.state === 'removed') ? '<button type="button" data-restore class="mt-2 text-xs px-3 py-1.5 bg-green-50 text-green-700 rounded-lg font-bold">' + (en ? 'Restore listing' : 'استعادة الإعلان') + '</button>' : '') + '</div>';
            };
            container.innerHTML = '<div class="space-y-6"><div><h3 class="font-black text-gray-900 mb-3">' + (en ? 'Pending appeals' : 'اعتراضات تنتظر قرارك') + ' (' + pending.length + ')</h3>' +
                (pending.length ? pending.map(function (x) { return row(x, 'appeal'); }).join('') : '<p class="text-sm text-gray-400">' + (en ? 'None.' : 'لا توجد اعتراضات.') + '</p>') + '</div>' +
                '<div><h3 class="font-black text-gray-900 mb-3">' + (en ? 'Recent removals' : 'آخر الإزالات') + '</h3>' + (recent.length ? recent.map(function (x) { return row(x, 'log'); }).join('') : '<p class="text-sm text-gray-400">—</p>') + '</div></div>';
            var reload = function () { ModerationUI.renderAdminTab(container); };
            Array.prototype.forEach.call(container.querySelectorAll('[data-decide]'), function (b) {
                b.addEventListener('click', async function () {
                    var id = b.closest('[data-act]').getAttribute('data-act'), decision = b.getAttribute('data-decide'), note = '';
                    if (decision === 'reject') { note = window.prompt(en ? 'Reason for declining (shown to the merchant):' : 'سبب الرفض (يظهر للتاجر):') || ''; if (note.trim().length < 5) return; }
                    else note = window.prompt(en ? 'Optional note to the merchant:' : 'ملاحظة للتاجر (اختياري):') || '';
                    try { await call({ action: 'decide', actionId: id, decision: decision, note: note }); toast(en ? 'Done.' : 'تم.', 'success'); reload(); } catch (e) { toast(e.message, 'error'); }
                });
            });
            Array.prototype.forEach.call(container.querySelectorAll('[data-restore]'), function (b) {
                b.addEventListener('click', async function () {
                    var id = b.closest('[data-act]').getAttribute('data-act');
                    if (!window.confirm(en ? 'Restore this listing?' : 'استعادة هذا الإعلان؟')) return;
                    try { await call({ action: 'restore', actionId: id }); toast(en ? 'Restored.' : 'تمت الاستعادة.', 'success'); reload(); } catch (e) { toast(e.message, 'error'); }
                });
            });
        } catch (e) { container.innerHTML = '<p class="text-red-500 text-center py-8">' + esc(e.message) + '</p>'; }
    };

    // ───── admin dialog: merchant history + suggested action ─────
    ModerationUI._historyBanner = async function (el, serviceId) {
        var box = el.querySelector('#modHistory');
        try {
            var svc = (await window.db.collection('services').doc(serviceId).get()).data();
            if (!svc || !svc.sellerId) return;
            var hist = (await window.db.collection('moderation_actions').where('sellerId', '==', svc.sellerId).get()).docs.map(function (d) { return d.data(); });
            var update = function () {
                var worst = ''; var rank = { minor: 1, major: 2, severe: 3 };
                Array.prototype.forEach.call(el.querySelectorAll('.mod-reason:checked'), function (c) { var s = c.getAttribute('data-sev'); if (!worst || rank[s] > rank[worst]) worst = s; });
                var cur = strikePoints(hist);
                var line = (isEn() ? 'Merchant record (last 180 days): ' : 'سجل التاجر (آخر ١٨٠ يومًا): ') + hist.filter(function (h) { return ['hidden', 'removed', 'deleted'].indexOf(h.state) >= 0; }).length + (isEn() ? ' action(s), ' : ' إجراء، ') + cur + (isEn() ? ' point(s).' : ' نقطة.');
                if (worst) line += ' ' + (isEn() ? 'Suggested: ' : 'المقترح: ') + suggestAction(hist, worst).text;
                box.textContent = line; box.classList.remove('hidden');
            };
            el.addEventListener('change', update); update();
        } catch (e) { /* history is a hint only */ }
    };

    window.ModerationUI = ModerationUI;
})();
