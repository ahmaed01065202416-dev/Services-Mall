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
    window.ModerationUI = ModerationUI;
})();
