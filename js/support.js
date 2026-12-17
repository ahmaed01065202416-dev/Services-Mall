/**
 * js/support.js — Support tickets / suggestions to admin.
 */
(function () {
    'use strict';
    function isAr() { return window.AppState && AppState.language !== 'en'; }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    function toast(msg, type) { if (typeof showToast === 'function') showToast(msg, type || 'info'); else alert(msg); }

    const SupportUI = {
        open() {
            const user = window.AppState && AppState.currentUser;
            if (!user) { toast(isAr() ? 'سجّل دخولك أولاً' : 'Please sign in first', 'warning'); if (typeof navigateTo === 'function') navigateTo('login'); return; }
            if (document.getElementById('supportOverlay')) return;
            const profile = window.AppState && AppState.currentUserProfile || {};
            const phone = profile.phone || user.phoneNumber || '';
            const name = profile.name || user.displayName || '';
            const email = user.email || '';
            const ar = isAr();
            const types = ar
                ? [['problem','مشكلة تقنية'],['complaint','شكوى'],['suggestion','اقتراح تطوير'],['question','استفسار'],['other','أخرى']]
                : [['problem','Technical issue'],['complaint','Complaint'],['suggestion','Suggestion'],['question','Question'],['other','Other']];
            const ov = document.createElement('div');
            ov.id = 'supportOverlay';
            ov.className = 'fixed inset-0 bg-black/70 z-[99999] flex items-center justify-center p-4';
            ov.innerHTML = `
              <div class="bg-white rounded-3xl shadow-2xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto" dir="${ar?'rtl':'ltr'}">
                <div class="flex items-start justify-between gap-3 mb-2">
                  <div>
                    <h3 class="text-xl font-black text-gray-900"><i class="fa-solid fa-headset text-navy-600 me-2"></i>${ar?'طلب دعم / اقتراح':'Support / Suggestion'}</h3>
                    <p class="text-sm text-gray-500 mt-1">${ar?'اكتب مشكلتك أو اقتراحك أو رأيك في تطوير الموقع. الطلب يوصل للأدمن مباشرة.':'Describe your issue, suggestion, or feedback. It goes directly to admin.'}</p>
                  </div>
                  <button aria-label="إغلاق" title="إغلاق" id="supClose" class="w-9 h-9 rounded-xl bg-gray-100 text-gray-600 hover:bg-gray-200"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div class="space-y-3 mt-4">
                  <div>
                    <label class="text-sm font-bold text-gray-700 mb-1 block">${ar?'نوع الطلب':'Type'}</label>
                    <select id="supType" class="form-input w-full">${types.map(t=>`<option value="${t[0]}">${t[1]}</option>`).join('')}</select>
                  </div>
                  <div>
                    <label class="text-sm font-bold text-gray-700 mb-1 block">${ar?'الاسم':'Name'}</label>
                    <input id="supName" class="form-input w-full" value="${esc(name)}" maxlength="80">
                  </div>
                  <div>
                    <label class="text-sm font-bold text-gray-700 mb-1 block">${ar?'رقم التواصل (مطلوب)':'Contact number (required)'}</label>
                    <input id="supPhone" class="form-input w-full" dir="ltr" placeholder="01xxxxxxxxx" value="${esc(phone)}">
                  </div>
                  <div>
                    <label class="text-sm font-bold text-gray-700 mb-1 block">${ar?'الموضوع':'Subject'}</label>
                    <input id="supSubject" class="form-input w-full" maxlength="120" placeholder="${ar?'عنوان مختصر':'Short subject'}">
                  </div>
                  <div>
                    <label class="text-sm font-bold text-gray-700 mb-1 block">${ar?'التفاصيل (مطلوب)':'Details (required)'}</label>
                    <textarea id="supMsg" rows="5" class="form-input w-full" maxlength="2000" placeholder="${ar?'اكتب التفاصيل هنا...':'Write details here...'}"></textarea>
                  </div>
                </div>
                <div class="flex gap-3 mt-5">
                  <button id="supCancel" class="btn-secondary flex-1 py-3">${ar?'إلغاء':'Cancel'}</button>
                  <button id="supSend" class="btn-primary flex-1 py-3">${ar?'إرسال':'Send'}</button>
                </div>
              </div>`;
            document.body.appendChild(ov);
            const close = () => ov.remove();
            ov.querySelector('#supClose').onclick = close;
            ov.querySelector('#supCancel').onclick = close;
            ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
            ov.querySelector('#supSend').onclick = async () => {
                const type = ov.querySelector('#supType').value;
                const nameV = ov.querySelector('#supName').value.trim().slice(0,80);
                const phoneV = ov.querySelector('#supPhone').value.trim().slice(0,40);
                const subject = ov.querySelector('#supSubject').value.trim().slice(0,120);
                const message = ov.querySelector('#supMsg').value.trim().slice(0,2000);
                if (!phoneV || phoneV.replace(/\D/g,'').length < 8) { toast(ar?'اكتب رقم تواصل صحيح':'Enter a valid contact number','warning'); return; }
                if (!message) { toast(ar?'اكتب تفاصيل الطلب':'Please write details','warning'); return; }
                const btn = ov.querySelector('#supSend'); btn.disabled = true; btn.textContent = ar?'جاري الإرسال...':'Sending...';
                try {
                    const col = (window.COLLECTIONS && COLLECTIONS.SUPPORT_TICKETS) || 'support_tickets';
                    const ref = window.db.collection(col).doc();
                    await ref.set({
                        type, subject: subject || type, message,
                        name: nameV || name || '', email, phone: phoneV,
                        userId: user.uid, status: 'new', createdAt: serverTimestamp(),
                    });
                    // Best-effort admin notification (don't fail the ticket if rules block it)
                    try {
                        await window.db.collection(COLLECTIONS.NOTIFICATIONS).doc().set({
                            userId: 'ADMIN', type: 'support_ticket',
                            title: ar ? '📩 طلب دعم جديد' : '📩 New support request',
                            message: (subject || type) + ' — ' + (nameV || email || user.uid),
                            ticketId: ref.id, read: false, createdAt: serverTimestamp(),
                        });
                    } catch (_) {}
                    close();
                    toast(ar ? '✅ تم إرسال طلبك للأدمن' : '✅ Sent to admin', 'success');
                } catch (e) {
                    btn.disabled = false; btn.textContent = ar?'إرسال':'Send';
                    toast((ar?'تعذر الإرسال: ':'Could not send: ') + (e && e.message ? e.message : ''), 'error');
                }
            };
        },

        async renderAdminTab(container) {
            const ar = isAr();
            container.innerHTML = `<div class="text-center py-10"><i class="fa-solid fa-circle-notch fa-spin text-2xl text-gray-300"></i></div>`;
            try {
                const col = (window.COLLECTIONS && COLLECTIONS.SUPPORT_TICKETS) || 'support_tickets';
                const snap = await window.db.collection(col).orderBy('createdAt','desc').limit(100).get();
                const items = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                const typeLabel = { problem: ar?'مشكلة':'Problem', complaint: ar?'شكوى':'Complaint', suggestion: ar?'اقتراح':'Suggestion', question: ar?'استفسار':'Question', other: ar?'أخرى':'Other' };
                container.innerHTML = `
                  <div class="flex items-center justify-between mb-4">
                    <h3 class="font-black text-gray-900">${ar?`طلبات الدعم (${items.length})`:`Support requests (${items.length})`}</h3>
                  </div>
                  ${items.length === 0 ? `<div class="text-center py-10 bg-green-50 rounded-2xl border border-green-200"><p class="text-green-700 font-bold">${ar?'لا توجد طلبات':'No requests'}</p></div>` :
                  `<div class="space-y-3">${items.map(t => `
                    <div class="p-4 ${t.status==='resolved'?'bg-gray-50 opacity-70':'bg-white border border-blue-100'} rounded-xl" id="sup_${t.id}">
                      <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-2 flex-wrap mb-1">
                            <span class="text-xs font-bold px-2 py-0.5 rounded-lg ${t.status==='resolved'?'bg-green-100 text-green-700':'bg-blue-100 text-blue-700'}">${t.status==='resolved'?(ar?'تمت المعالجة':'Resolved'):(ar?'جديد':'New')}</span>
                            <span class="text-xs font-bold px-2 py-0.5 rounded-lg bg-gray-100 text-gray-700">${esc(typeLabel[t.type]||t.type||'')}</span>
                          </div>
                          <p class="font-bold text-gray-900">${esc(t.subject||'-')}</p>
                          <p class="text-sm text-gray-700 mt-1 whitespace-pre-line">${esc(t.message||'')}</p>
                          <p class="text-xs text-gray-400 mt-2">${ar?'من':'From'}: ${esc(t.name||'')} • ${esc(t.email||'')} • ${t.phone?`<a class="text-blue-600 font-bold" dir="ltr" href="tel:${esc(t.phone)}">${esc(t.phone)}</a>`:''} • ${typeof formatDateAr==='function'?formatDateAr(t.createdAt):''}</p>
                        </div>
                        <div class="flex flex-col gap-1 flex-shrink-0">
                          ${t.status!=='resolved'?`<button data-on-click="SupportUI.resolve('${t.id}')" class="text-xs px-3 py-1.5 bg-green-600 text-white rounded-lg font-bold hover:bg-green-700">${ar?'تم':'Resolve'}</button>`:''}
                          <button data-on-click="SupportUI.remove('${t.id}')" class="text-xs px-3 py-1.5 bg-red-100 text-red-700 rounded-lg font-bold hover:bg-red-200">${ar?'حذف':'Delete'}</button>
                        </div>
                      </div>
                    </div>`).join('')}</div>`}`;
            } catch (e) {
                container.innerHTML = `<p class="text-red-500 text-center py-8">${esc(e.message||'Error')}</p>`;
            }
        },

        async resolve(id) {
            try {
                const col = (window.COLLECTIONS && COLLECTIONS.SUPPORT_TICKETS) || 'support_tickets';
                await window.db.collection(col).doc(id).update({ status: 'resolved', resolvedAt: serverTimestamp(), resolvedBy: (window.AppState&&AppState.currentUser&&AppState.currentUser.uid)||null });
                const el = document.getElementById('sup_' + id); if (el) { el.className = 'p-4 bg-gray-50 opacity-70 rounded-xl'; }
                toast(isAr() ? 'تم' : 'Resolved', 'success');
            } catch (e) { toast(e.message, 'error'); }
        },
        async remove(id) {
            if (!confirm(isAr() ? 'حذف الطلب؟' : 'Delete request?')) return;
            try {
                const col = (window.COLLECTIONS && COLLECTIONS.SUPPORT_TICKETS) || 'support_tickets';
                await window.db.collection(col).doc(id).delete();
                document.getElementById('sup_' + id)?.remove();
                toast(isAr() ? 'تم الحذف' : 'Deleted', 'success');
            } catch (e) { toast(e.message, 'error'); }
        }
    };

    window.SupportUI = SupportUI;
    // Auto-open from ?support=1
    try {
        const p = new URLSearchParams(location.search);
        if (p.get('support') === '1') { setTimeout(() => SupportUI.open(), 800); }
    } catch (_) {}
    console.log('✅ SupportUI loaded');
})();
