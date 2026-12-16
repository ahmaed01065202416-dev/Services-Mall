/**
 * js/pay-dues.js — public page behind a merchant's secret pay link / QR (pay-dues.html?t=TOKEN).
 * It never sends an amount: the server reads the merchant's CURRENT debt and opens the payment. textContent only (strict CSP).
 */
(function () {
    'use strict';
    var box = document.getElementById('pdBox');
    var token = new URLSearchParams(location.search).get('t') || '';
    function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
    function show() { box.replaceChildren.apply(box, arguments); }
    function msg(cls, text) { show(el('div', 'dues-alert ' + cls, text)); }
    var money = function (n) { return (Number(n) || 0).toLocaleString('ar-EG', { maximumFractionDigits: 2 }) + ' جنيه'; };

    if (!/^[A-Za-z0-9_-]{24,64}$/.test(token)) { msg('bad', 'الرابط ده غير صالح. اطلب رابط جديد من الإدارة أو من صفحة «المستحقات» في حسابك.'); return; }
    fetch('/api/dues-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token }) })
        .then(function (r) { return r.json().then(function (j) { return { s: r.status, j: j }; }); })
        .then(function (x) {
            var j = x.j || {};
            if (x.s !== 200 || !j.ok) { msg('bad', j.error || 'تعذّر فتح الدفع دلوقتي. جرّب بعد شوية.'); return; }
            var name = j.sellerName || 'المتجر';
            if (j.clear) { msg('ok', 'مفيش مستحقات على «' + name + '» دلوقتي. شكراً لك ✅'); return; }
            var btn = el('button', 'dues-btn green', 'ادفع ' + money(j.owed) + ' دلوقتي');
            btn.type = 'button';
            btn.addEventListener('click', function () { if (typeof j.url === 'string' && j.url.indexOf('https://') === 0) window.location.href = j.url; });
            var kids = [
                el('h3', null, 'مستحقات متجر «' + name + '»'),
                el('p', 'dues-sub', 'المبلغ المستحق: ' + money(j.owed)),
                el('p', 'dues-sub', 'هتتحول لصفحة الدفع. حوّل المبلغ المكتوب هناك بالظبط (فيه قروش بتعرّف دفعتك). أول ما التحويل يتأكد المتجر بيشتغل تاني تلقائياً.'),
            ];
            if (j.phoneOnline === false) kids.push(el('div', 'dues-alert info', 'تنبيه: التأكيد التلقائي متوقف مؤقتاً، فممكن التأكيد يتأخر لحد ما الإدارة تراجع.'));
            kids.push(btn);
            show.apply(null, kids);
        })
        .catch(function () { msg('bad', 'تعذّر الاتصال. تأكد من الإنترنت وحاول تاني.'); });
})();
