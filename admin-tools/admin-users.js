/* admin-tools/admin-users.js — «ملفات المستخدمين»: per-user activity overview, ADMIN ONLY.
 * Served only through /api/admin-tool (after the server verified the admin); data comes from POST /api/admin-users, which
 * re-verifies the admin, returns an allow-listed summary (no messages / KYC / phone / bank data) and logs every profile view.
 * No inline handlers (strict CSP): everything is wired with addEventListener, and every dynamic value goes through esc().
 */
(function () {
    'use strict';
    var isAr = function () { return !(window.AppState && AppState.language === 'en'); };
    var T = function (ar, en) { return isAr() ? ar : en; };
    var esc = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
    var money = function (n) { n = Number(n) || 0; return n.toLocaleString(isAr() ? 'ar-EG' : 'en-US', { maximumFractionDigits: 2 }) + ' ' + T('ج.م', 'EGP'); };
    var num = function (n) { return (Number(n) || 0).toLocaleString(isAr() ? 'ar-EG' : 'en-US'); };
    var date = function (iso) { if (!iso) return '—'; var d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleDateString(isAr() ? 'ar-EG' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric' }); };
    var STATUS = { pending: ['قيد الانتظار', 'Pending'], accepted: ['مقبول', 'Accepted'], in_progress: ['جاري التنفيذ', 'In progress'], delivered: ['تم التسليم', 'Delivered'], completed: ['مكتمل', 'Completed'], cancelled: ['ملغي', 'Cancelled'], disputed: ['نزاع', 'Disputed'], active: ['نشط', 'Active'], paused: ['موقوف', 'Paused'] };
    var status = function (s) { var m = STATUS[s]; return m ? T(m[0], m[1]) : esc(s || '—'); };
    var KIND = { service: ['خدمة', 'Service'], product: ['منتج', 'Product'] };
    var kind = function (k) { var m = KIND[k]; return m ? T(m[0], m[1]) : esc(k || ''); };

    function api(body) {
        if (!window.auth || !window.auth.currentUser) return Promise.reject(new Error('no session'));
        return window.auth.currentUser.getIdToken().then(function (tok) {
            return fetch('/api/admin-users', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify(body) });
        }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j && j.error || ('HTTP ' + r.status)); return j; }); });
    }

    var kpi = function (icon, label, value, sub) {
        return '<div class="bg-white rounded-2xl border border-gray-100 p-4"><div class="text-xs text-gray-500 mb-1"><i class="fa-solid ' + icon + ' ms-1"></i>' + esc(label) + '</div>' +
            '<div class="text-xl font-black text-gray-900">' + value + '</div>' + (sub ? '<div class="text-xs text-gray-400 mt-0.5">' + sub + '</div>' : '') + '</div>';
    };
    var chips = function (arr) { return (arr || []).map(function (x) { return '<span class="inline-block bg-gray-100 text-gray-700 text-xs rounded-full px-2.5 py-1 me-1 mb-1">' + esc(x.name) + ' · ' + num(x.count) + '</span>'; }).join('') || '<span class="text-xs text-gray-400">—</span>'; };
    var box = function (title, inner) { return '<div class="bg-white rounded-2xl border border-gray-100 p-4 mb-3"><h4 class="font-black text-gray-900 mb-3">' + title + '</h4>' + inner + '</div>'; };
    var empty = '<p class="text-sm text-gray-400">' + '—' + '</p>';

    function ordersTable(rows, who) {
        if (!rows || !rows.length) return empty;
        return '<div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr class="text-xs text-gray-500 text-start"><th class="py-1 text-start">' + T('الطلب', 'Item') + '</th><th class="text-start">' + (who === 'buyer' ? T('المشتري', 'Buyer') : T('البائع', 'Seller')) + '</th><th class="text-start">' + T('السعر', 'Price') + '</th><th class="text-start">' + T('الحالة', 'Status') + '</th><th class="text-start">' + T('التاريخ', 'Date') + '</th></tr></thead><tbody>' +
            rows.map(function (o) { return '<tr class="border-t border-gray-50"><td class="py-1.5 font-bold">' + esc(o.title || '—') + '</td><td>' + esc(o[who] || '—') + '</td><td>' + money(o.price) + '</td><td>' + status(o.status) + '</td><td class="text-gray-400">' + date(o.at) + '</td></tr>'; }).join('') + '</tbody></table></div>';
    }

    function profileHtml(p) {
        var u = p.user, s = p.selling, b = p.buying, r = p.risk, L = s.listings;
        var head = '<div class="flex items-center gap-3 mb-4"><img class="w-14 h-14 rounded-2xl object-cover bg-gray-100" alt="" src="' + esc(window.safeUrl ? (window.safeUrl(u.avatar) || '') : '') + '">' +
            '<div class="min-w-0 flex-1"><p class="font-black text-lg text-gray-900 truncate">' + esc(u.name || '—') + (u.blocked ? ' <span class="text-xs bg-red-100 text-red-700 rounded-full px-2 py-0.5">' + T('محظور', 'Blocked') + '</span>' : '') + '</p>' +
            '<p class="text-xs text-gray-500">' + esc(u.email) + ' · <b>' + esc(u.role) + '</b> · ' + T('انضم', 'Joined') + ' ' + date(u.createdAt) + '</p><p class="text-[11px] text-gray-300 select-all">' + esc(u.uid) + '</p></div>' +
            '<button type="button" data-au-back class="px-3 py-2 bg-gray-100 hover:bg-gray-200 rounded-xl text-xs font-bold">' + T('رجوع للبحث', 'Back to search') + '</button></div>';
        var grid = '<div class="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">' +
            kpi('fa-store', T('المتاجر', 'Stores'), num(p.stores.count)) +
            kpi('fa-layer-group', T('العروض', 'Listings'), num(L.count), T('نشط: ', 'Active: ') + num(L.active) + (L.truncated ? ' +' : '')) +
            kpi('fa-sack-dollar', T('مبيعاته (مكتملة)', 'Sales (completed)'), money(s.completedValue), num(s.completed) + ' / ' + num(s.orders) + ' ' + T('طلب', 'orders')) +
            kpi('fa-bag-shopping', T('مشترياته', 'Purchases'), money(b.orderValue), num(b.orders) + ' ' + T('طلب', 'orders') + ' · ' + num(b.completed) + ' ' + T('مكتمل', 'done')) +
            kpi('fa-scale-balanced', T('نزاعات', 'Disputes'), num(r.disputesAsBuyer + r.disputesAsSeller), T('كمشتري ', 'as buyer ') + num(r.disputesAsBuyer) + T(' · كبائع ', ' · as seller ') + num(r.disputesAsSeller)) +
            kpi('fa-percent', T('عمولة مستحقة', 'Commission owed'), money(r.duesOwed)) +
            kpi('fa-wallet', T('رصيد المحفظة', 'Wallet balance'), money(r.walletBalance)) +
            kpi('fa-shield-halved', T('حالة البيع', 'Seller status'), r.sellerBlocked ? '<span class="text-red-600">' + T('موقوف', 'Blocked') + '</span>' : '<span class="text-emerald-600">' + T('سليم', 'OK') + '</span>') + '</div>';
        var stores = box(T('المتاجر', 'Stores'), p.stores.items.length ? p.stores.items.map(function (x) { return '<div class="flex items-center justify-between py-1.5 border-t first:border-0 border-gray-50"><span class="font-bold">' + esc(x.name || '—') + '</span><span class="text-xs text-gray-500">' + status(x.status) + ' · ' + num(x.listings) + ' ' + T('عرض', 'listings') + '</span></div>'; }).join('') : empty);
        var sells = box(T('بيبيع إيه', 'What they sell'), '<div class="mb-2">' + chips(L.byType.map(function (x) { return { name: kind(x.name), count: x.count }; })) + chips(L.byCategory) + '</div>' +
            (L.top.length ? '<div class="overflow-x-auto"><table class="w-full text-sm"><tbody>' + L.top.map(function (x) { return '<tr class="border-t border-gray-50"><td class="py-1.5 font-bold">' + esc(x.title || '—') + (x.active ? '' : ' <span class="text-xs text-gray-400">(' + T('غير نشط', 'inactive') + ')</span>') + '</td><td>' + kind(x.type) + '</td><td>' + money(x.price) + '</td><td class="text-gray-400">' + num(x.views) + ' ' + T('مشاهدة', 'views') + '</td></tr>'; }).join('') + '</tbody></table></div>' : empty));
        var recentSales = box(T('آخر المبيعات', 'Recent sales'), ordersTable(s.recent, 'buyer'));
        var recentBuys = box(T('اشترى إيه', 'What they bought'), ordersTable(b.recent, 'seller'));
        var tl = box(T('آخر النشاط', 'Latest activity'), p.timeline.length ? p.timeline.map(function (e) { return '<div class="flex items-center gap-2 py-1 text-sm border-t first:border-0 border-gray-50"><span class="text-xs rounded-full px-2 py-0.5 ' + (e.dir === 'sold' ? 'bg-emerald-100 text-emerald-700' : 'bg-sky-100 text-sky-700') + '">' + (e.dir === 'sold' ? T('باع', 'Sold') : T('اشترى', 'Bought')) + '</span><span class="flex-1 truncate">' + esc(e.title || '—') + '</span><span class="text-gray-500">' + money(e.price) + '</span><span class="text-xs text-gray-400">' + date(e.at) + '</span></div>'; }).join('') : empty);
        var note = '<p class="text-[11px] text-gray-400 mt-2"><i class="fa-solid fa-eye ms-1"></i>' + T('فتح الملف ده اتسجّل في سجل الأدمن. مفيش رسائل ولا مستندات هوية ولا بيانات بنكية بتظهر هنا.', 'Opening this profile was logged. No messages, ID documents or bank data are shown here.') + '</p>';
        return head + grid + stores + sells + recentSales + recentBuys + tl + note;
    }

    function open(uid, container) {
        container = container || document.getElementById('adminTabContent'); if (!container) return Promise.resolve();
        container.innerHTML = '<div class="text-center py-8"><i class="fa-solid fa-spinner fa-spin text-navy-500 text-2xl"></i></div>';
        return api({ action: 'profile', uid: uid }).then(function (p) {
            container.innerHTML = '<div id="au-profile">' + profileHtml(p) + '</div>';
            var back = container.querySelector('[data-au-back]'); if (back) back.addEventListener('click', function () { render(container); });
        }).catch(function (e) { container.innerHTML = '<p class="text-red-600 text-sm p-4">' + esc(T('تعذّر فتح الملف: ', 'Could not open the profile: ') + (e && e.message || '')) + '</p>'; });
    }

    function render(container) {
        container = container || document.getElementById('adminTabContent'); if (!container) return;
        container.innerHTML = '<div class="mb-4"><h3 class="font-black text-gray-900 mb-1">' + T('ملفات المستخدمين', 'User profiles') + '</h3><p class="text-xs text-gray-500">' + T('ابحث بالاسم أو الإيميل أو الـ UID، وافتح ملف النشاط الكامل (متاجر · مبيعات · مشتريات · مخاطر).', 'Search by name, e-mail or UID to open the full activity profile.') + '</p></div>' +
            '<div class="flex gap-2 mb-3"><input id="au-q" type="search" autocomplete="off" maxlength="60" class="flex-1 border border-gray-200 rounded-xl px-3 py-2 text-sm" placeholder="' + esc(T('اسم / إيميل / UID', 'Name / e-mail / UID')) + '">' +
            '<button type="button" id="au-go" class="px-4 py-2 bg-navy-600 hover:bg-navy-700 text-white rounded-xl text-sm font-bold">' + T('بحث', 'Search') + '</button></div><div id="au-res"></div>';
        var q = container.querySelector('#au-q'), res = container.querySelector('#au-res');
        function go() {
            var v = q.value.trim(); if (v.length < 2) { res.innerHTML = '<p class="text-xs text-gray-400">' + T('اكتب حرفين على الأقل', 'Type at least 2 characters') + '</p>'; return; }
            res.innerHTML = '<div class="text-center py-4"><i class="fa-solid fa-spinner fa-spin text-navy-500"></i></div>';
            api({ action: 'search', q: v }).then(function (j) {
                if (!j.users.length) { res.innerHTML = '<p class="text-sm text-gray-400 py-3">' + T('مفيش نتايج', 'No results') + '</p>'; return; }
                res.innerHTML = j.users.map(function (u) { return '<div class="flex items-center gap-3 p-3 bg-gray-50 rounded-xl mb-2"><div class="min-w-0 flex-1"><p class="font-bold text-gray-900 truncate">' + esc(u.name || '—') + '</p><p class="text-xs text-gray-400 truncate">' + esc(u.email) + ' · ' + esc(u.role) + ' · ' + date(u.createdAt) + '</p></div><button type="button" data-uid="' + esc(u.uid) + '" class="px-3 py-1.5 bg-white border border-gray-200 hover:bg-gray-100 rounded-lg text-xs font-bold">' + T('فتح الملف', 'Open profile') + '</button></div>'; }).join('');
                res.querySelectorAll('[data-uid]').forEach(function (btn) { btn.addEventListener('click', function () { open(btn.getAttribute('data-uid'), container); }); });
            }).catch(function (e) { res.innerHTML = '<p class="text-red-600 text-sm">' + esc(e && e.message || 'error') + '</p>'; });
        }
        container.querySelector('#au-go').addEventListener('click', go);
        q.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); go(); } });
        q.focus();
    }

    window.AdminUsers = { render: render, open: open };
})();
