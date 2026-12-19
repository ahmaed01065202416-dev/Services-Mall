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
                        userId: user.uid, status: 'new', createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
                    });
                    // Best-effort e-mail to the admin (server checks the ticket belongs to this user; no-op if mail isn't configured)
                    try { if (typeof window.secureApiCall === 'function') window.secureApiCall('/api/support-notify', 'notify', { ticketId: ref.id }).catch(function () {}); } catch (_) {}
                    close();
                    toast(ar ? '✅ تم إرسال طلبك للأدمن' : '✅ Sent to admin', 'success');
                } catch (e) {
                    btn.disabled = false; btn.textContent = ar?'إرسال':'Send';
                    toast((ar?'تعذر الإرسال: ':'Could not send: ') + (e && e.message ? e.message : ''), 'error');
                }
            };
        },

        // ───────────────────────── helpers ─────────────────────────
        _col() { return (window.COLLECTIONS && COLLECTIONS.SUPPORT_TICKETS) || 'support_tickets'; },
        _ms(v) { try { return v && v.toMillis ? v.toMillis() : (v && v.seconds ? v.seconds * 1000 : (v ? +new Date(v) : 0)); } catch (_) { return 0; } },
        _fmt(v) { const m = this._ms(v); return m ? new Date(m).toLocaleString(isAr() ? 'ar-EG' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : ''; },
        _statusLabel(s) { const ar = isAr(); return ({ new: ar ? 'جديدة' : 'New', in_progress: ar ? 'قيد المتابعة' : 'In progress', answered: ar ? 'تم الرد' : 'Answered', resolved: ar ? 'تم الحل' : 'Resolved' })[s] || s || ''; },
        _statusCls(s) { return ({ new: 'bg-blue-100 text-blue-700', in_progress: 'bg-amber-100 text-amber-700', answered: 'bg-purple-100 text-purple-700', resolved: 'bg-green-100 text-green-700' })[s] || 'bg-gray-100 text-gray-700'; },
        _typeLabel(t) { const ar = isAr(); return ({ problem: ar ? 'مشكلة' : 'Problem', complaint: ar ? 'شكوى' : 'Complaint', suggestion: ar ? 'اقتراح' : 'Suggestion', question: ar ? 'استفسار' : 'Question', other: ar ? 'أخرى' : 'Other' })[t] || t || ''; },

        async _messages(id) {
            const snap = await window.db.collection(this._col()).doc(id).collection('messages').orderBy('createdAt', 'asc').limit(200).get();
            return snap.docs.map(d => ({ id: d.id, ...d.data() }));
        },
        _thread(t, msgs) {
            const ar = isAr();
            const first = `<div class="p-3 rounded-xl bg-gray-50 border border-gray-100"><p class="text-xs text-gray-400 mb-1">${ar ? 'الشكوى الأصلية' : 'Original message'} · ${esc(this._fmt(t.createdAt))}</p><p class="text-sm text-gray-800 whitespace-pre-line">${esc(t.message || '')}</p></div>`;
            const rest = msgs.map(m => {
                const adm = m.from === 'admin';
                return `<div class="p-3 rounded-xl ${adm ? 'bg-purple-50 border border-purple-100' : 'bg-blue-50 border border-blue-100'}"><p class="text-xs text-gray-400 mb-1">${adm ? (ar ? 'الإدارة' : 'Admin') : (ar ? 'العميل' : 'User')} · ${esc(this._fmt(m.createdAt))}</p><p class="text-sm text-gray-800 whitespace-pre-line">${esc(m.text || '')}</p></div>`;
            }).join('');
            return `<div class="space-y-2">${first}${rest}</div>`;
        },

        // ───────────────────────── admin inbox ─────────────────────────
        async renderAdminTab(container, filter) {
            const ar = isAr();
            this._adminBox = container; this._adminFilter = filter || this._adminFilter || 'open';
            container.innerHTML = `<div class="text-center py-10"><i class="fa-solid fa-circle-notch fa-spin text-2xl text-gray-300"></i></div>`;
            try {
                const snap = await window.db.collection(this._col()).orderBy('createdAt', 'desc').limit(200).get();
                const all = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                this._tickets = all;
                const f = this._adminFilter;
                const items = all.filter(t => f === 'all' ? true : f === 'open' ? t.status !== 'resolved' : t.status === f);
                const cnt = k => all.filter(t => k === 'open' ? t.status !== 'resolved' : t.status === k).length;
                const chips = [['open', ar ? 'المفتوحة' : 'Open'], ['new', ar ? 'جديدة' : 'New'], ['in_progress', ar ? 'قيد المتابعة' : 'In progress'], ['answered', ar ? 'تم الرد' : 'Answered'], ['resolved', ar ? 'تم الحل' : 'Resolved'], ['all', ar ? 'الكل' : 'All']]
                    .map(c => `<button data-on-click="SupportUI.adminFilter('${c[0]}')" class="px-3 py-1.5 rounded-lg text-xs font-bold ${f === c[0] ? 'bg-navy-800 text-white' : 'bg-white border border-gray-200 text-gray-600'}">${c[1]}${c[0] === 'all' ? '' : ' (' + cnt(c[0]) + ')'}</button>`).join('');
                container.innerHTML = `
                  <div class="flex items-center justify-between mb-3 flex-wrap gap-2">
                    <h3 class="font-black text-gray-900">${ar ? 'الشكاوى والدعم' : 'Complaints & support'} (${all.length})</h3>
                    <div class="flex gap-2 flex-wrap">${chips}</div>
                  </div>
                  ${items.length === 0 ? `<div class="text-center py-10 bg-green-50 rounded-2xl border border-green-200"><p class="text-green-700 font-bold">${ar ? 'لا توجد طلبات' : 'No requests'}</p></div>` :
                  `<div class="space-y-3">${items.map(t => `
                    <div class="p-4 ${t.status === 'resolved' ? 'bg-gray-50' : 'bg-white border border-blue-100'} rounded-xl" id="sup_${esc(t.id)}">
                      <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0 flex-1">
                          <div class="flex items-center gap-2 flex-wrap mb-1">
                            <span class="text-xs font-bold px-2 py-0.5 rounded-lg ${this._statusCls(t.status)}">${esc(this._statusLabel(t.status))}</span>
                            <span class="text-xs font-bold px-2 py-0.5 rounded-lg bg-gray-100 text-gray-700">${esc(this._typeLabel(t.type))}</span>
                            <span class="text-xs text-gray-400">${esc(this._fmt(t.createdAt))}</span>
                          </div>
                          <p class="font-bold text-gray-900">${esc(t.subject || '-')}</p>
                          <p class="text-sm text-gray-700 mt-1 whitespace-pre-line line-clamp-3">${esc(t.message || '')}</p>
                          <p class="text-xs text-gray-400 mt-2">${ar ? 'من' : 'From'}: ${esc(t.name || '')} · ${esc(t.email || '')} ${t.phone ? `· <a class="text-blue-600 font-bold" dir="ltr" href="tel:${esc(t.phone)}">${esc(t.phone)}</a>` : ''}</p>
                        </div>
                        <div class="flex flex-col gap-1 flex-shrink-0">
                          <button data-on-click="SupportUI.adminOpen('${esc(t.id)}')" class="text-xs px-3 py-1.5 bg-navy-800 text-white rounded-lg font-bold">${ar ? 'فتح والرد' : 'Open & reply'}</button>
                          <button data-on-click="SupportUI.remove('${esc(t.id)}')" class="text-xs px-3 py-1.5 bg-red-100 text-red-700 rounded-lg font-bold hover:bg-red-200">${ar ? 'حذف' : 'Delete'}</button>
                        </div>
                      </div>
                      <div id="supThread_${esc(t.id)}" class="mt-3 hidden"></div>
                    </div>`).join('')}</div>`}`;
            } catch (e) {
                container.innerHTML = `<p class="text-red-500 text-center py-8">${esc(e.message || 'Error')}</p>`;
            }
        },
        adminFilter(f) { if (this._adminBox) this.renderAdminTab(this._adminBox, f); },

        async adminOpen(id) {
            const ar = isAr(); const box = document.getElementById('supThread_' + id); if (!box) return;
            if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
            const t = (this._tickets || []).find(x => x.id === id); if (!t) return;
            box.classList.remove('hidden');
            box.innerHTML = '<div class="text-center py-4"><i class="fa-solid fa-circle-notch fa-spin text-gray-300"></i></div>';
            try {
                const msgs = await this._messages(id);
                box.innerHTML = `${this._thread(t, msgs)}
                  <textarea id="supReply_${esc(id)}" rows="3" maxlength="2000" class="form-input w-full mt-3" placeholder="${ar ? 'اكتب ردك للعميل…' : 'Write your reply…'}"></textarea>
                  <div class="flex gap-2 mt-2 flex-wrap">
                    <button data-on-click="SupportUI.adminReply('${esc(id)}')" class="text-xs px-4 py-2 bg-navy-800 text-white rounded-lg font-bold">${ar ? 'إرسال الرد' : 'Send reply'}</button>
                    <button data-on-click="SupportUI.setStatus('${esc(id)}','in_progress')" class="text-xs px-4 py-2 bg-amber-100 text-amber-800 rounded-lg font-bold">${ar ? 'قيد المتابعة' : 'Mark in progress'}</button>
                    <button data-on-click="SupportUI.setStatus('${esc(id)}','resolved')" class="text-xs px-4 py-2 bg-green-600 text-white rounded-lg font-bold">${ar ? 'تم الحل' : 'Mark resolved'}</button>
                  </div>`;
            } catch (e) { box.innerHTML = `<p class="text-red-500 text-sm">${esc(e.message || 'Error')}</p>`; }
        },

        async _notifyUser(t, title, message) {
            try {
                await window.db.collection(COLLECTIONS.NOTIFICATIONS).doc().set({
                    userId: t.userId, type: 'support_reply', title, message: String(message).slice(0, 160),
                    ticketId: t.id, read: false, createdAt: serverTimestamp(),
                });
            } catch (_) {}
        },
        async adminReply(id) {
            const ar = isAr(); const ta = document.getElementById('supReply_' + id); const text = ta && ta.value.trim().slice(0, 2000);
            const t = (this._tickets || []).find(x => x.id === id); if (!t || !text) { toast(ar ? 'اكتب الرد أولاً' : 'Write a reply first', 'warning'); return; }
            try {
                const ref = window.db.collection(this._col()).doc(id);
                await ref.collection('messages').doc().set({ from: 'admin', text, createdAt: serverTimestamp() });
                await ref.update({ status: 'answered', updatedAt: serverTimestamp(), lastAdminReplyAt: serverTimestamp() });
                await this._notifyUser(t, ar ? '💬 رد من الإدارة على شكواك' : '💬 Admin replied to your request', text);
                toast(ar ? 'تم إرسال الرد' : 'Reply sent', 'success');
                this.renderAdminTab(this._adminBox);
            } catch (e) { toast(e.message || 'Error', 'error'); }
        },
        async setStatus(id, status) {
            const ar = isAr(); const t = (this._tickets || []).find(x => x.id === id); if (!t) return;
            try {
                const patch = { status, updatedAt: serverTimestamp() };
                if (status === 'resolved') { patch.resolvedAt = serverTimestamp(); patch.resolvedBy = (window.AppState && AppState.currentUser && AppState.currentUser.uid) || ''; }
                await window.db.collection(this._col()).doc(id).update(patch);
                await this._notifyUser(t, status === 'resolved' ? (ar ? '✅ تم حل شكواك' : '✅ Your request was resolved') : (ar ? '🔎 شكواك قيد المتابعة' : '🔎 Your request is being handled'), t.subject || '');
                toast(ar ? 'تم التحديث' : 'Updated', 'success');
                this.renderAdminTab(this._adminBox);
            } catch (e) { toast(e.message || 'Error', 'error'); }
        },
        async resolve(id) { return this.setStatus(id, 'resolved'); },
        async remove(id) {
            if (!confirm(isAr() ? 'حذف الطلب؟' : 'Delete request?')) return;
            try {
                await window.db.collection(this._col()).doc(id).delete();
                document.getElementById('sup_' + id)?.remove();
                toast(isAr() ? 'تم الحذف' : 'Deleted', 'success');
            } catch (e) { toast(e.message, 'error'); }
        },

        // ───────────────────────── user side: «شكاواي» ─────────────────────────
        async myTickets() {
            const ar = isAr(); const user = window.AppState && AppState.currentUser;
            if (!user) { toast(ar ? 'سجّل دخولك الأول' : 'Please sign in first', 'warning'); if (typeof navigateTo === 'function') navigateTo('login'); return; }
            document.getElementById('supMineOverlay')?.remove();
            const ov = document.createElement('div'); ov.id = 'supMineOverlay';
            ov.className = 'fixed inset-0 bg-black/70 z-[99999] flex items-center justify-center p-4';
            ov.innerHTML = `<div class="bg-white rounded-3xl shadow-2xl w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto" dir="${ar ? 'rtl' : 'ltr'}">
                <div class="flex items-center justify-between gap-3 mb-4">
                  <h3 class="text-xl font-black text-gray-900"><i class="fa-solid fa-headset text-navy-600 me-2"></i>${ar ? 'شكاواي ومتابعتها' : 'My requests'}</h3>
                  <button id="supMineClose" aria-label="close" class="w-9 h-9 rounded-xl bg-gray-100 text-gray-600 hover:bg-gray-200"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div id="supMineBody"><div class="text-center py-8"><i class="fa-solid fa-circle-notch fa-spin text-gray-300"></i></div></div>
                <button id="supMineNew" class="btn-primary w-full py-3 mt-4">${ar ? 'تقديم شكوى جديدة' : 'New request'}</button>
              </div>`;
            document.body.appendChild(ov);
            ov.querySelector('#supMineClose').onclick = () => ov.remove();
            ov.addEventListener('click', e => { if (e.target === ov) ov.remove(); });
            ov.querySelector('#supMineNew').onclick = () => { ov.remove(); this.open(); };
            const body = ov.querySelector('#supMineBody');
            try {
                const snap = await window.db.collection(this._col()).where('userId', '==', user.uid).limit(50).get();
                const items = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => this._ms(b.createdAt) - this._ms(a.createdAt));
                this._mine = items;
                body.innerHTML = items.length === 0
                    ? `<p class="text-center text-gray-400 py-8">${ar ? 'مفيش شكاوى لحد دلوقتي' : 'No requests yet'}</p>`
                    : `<div class="space-y-2">${items.map(t => `<button data-on-click="SupportUI.mineOpen('${esc(t.id)}')" class="w-full text-start p-3 rounded-xl border border-gray-100 hover:bg-gray-50">
                        <div class="flex items-center gap-2 mb-1"><span class="text-xs font-bold px-2 py-0.5 rounded-lg ${this._statusCls(t.status)}">${esc(this._statusLabel(t.status))}</span><span class="text-xs text-gray-400">${esc(this._fmt(t.createdAt))}</span></div>
                        <p class="font-bold text-gray-900 text-sm">${esc(t.subject || '-')}</p></button>`).join('')}</div><div id="supMineThread" class="mt-3"></div>`;
            } catch (e) { body.innerHTML = `<p class="text-red-500 text-sm">${esc(e.message || 'Error')}</p>`; }
        },
        async mineOpen(id) {
            const ar = isAr(); const box = document.getElementById('supMineThread'); const t = (this._mine || []).find(x => x.id === id); if (!box || !t) return;
            box.innerHTML = '<div class="text-center py-4"><i class="fa-solid fa-circle-notch fa-spin text-gray-300"></i></div>';
            try {
                const msgs = await this._messages(id);
                box.innerHTML = `<h4 class="font-black text-gray-900 mb-2">${esc(t.subject || '')}</h4>${this._thread(t, msgs)}
                  ${t.status === 'resolved' ? `<p class="text-xs text-green-700 mt-3">${ar ? 'تم حل الطلب. لو لسه عندك مشكلة اكتب رد وهيتفتح تاني.' : 'Resolved. Reply to reopen.'}</p>` : ''}
                  <textarea id="supMineReply" rows="3" maxlength="2000" class="form-input w-full mt-3" placeholder="${ar ? 'اكتب ردك…' : 'Write a reply…'}"></textarea>
                  <button data-on-click="SupportUI.mineReply('${esc(id)}')" class="btn-primary w-full py-2.5 mt-2 text-sm">${ar ? 'إرسال' : 'Send'}</button>`;
            } catch (e) { box.innerHTML = `<p class="text-red-500 text-sm">${esc(e.message || 'Error')}</p>`; }
        },
        async mineReply(id) {
            const ar = isAr(); const ta = document.getElementById('supMineReply'); const text = ta && ta.value.trim().slice(0, 2000);
            if (!text) { toast(ar ? 'اكتب الرد أولاً' : 'Write a reply first', 'warning'); return; }
            try {
                const ref = window.db.collection(this._col()).doc(id);
                await ref.collection('messages').doc().set({ from: 'user', text, createdAt: serverTimestamp() });
                await ref.update({ status: 'new', lastUserReplyAt: serverTimestamp(), updatedAt: serverTimestamp() });
                try { if (typeof window.secureApiCall === 'function') window.secureApiCall('/api/support-notify', 'notify', { ticketId: id, kind: 'reply' }).catch(function () {}); } catch (_) {}
                toast(ar ? 'تم إرسال ردك للإدارة' : 'Reply sent', 'success');
                const t = (this._mine || []).find(x => x.id === id); if (t) t.status = 'new';
                this.mineOpen(id);
            } catch (e) { toast(e.message || 'Error', 'error'); }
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
