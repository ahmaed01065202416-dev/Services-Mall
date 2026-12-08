/**
 * js/sell.js — behaviour of the public /sell/ page (external file: the CSP blocks inline scripts).
 *  1) keeps the visitor's ?ref=<uid> so the existing referral attribution (js/auth.js → users.referredBy) still works
 *     after the jump from /sell/ to the app's register page;
 *  2) shows the launch offer, the REAL commission and the payment mode from /api/launch-offer (nothing hardcoded).
 */
(function () {
    'use strict';
    var ref = '';
    try {
        var p = new URLSearchParams(location.search).get('ref');
        if (p && /^[A-Za-z0-9_-]{6,128}$/.test(p)) ref = p;
    } catch (_) { /* old browser: no referral, the page still works */ }

    var href = '/' + (ref ? '?ref=' + encodeURIComponent(ref) : '') + '#register';
    Array.prototype.forEach.call(document.querySelectorAll('a[data-cta]'), function (a) { a.setAttribute('href', href); });

    function money(c) {
        if (!c) return '';
        return c.mode === 'fixed' ? c.value + ' جنيه' : c.value + '%';
    }
    function setText(id, t) { var el = document.getElementById(id); if (el) el.textContent = t; }

    fetch('/api/launch-offer').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (!j || !j.success) return;
        if (j.commission && j.commission.products && j.commission.services) {
            var a = money(j.commission.products), b = money(j.commission.services);
            setText('commText', a === b ? 'عمولة المنصة ' + a + ' من قيمة كل طلب، وتظهر لك في لوحة المستحقات.'
                : 'عمولة المنصة ' + a + ' على المنتجات و' + b + ' على الخدمات من قيمة كل طلب، وتظهر لك في لوحة المستحقات.');
        }
        if (j.online) setText('payNote', 'تُدفع قيمة الطلبات حسب وسائل الدفع المتاحة على المنصة وقت الطلب.');
        if (j.offer && j.offer.active) {
            var d = new Date(j.offer.until + 'T12:00:00Z');
            var when = isNaN(d.getTime()) ? j.offer.until : d.toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
            setText('offerTitle', 'عرض الإطلاق: بدون عمولة');
            setText('offerText', 'كل الطلبات حتى ' + when + ' بدون أي عمولة. سجّل الآن واستفد من العرض.');
            var el = document.getElementById('offerBanner');
            if (el) el.style.display = '';
        }
    }).catch(function () { /* offline / API down: the static page is complete without it */ });
})();
