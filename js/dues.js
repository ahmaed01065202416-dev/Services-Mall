/**
 * js/dues.js — direct-sale commission ("dues"): seller page, admin console, buyer payment info.
 * Server: /api/dues (functions/api/dues.js). Page: #dues. No inline handlers (strict CSP) — addEventListener only.
 */
(function () {
    'use strict';
    var API = '/api/dues';
    var esc = function (v) { return window.escapeHtml ? window.escapeHtml(v) : String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
    // ── language: the seller / buyer pages follow AppState.language ('en' → English). The admin console stays Arabic. ──
    function isEn() { return !!(window.AppState && window.AppState.language === 'en'); }
    function T(ar, en) { return isEn() ? en : ar; }
    var money = function (n) { return isEn() ? (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' EGP' : (Number(n) || 0).toLocaleString('ar-EG', { maximumFractionDigits: 2 }) + ' جنيه'; };
    var dateAr = function (ms) { return ms ? new Date(ms).toLocaleString(isEn() ? 'en-GB' : 'ar-EG', { dateStyle: 'medium', timeStyle: 'short' }) : '—'; };
    // exact text (trimmed) → English. Used by localize() on the rendered DOM and by toast(); only the seller / buyer side is listed.
    var EN = {
        'فوري': 'Fawry', 'فودافون كاش': 'Vodafone Cash', 'إنستا باي': 'InstaPay', 'تحويل بنكي': 'Bank transfer', 'حساب بنكي': 'Bank account',
        '12 إلى 24 ساعة أو أقل': '12 to 24 hours or less',
        '✅ تم تسجيل طلبك': '✅ Your order is placed', 'مشترياتي': 'My purchases', 'إغلاق': 'Close',
        'تعذّر عرض بيانات الدفع': 'Could not load the payment details', 'ارفع صورة': 'Please upload an image', 'تعذّر قراءة الصورة': 'Could not read the image',
        'الصورة غير صالحة': 'The image is not valid', 'الصورة كبيرة — صوّرها بجودة أقل': 'The image is too large — retake it at a lower quality',
        '✅ مفيش مستحقات عليك دلوقتي.': '✅ You have no outstanding dues right now.',
        'المستحق للمنصة الآن': 'Currently owed to the platform', 'حد الإيقاف': 'Hold limit', 'إجمالي مبيعاتك المسجلة': 'Your total recorded sales',
        'إجمالي ما دفعته للمنصة': 'Total you paid the platform', 'عدد الطلبات': 'Number of orders', 'نسبة عمولة المنصة': 'Platform commission rate',
        '💳 سداد المستحقات': '💳 Pay your dues', 'طرق السداد لسه ماتفعلتش من الإدارة — جرّب بعد شوية.': 'Payment methods have not been enabled by the admin yet — try again shortly.',
        'المبلغ اللي حوّلته': 'Amount you transferred', 'طريقة الدفع': 'Payment method', 'رقم العملية / ملاحظة (اختياري)': 'Transaction no. / note (optional)',
        'رقم العملية (اختياري)': 'Transaction no. (optional)', 'صورة إثبات الدفع': 'Proof of payment (image)', 'إرسال الإثبات': 'Submit proof',
        '📲 طريقة استلام الدفع من عملائك': '📲 How you receive payment from customers',
        'بتظهر للمشتري بعد ما يطلب منك. الدفع بيتم مباشرة بينكم، وانت اللي بتحدد الطريقة.': 'Shown to the buyer after they order from you. Payment happens directly between you and the buyer — you choose the method.',
        'نقدي للمندوب / شركة الشحن عند الاستلام (للمنتجات)': 'Cash to the courier / shipping company on delivery (products)',
        'نقدي لي مباشرة عند التنفيذ أو التسليم (للخدمات)': 'Cash to me directly at execution or hand-over (services)',
        'طريقة دفع تانية بصياغتك (اختياري) — مثال: «العربون 50٪ وباقي المبلغ عند التسليم»': 'Another payment method in your own words (optional) — e.g. “50% deposit, the rest on delivery”',
        'أرقام الدفع الإلكتروني (اختيارية — سيبها فاضية لو بتستلم كاش بس):': 'Electronic payment numbers (optional — leave empty if you only accept cash):',
        'ملاحظة للمشتري': 'Note for the buyer',
        'أوافق على نظام الضامن (بيظهر بس لو المنصة مفعّلاه، ومش بيظهر لو بتستلم كاش)': 'I agree to the escrow system (shown only when the platform enables it, and not shown if you take cash only)',
        'حفظ': 'Save', 'آخر الطلبات والعمولة': 'Latest orders & commission', 'الطلب': 'Order', 'القيمة': 'Value', 'العمولة': 'Commission', 'التاريخ': 'Date',
        'محجوب': 'Held', 'لسه مفيش طلبات.': 'No orders yet.', 'إثباتات الدفع السابقة': 'Previous payment proofs', 'المبلغ': 'Amount', 'الطريقة': 'Method', 'الحالة': 'Status',
        'قيد المراجعة': 'Under review', 'تمت الموافقة': 'Approved', 'مرفوض': 'Rejected', 'لسه ماحصلش.': 'None yet.',
        'تعذّر الإرسال': 'Could not submit', 'تم الحفظ': 'Saved', 'طرق الدفع لسه ماتفعلتش من الإدارة': 'Payment methods have not been enabled by the admin yet',
        'تعذّر تحميل الباقة': 'Could not load the plan', 'سجّل دخولك الأول.': 'Please sign in first.', 'جاري التحميل…': 'Loading…',
        '💰 المستحقات والعمولة': '💰 Dues & commission', 'عمولة المنصة على طلباتك وسداد المستحقات.': 'Platform commission on your orders and paying your dues.',
        'لوحة الإدارة: المستحقات، إثباتات الدفع، والإعدادات.': 'Admin console: dues, payment proofs and settings.'
    };
    function trEn(t) { var k = String(t == null ? '' : t).trim(); return EN[k] || null; }
    // translate the rendered DOM (text nodes + placeholder/title/aria-label/alt) — only exact dictionary matches change
    function localize(root) {
        if (!isEn() || !root) return root;
        var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), n, nodes = [];
        while ((n = w.nextNode())) nodes.push(n);
        nodes.forEach(function (x) { var t = x.nodeValue, k = t.trim(), r = k && EN[k]; if (r) x.nodeValue = t.replace(k, r); });
        var els = root.querySelectorAll ? root.querySelectorAll('[placeholder],[title],[aria-label],[alt]') : [];
        Array.prototype.forEach.call(els, function (e) { ['placeholder', 'title', 'aria-label', 'alt'].forEach(function (a) { var v = e.getAttribute(a), r = v && EN[v.trim()]; if (r) e.setAttribute(a, r); }); });
        return root;
    }
    function rv(t) { return isEn() ? (EN[String(t || '').trim()] || t) : t; }   // «review time» text written by the admin
    var METHOD_KEYS = ['fawry', 'vodafone', 'instapay', 'bank'];
    var METHOD_LABELS = { fawry: 'فوري', vodafone: 'فودافون كاش', instapay: 'إنستا باي', bank: 'تحويل بنكي' };
    var DEFAULT_CFG = { DUES_ENABLED: true, ONLINE_PAYMENT_VISIBLE: false, ESCROW_BADGE_VISIBLE: false, LAUNCH_FREE_UNTIL: '', LIMIT: 100,
        COMMISSION: { products: { mode: 'percent', value: 5 }, services: { mode: 'percent', value: 5 } }, REVIEW_HOURS_TEXT: '12 إلى 24 ساعة أو أقل' };

    function call(action, data) { return window.secureApiCall(API, action, data || {}); }
    function toast(msg, type) { if (isEn()) msg = trEn(msg) || msg; if (window.showToast) window.showToast(msg, type || 'info'); }
    function isAdmin() { var u = window.AppState && window.AppState.currentUser; return !!(u && u.role === 'admin'); }
    function el(html) { var d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild; }

    // ── public flags (settings/duesConfig is world-readable) ────────────────────────────────────────────
    var cfgPromise = null;
    function loadCfg(force) {
        if (cfgPromise && !force) return cfgPromise;
        if (!window.db) return Promise.resolve(window.DUES_CFG || Object.assign({}, DEFAULT_CFG));   // Firebase not ready yet: don't cache defaults
        cfgPromise = window.db.collection('settings').doc('duesConfig').get()
            .then(function (s) { return Object.assign({}, DEFAULT_CFG, s.exists ? s.data() : {}); })
            .catch(function () { return Object.assign({}, DEFAULT_CFG); })
            .then(function (c) {
                window.DUES_CFG = c;
                var root = document.documentElement;
                root.classList.toggle('pay-online-hidden', !!c.DUES_ENABLED && !c.ONLINE_PAYMENT_VISIBLE);   // dues system off ⇒ the site works exactly as before
                return c;
            });
        return cfgPromise;
    }

    // ── buyer side: right after an order document is created ────────────────────────────────────────────
    // Returns { mode: 'direct'|'online', held: bool }. Never throws: on any failure the caller keeps the old behaviour.
    var payCache = {};
    function afterOrderCreated(orderId) {
        return call('registerOrder', { orderId: orderId }).then(function (r) {
            if (r && r.payInfo) payCache[orderId] = r.payInfo;
            return r;
        }).catch(function (e) {
            console.warn('[Dues] registerOrder failed:', e && e.message);
            return { mode: 'online', held: false, failed: true };
        });
    }

    function overlay(inner) {
        var m = el('<div class="dues-modal"><div>' + inner + '</div></div>');
        m.addEventListener('click', function (e) { if (e.target === m) m.remove(); });
        localize(m);
        document.body.appendChild(m);
        return m;
    }

    // Shown to the buyer instead of the payment page. The wording follows what the owner actually set up:
    //   cash to the courier / shipping company · cash to the provider in person · electronic numbers · nothing yet,
    // and follows WHO sells (merchant for products, service provider for services).
    function showCashModal(orderId, held, knownInfo) {
        var info0 = knownInfo && knownInfo.kind ? knownInfo : null;
        return (info0 ? Promise.resolve({ info: info0 }) : (payCache[orderId] && payCache[orderId].kind ? Promise.resolve({ info: payCache[orderId] }) : call('orderPayInfo', { orderId: orderId }))).then(function (r) {
            var info = r.info || {}, isProd = info.kind === 'product';
            var who = isProd ? 'التاجر' : 'مقدم الخدمة', whoEn = isProd ? 'the merchant' : 'the service provider';
            var lines = '';
            [['vodafone', T('فودافون كاش', 'Vodafone Cash')], ['instapay', T('إنستا باي', 'InstaPay')], ['fawry', T('فوري', 'Fawry')], ['bank', T('حساب بنكي', 'Bank account')]].forEach(function (p) {
                if (info[p[0]]) lines += '<div class="dues-pay-line"><span>' + p[1] + '</span><b>' + esc(info[p[0]]) + '</b></div>';
            });
            var cash = !!(info.cashDelivery || info.cashInPerson);
            var intro, body = '';
            if (cash) {
                intro = info.cashDelivery
                    ? T('الدفع <b>نقدي للمندوب أو شركة الشحن</b> عند استلام طلبك — مش مطلوب منك تدفع أي حاجة دلوقتي.', 'Payment is <b>cash to the courier or shipping company</b> when your order arrives — you don\'t need to pay anything now.')
                    : T('الدفع <b>نقدي ل' + who + ' مباشرة</b> عند التنفيذ أو الاستلام — مش مطلوب منك تدفع أي حاجة دلوقتي.', 'Payment is <b>cash to ' + whoEn + ' directly</b> at delivery or hand-over — you don\'t need to pay anything now.');
                if (info.cashDelivery && info.cashInPerson) intro = T('الدفع <b>نقدي</b> للمندوب أو شركة الشحن عند الاستلام، أو ل' + who + ' مباشرة حسب طريقة التسليم.', 'Payment is <b>cash</b> to the courier or shipping company on delivery, or to ' + whoEn + ' directly, depending on how it is delivered.');
                if (lines) body = '<p class="d-text d-gap">' + T('ولو حابب تدفع مقدماً، تقدر تحوّل على:', 'Or, if you prefer to pay in advance, you can transfer to:') + '</p>' + lines;
            } else if (lines) {
                intro = T('الدفع بيتم مباشرة مع ' + who + ' (مش من خلال الموقع). حوّل على أي رقم من دول وبعدين تابع الطلب من المحادثة:', 'Payment is made directly with ' + whoEn + ' (not through the site). Transfer to any of these numbers, then follow your order from the chat:');
                body = lines;
            } else {
                intro = T('طلبك وصل ل' + who + '. هو اللي هيحدد معاك طريقة الدفع — تابعه من المحادثة.', 'Your order has reached ' + whoEn + '. They will tell you how to pay — follow up in the chat.');
            }
            if (info.cashText) body += '<p class="d-text d-gap"><b>' + T('طريقة الدفع عند ' + who + ':', 'How to pay ' + whoEn + ':') + '</b> ' + esc(info.cashText) + '</p>';
            if (info.note) body += '<p class="d-text d-gap">' + esc(info.note) + '</p>';
            var trust;
            if (cash) trust = '<span>💵</span><span>' + T('ماتدفعش أي مبلغ مقدماً قبل ما تستلم وتتأكد من الطلب. وادفع فقط للمندوب أو لـ' + who + ' اللي اتعرّفت عليه من الطلب.', 'Do not pay anything in advance before you receive and check your order. Pay only the courier or ' + whoEn + ' you met through the order.') + '</span>';
            else if (info.escrowActive) trust = '<span>🛡️</span><span>' + T('الدفع الآمن (الضامن) مفعّل لـ' + who + ' ده. اتأكد من الاسم قبل أي تحويل.', 'Safe payment (escrow) is enabled for ' + whoEn + '. Check the name before any transfer.') + '</span>';
            else trust = '<span>🛡️</span><span>' + T('المنصة تحققت من هوية ' + who + ' وبياناته. ومع ذلك اتأكد من الاسم قبل أي تحويل' + (lines ? '، وماتدفعش خارج الأرقام المعروضة هنا' : '') + '.', 'The platform has verified the identity and details of ' + whoEn + '. Still, check the name before any transfer' + (lines ? ', and do not pay outside the numbers shown here' : '') + '.') + '</span>';
            var m = overlay('<h3>✅ تم تسجيل طلبك</h3><p class="d-text">' + intro + '</p>' + body +
                '<div class="dues-trust">' + trust + '</div>' +
                '<div class="dues-actions"><button class="dues-btn" data-go="orders">مشترياتي</button><button class="dues-btn gray" data-close="1">إغلاق</button></div>');
            m.querySelector('[data-go]').addEventListener('click', function () { m.remove(); window.navigateTo('orders'); });
            m.querySelector('[data-close]').addEventListener('click', function () { m.remove(); });
        }).catch(function (e) { toast(e.message || 'تعذّر عرض بيانات الدفع', 'error'); window.navigateTo('orders'); });
    }

    // ═════════════ the payment PAGE (advance / deposit) ═══════════════════════════════════════════════════
    // Shown to the buyer when the owner collects the money in advance or as a deposit: product + seller details, the amount, the
    // payment numbers (copy buttons) and the proof screenshot upload. Cash-on-delivery owners never see this page: the order is simply sent.
    // Entry point for EVERY place that shows payment details (after ordering, «طلباتي», the order page).
    //   opts.after = 'chat' → «continue» opens the order chat (request-first services)
    function showDirectPay(orderId, held, knownInfo, opts) {
        opts = opts || {};
        // fast path: the order answer already told us this owner takes cash → no extra request
        if (knownInfo && knownInfo.kind && knownInfo.needsPayment === false) return showCashModal(orderId, held, knownInfo);
        return call('orderPayPage', { orderId: orderId }).then(function (r) {
            if (r && r.info && r.info.needsPayment && r.isBuyer) return renderPayPage(orderId, r, opts);
            return showCashModal(orderId, held, r && r.info);
        }).catch(function (e) {
            console.warn('[Dues] orderPayPage failed, using the simple screen:', e && e.message);
            return showCashModal(orderId, held, knownInfo);
        });
    }

    // A store cart = several orders of one buyer from one store → ONE page, ONE total, ONE proof. Cash owners: a simple confirmation.
    function showCartPay(orderIds, opts) {
        opts = Object.assign({}, opts || {}, { orderIds: orderIds });
        return call('cartPayPage', { orderIds: orderIds }).then(function (r) {
            if (r.info && r.info.needsPayment) return renderPayPage(orderIds[0], r, opts);
            var m = overlay('<h3>' + T('تم إرسال طلباتك للتاجر ✅', 'Your orders were sent to the seller ✅') + '</h3>' +
                '<p class="d-text">' + T('الدفع بيتم مع التاجر مباشرة، والإجمالي: ', 'You pay the seller directly. Total: ') + '<b>' + money(r.amounts.total) + '</b></p>' +
                (r.info && r.info.cashDelivery ? '<p class="d-muted">' + T('كاش للمندوب عند الاستلام.', 'Cash to the courier on delivery.') + '</p>' : '') +
                '<div class="dues-actions"><button class="dues-btn" id="duesCartOrders">' + T('مشترياتي', 'My purchases') + '</button><button class="dues-btn gray" data-close="1">' + T('إغلاق', 'Close') + '</button></div>');
            m.querySelector('[data-close]').addEventListener('click', function () { m.remove(); });
            m.querySelector('#duesCartOrders').addEventListener('click', function () { m.remove(); if (window.navigateTo) window.navigateTo('orders'); });
        });
    }

    // payment-proof screenshot → small image (≈60–110 KB, never above the server cap of 150 000 characters) so the database stays light
    var PROOF_MAX_CHARS = 140000;
    function compressProof(file) {
        return new Promise(function (resolve, reject) {
            if (!file || !/^image\//.test(file.type)) return reject(new Error(T('ارفع صورة', 'Upload an image')));
            var fr = new FileReader();
            fr.onerror = function () { reject(new Error(T('تعذّر قراءة الصورة', 'Could not read the image'))); };
            fr.onload = function () {
                var img = new Image();
                img.onerror = function () { reject(new Error(T('الصورة غير صالحة', 'Invalid image'))); };
                img.onload = function () {
                    var fmt = window.__IMG_FMT === 'image/webp' ? 'image/webp' : 'image/jpeg', dim = 900;
                    for (var tries = 0; tries < 5; tries++) {
                        var sc = Math.min(1, dim / Math.max(img.width, img.height));
                        var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * sc)); c.height = Math.max(1, Math.round(img.height * sc));
                        var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
                        var q = 0.62, out = c.toDataURL(fmt, q);
                        while (out.length > PROOF_MAX_CHARS && q > 0.32) { q -= 0.1; out = c.toDataURL(fmt, q); }
                        if (out.length <= PROOF_MAX_CHARS && /^data:image\/(jpeg|webp);base64,/.test(out)) return resolve(out);
                        dim = Math.round(dim * 0.75);   // still too big → smaller picture
                    }
                    reject(new Error(T('الصورة كبيرة — صوّر لقطة شاشة التحويل فقط', 'The image is too large — use a screenshot of the transfer')));
                };
                img.src = fr.result;
            };
            fr.readAsDataURL(file);
        });
    }
    function copyText(t) {
        var ok = function () { toast(T('اتنسخ', 'Copied'), 'success'); };
        if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t).then(ok).catch(function () { legacy(); });
        legacy();
        function legacy() {
            var i = document.createElement('input'); i.value = t; i.className = 'dues-offscreen'; document.body.appendChild(i); i.select();
            try { document.execCommand('copy'); ok(); } catch (e) { toast(T('انسخ الرقم يدويًا', 'Copy the number manually'), 'warning'); }
            i.remove();
        }
    }
    function proofBanner(pf) {
        if (!pf || !pf.exists) return '';
        if (pf.status === 'confirmed') return '<div class="dues-alert ok">' + T('✅ التاجر أكّد استلام الدفع.', '✅ The seller confirmed your payment.') + '</div>';
        if (pf.status === 'rejected') return '<div class="dues-alert bad">' + T('⚠️ التاجر طلب إثبات تاني: ', '⚠️ The seller asked for another proof: ') + esc(pf.reason) + '</div>';
        return '<div class="dues-alert info">' + T('تم رفع الإثبات — بانتظار تأكيد التاجر.', 'Proof uploaded — waiting for the seller to confirm.') + '</div>';
    }
    function renderPayPage(orderId, r, opts) {
        var closePage = function () { page.remove(); document.documentElement.classList.remove('dues-noscroll'); };
        var page = el('<div class="dues-page" role="dialog" aria-modal="true"><div class="dues-page-in" id="duesPayBody"></div></div>');
        document.body.appendChild(page); document.documentElement.classList.add('dues-noscroll');
        var picked = null;   // the compressed proof (data URL) waiting to be sent
        var fetchPage = function () { return opts.orderIds && opts.orderIds.length > 1 ? call('cartPayPage', { orderIds: opts.orderIds }) : call('orderPayPage', { orderId: orderId }); };

        function paint(r) {
            var o = r.order, a = r.amounts, info = r.info, pf = r.proof, body = page.firstElementChild;
            var who = o.kind === 'product' ? T('التاجر', 'the merchant') : T('مقدم الخدمة', 'the service provider');
            var lines = '', keys = [];
            [['vodafone', T('فودافون كاش', 'Vodafone Cash')], ['instapay', T('إنستا باي', 'InstaPay')], ['fawry', T('فوري', 'Fawry')], ['bank', T('حساب بنكي', 'Bank account')]].forEach(function (m) {
                if (!info[m[0]]) return; keys.push([m[0], m[1]]);
                lines += '<div class="dues-pay-line"><span>' + m[1] + '</span><b dir="ltr">' + esc(info[m[0]]) + '</b><button type="button" class="dues-btn gray dues-copy" data-copy="' + esc(info[m[0]]) + '">' + T('نسخ', 'Copy') + '</button></div>';
            });
            var amt = '<div class="dues-box dues-amount"><div class="dues-amt-row"><span>' + (r.lines && r.lines.length > 1 ? T('سعر المنتجات', 'Items') : T('سعر ', 'Price of ') + (o.kind === 'product' ? T('المنتج', 'the product') : T('الخدمة', 'the service')) + (o.quantity > 1 ? ' (' + o.quantity + ' × ' + money(o.unit) + ')' : '')) + '</span><b>' + money(o.price) + '</b></div>' +
                (o.shipOnline > 0 ? '<div class="dues-amt-row"><span>' + T('الشحن (أونلاين)', 'Shipping (paid online)') + '</span><b>' + money(o.shipOnline) + '</b></div>' : '') +
                '<div class="dues-amt-row"><span>' + T('الإجمالي', 'Total') + '</span><b>' + money(a.total) + '</b></div>';
            if (a.timing === 'deposit') amt += '<div class="dues-amt-row now"><span>' + T('العربون المطلوب الآن (' + a.depositPercent + '٪)', 'Deposit due now (' + a.depositPercent + '%)') + '</span><b>' + money(a.payNow) + '</b></div><div class="dues-amt-row"><span>' + T('المتبقي بعد التسليم / الاتفاق مع ' + who, 'Remaining on delivery / as agreed with ' + who) + '</span><b>' + money(a.remaining) + '</b></div>';
            else amt += '<div class="dues-amt-row now"><span>' + T('المطلوب دفعه الآن (دفع مقدم)', 'Due now (advance payment)') + '</span><b>' + money(a.payNow) + '</b></div>';
            amt += '</div>';
            var canUpload = !(pf && pf.exists && pf.status === 'confirmed');
            var methodOpts = '<option value="">' + T('— اختار الطريقة (اختياري) —', '— Choose the method (optional) —') + '</option>' + keys.map(function (k) { return '<option value="' + k[0] + '">' + k[1] + '</option>'; }).join('');
            var up = canUpload ? '<div class="dues-box"><h3>' + T('ارفع إثبات التحويل', 'Upload the transfer proof') + '</h3>' +
                '<p class="d-muted d-sub">' + T('صوّر لقطة شاشة التحويل أو الإيصال. الصورة بتتصغّر تلقائيًا قبل الرفع.', 'Take a screenshot of the transfer or the receipt. The image is shrunk automatically before upload.') + '</p>' +
                '<input type="file" id="duesProofFile" accept="image/*">' +
                '<div class="dues-prev-wrap hidden" id="duesProofPrevWrap"><img id="duesProofPrev" alt="' + T('معاينة الإثبات', 'Proof preview') + '"><small id="duesProofSize"></small></div>' +
                '<div class="dues-row d-top"><div><label>' + T('طريقة الدفع', 'Payment method') + '</label><select id="duesProofMethod">' + methodOpts + '</select></div>' +
                '<div><label>' + T('رقم العملية (اختياري)', 'Reference no. (optional)') + '</label><input type="text" id="duesProofRef" maxlength="60"></div></div>' +
                '<button type="button" class="dues-btn green dues-block" id="duesProofSend" disabled>' + (pf && pf.exists ? T('استبدال الإثبات', 'Replace the proof') : T('ارفع الإثبات', 'Upload the proof')) + '</button></div>' : '';
            var prodBox = (r.lines && r.lines.length > 1)
                ? '<div class="dues-box"><h3>' + T('منتجات الطلب', 'Order items') + ' (' + r.lines.length + ')</h3>' + r.lines.map(function (l) {
                    return '<div class="dues-pay-line"><span>' + esc(l.title) + ' × ' + l.quantity + '</span><b>' + money(l.price) + '</b></div>';
                }).join('') + '</div>'
                : '<div class="dues-box dues-prod">' + (o.image ? '<img src="' + esc(o.image) + '" alt="' + esc(o.title) + '">' : '') +
                    '<div><h3>' + esc(o.title) + '</h3><p class="d-muted">' + (o.kind === 'product' ? T('منتج', 'Product') : T('خدمة', 'Service')) +
                    (o.quantity > 1 ? ' · ' + T('الكمية: ' + o.quantity, 'Quantity: ' + o.quantity) : '') +
                    (o.deliveryDays > 0 ? ' · ' + T('التسليم خلال ' + o.deliveryDays + ' يوم', 'Delivery within ' + o.deliveryDays + ' days') : '') + '</p></div></div>';
            body.innerHTML =
                '<div class="dues-page-head"><button type="button" class="dues-page-x" id="duesPayX" aria-label="' + T('إغلاق', 'Close') + '">✕</button><h2>' + T('إتمام الدفع', 'Complete payment') + '</h2></div>' +
                proofBanner(pf) +
                prodBox +
                '<div class="dues-box"><h3>' + T('بيانات ' + who, 'Details of ' + who) + '</h3><div class="dues-pay-line"><span>' + T('الاسم', 'Name') + '</span><b>' + esc(r.seller.name || '—') + '</b></div>' +
                    '<p class="d-muted d-sub">' + T('المنصة راجعت هوية ' + who + ' وبياناته. ومع ذلك اتأكد من الاسم قبل أي تحويل، وماتدفعش خارج الأرقام المعروضة هنا.', 'The platform reviewed the identity and details of ' + who + '. Still, check the name before any transfer and do not pay outside the numbers shown here.') + '</p></div>' +
                amt +
                '<div class="dues-box"><h3>' + T('حوّل على أي رقم من دول', 'Transfer to any of these') + '</h3>' + lines +
                    (info.cashText ? '<p class="d-text d-gap"><b>' + T('طريقة تانية:', 'Other way:') + '</b> ' + esc(info.cashText) + '</p>' : '') +
                    (info.note ? '<p class="d-text d-gap">' + esc(info.note) + '</p>' : '') + '</div>' +
                up +
                '<div class="dues-actions"><button type="button" class="dues-btn gray" id="duesPayLater">' + (opts.after === 'chat' ? T('متابعة المحادثة', 'Continue to the chat') : T('هدفع بعدين', 'I will pay later')) + '</button><button type="button" class="dues-btn" id="duesPayOrders">' + T('مشترياتي', 'My purchases') + '</button></div>';
            localize(body);

            body.querySelector('#duesPayX').addEventListener('click', function () { body.querySelector('#duesPayLater').click(); });
            body.querySelectorAll('[data-copy]').forEach(function (b) { b.addEventListener('click', function () { copyText(b.getAttribute('data-copy')); }); });
            body.querySelector('#duesPayLater').addEventListener('click', function () {
                closePage();
                if (opts.after === 'chat') { if (typeof window.openWorkspace === 'function') window.openWorkspace(orderId); else if (window.navigateTo) window.navigateTo('orders'); }
            });
            body.querySelector('#duesPayOrders').addEventListener('click', function () { closePage(); if (window.navigateTo) window.navigateTo('orders'); });
            var file = body.querySelector('#duesProofFile'), send = body.querySelector('#duesProofSend');
            if (file && send) {
                file.addEventListener('change', function () {
                    picked = null; send.disabled = true;
                    var f = file.files && file.files[0]; if (!f) return;
                    compressProof(f).then(function (out) {
                        picked = out;
                        body.querySelector('#duesProofPrev').src = out;
                        body.querySelector('#duesProofSize').textContent = T('حجم الصورة بعد التصغير: ', 'Size after shrinking: ') + Math.max(1, Math.round(out.length * 0.75 / 1024)) + ' KB';
                        body.querySelector('#duesProofPrevWrap').classList.remove('hidden'); send.disabled = false;
                    }).catch(function (e) { toast(e.message || T('تعذّر تجهيز الصورة', 'Could not prepare the image'), 'error'); file.value = ''; });
                });
                send.addEventListener('click', function () {
                    if (!picked) return;
                    send.disabled = true;
                    call('submitOrderProof', { orderId: orderId, orderIds: opts.orderIds, image: picked, method: val('duesProofMethod'), ref: val('duesProofRef') }).then(function () {
                        toast(T('تم رفع الإثبات — التاجر هيراجعه', 'Proof uploaded — the seller will review it'), 'success');
                        picked = null;
                        return fetchPage().then(paint);
                    }).catch(function (e) { toast(e.message || T('تعذّر رفع الإثبات', 'Could not upload the proof'), 'error'); send.disabled = false; });
                });
            }
        }
        paint(r);
    }

    // owner: look at the buyer's proof, then confirm the payment or ask for another proof
    function viewOrderProof(orderId) {
        return call('orderProof', { orderId: orderId }).then(function (r) {
            if (!r.exists) { toast(T('مفيش إثبات دفع على الطلب ده لسه', 'No payment proof on this order yet'), 'info'); return; }
            var m = overlay('<h3>' + T('إثبات الدفع من العميل', 'Payment proof from the buyer') + '</h3>' + proofBanner({ exists: true, status: r.status, reason: r.reason }) +
                '<img class="dues-proof-full" src="' + esc(r.image) + '" alt="' + T('إثبات الدفع', 'Payment proof') + '">' +
                '<p class="d-muted d-sub">' + (r.method ? esc(METHOD_LABELS[r.method] || r.method) + ' · ' : '') + (r.ref ? T('رقم العملية: ', 'Ref: ') + esc(r.ref) + ' · ' : '') + dateAr(r.at) + '</p>' +
                (r.status === 'confirmed' ? '' : '<label>' + T('سبب الرفض (لو هترفض)', 'Reason (only if you reject)') + '</label><input type="text" id="duesProofReason" maxlength="200">' +
                '<div class="dues-actions"><button class="dues-btn green" id="duesProofOk">' + T('تأكيد استلام الدفع', 'Confirm payment received') + '</button><button class="dues-btn red" id="duesProofNo">' + T('طلب إثبات تاني', 'Ask for another proof') + '</button></div>') +
                '<div class="dues-actions"><button class="dues-btn gray" data-close="1">' + T('إغلاق', 'Close') + '</button></div>');
            m.querySelector('[data-close]').addEventListener('click', function () { m.remove(); });
            var decide = function (decision) {
                var btns = m.querySelectorAll('button'); btns.forEach(function (b) { b.disabled = true; });
                call('reviewOrderProof', { orderId: orderId, decision: decision, reason: val('duesProofReason') }).then(function () {
                    toast(decision === 'confirm' ? T('تم تأكيد استلام الدفع', 'Payment confirmed') : T('تم إرسال طلبك للعميل', 'Your request was sent to the buyer'), 'success'); m.remove();
                    if (window.OrderWorkspace && window.OrderWorkspace.refresh) try { window.OrderWorkspace.refresh(orderId); } catch (e) {}
                }).catch(function (e) { toast(e.message || T('تعذّر', 'Failed'), 'error'); btns.forEach(function (b) { b.disabled = false; }); });
            };
            var ok = m.querySelector('#duesProofOk'), no = m.querySelector('#duesProofNo');
            if (ok) ok.addEventListener('click', function () { decide('confirm'); });
            if (no) no.addEventListener('click', function () { if (!val('duesProofReason').trim()) { toast(T('اكتب سبب الرفض', 'Write the reason'), 'warning'); return; } decide('reject'); });
        }).catch(function (e) { toast(e.message || T('تعذّر', 'Failed'), 'error'); });
    }

    // ── image → small JPEG data URL (fits a Firestore document) ─────────────────────────────────────────
    function compress(file) {
        return new Promise(function (resolve, reject) {
            if (!file || !/^image\//.test(file.type)) return reject(new Error('ارفع صورة'));
            var fr = new FileReader();
            fr.onerror = function () { reject(new Error('تعذّر قراءة الصورة')); };
            fr.onload = function () {
                var img = new Image();
                img.onerror = function () { reject(new Error('الصورة غير صالحة')); };
                img.onload = function () {
                    var max = 1100, s = Math.min(1, max / Math.max(img.width, img.height));
                    var c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
                    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
                    var fmt = window.__IMG_FMT || 'image/jpeg';   // WebP when the browser can encode it (set in constants.js)
                    var q = 0.7, out = c.toDataURL(fmt, q);
                    while (out.length > 700000 && q > 0.3) { q -= 0.1; out = c.toDataURL(fmt, q); }
                    if (out.length > 700000) return reject(new Error('الصورة كبيرة — صوّرها بجودة أقل'));
                    resolve(out);
                };
                img.src = fr.result;
            };
            fr.readAsDataURL(file);
        });
    }

    // ═════════════════════════ seller page ═════════════════════════════════════════════════════════════
    function sellerView(box, d) {
        var pct = d.limit > 0 ? Math.min(100, Math.round((d.owed / d.limit) * 100)) : 0;
        var barCls = d.blocked ? 'bad' : (pct >= 70 ? 'warn' : '');
        var comm = function (c) { return c.mode === 'fixed' ? (c.value + T(' جنيه ثابتة', ' EGP fixed')) : (c.value + '%'); };
        var h = '';
        if (d.blocked) h += '<div class="dues-alert bad">' + T('⏸️ وصل رصيد العمولة المستحقة للحد (' + money(d.limit) + '). الطلبات الجديدة بتتسجّل عندنا <b>ومش بتظهرلك</b> لحد ما تسدّد وترفع إثبات الدفع. بعد موافقة الإدارة (' + esc(d.reviewText) + ') بتتفعّل طلباتك كلها.' + (d.heldCount ? ' (طلبات محجوبة: ' + d.heldCount + ')' : ''), '⏸️ Your outstanding commission reached the limit (' + money(d.limit) + '). New orders are recorded but <b>hidden from you</b> until you pay and upload proof of payment. After admin approval (' + esc(rv(d.reviewText)) + ') all your orders are activated.' + (d.heldCount ? ' (held orders: ' + d.heldCount + ')' : '')) + '</div>';
        else if (d.owed > 0) h += '<div class="dues-alert info">' + T('عليك عمولة مستحقة ' + money(d.owed) + '. لما توصل ' + money(d.limit) + ' الطلبات الجديدة هتتحجب لحد السداد.', 'You owe commission of ' + money(d.owed) + '. When it reaches ' + money(d.limit) + ', new orders will be held until you pay.') + '</div>';
        else h += '<div class="dues-alert ok">✅ مفيش مستحقات عليك دلوقتي.</div>';
        h += '<div class="dues-grid">' +
            '<div class="dues-card ' + (d.blocked ? 'bad' : '') + '"><span>المستحق للمنصة الآن</span><b>' + money(d.owed) + '</b></div>' +
            '<div class="dues-card"><span>حد الإيقاف</span><b>' + money(d.limit) + '</b></div>' +
            '<div class="dues-card"><span>إجمالي مبيعاتك المسجلة</span><b>' + money(d.totalSales) + '</b></div>' +
            '<div class="dues-card ok"><span>إجمالي ما دفعته للمنصة</span><b>' + money(d.totalPaid) + '</b></div>' +
            '<div class="dues-card"><span>عدد الطلبات</span><b>' + d.ordersCount + '</b></div></div>' +
            '<div class="dues-bar"><i class="' + barCls + '" id="duesBarFill"></i></div>' +
            (d.launchFreeUntil ? '<div class="dues-alert info">' + T('عرض الإطلاق: بدون عمولة على الطلبات حتى ' + esc(d.launchFreeUntil) + '.', 'Launch offer: no commission on orders until ' + esc(d.launchFreeUntil) + '.') + '</div>' : '') + '<div class="dues-box"><h3>نسبة عمولة المنصة</h3><p class="d-text d-flat">' + T('المنتجات: ', 'Products: ') + '<b>' + comm(d.commission.products) + '</b>' + T(' — الخدمات: ', ' — Services: ') + '<b>' + comm(d.commission.services) + '</b>' + (d.myCommission ? T(' — <b>نسبتك الخاصة: ' + commText(d.myCommission) + '</b>', ' — <b>your personal rate: ' + commText(d.myCommission) + '</b>') : '') + T(' من قيمة كل طلب.', ' of each order\'s value.') + '</p></div>';

        var on = d.online || {}, openPay = (on.payments || []).filter(function (p) { return p.status === 'pending' && p.url; })[0];
        if (on.enabled && d.owed >= 1) {
            h += '<div class="dues-box"><h3>⚡ السداد التلقائي</h3>' +
                '<p class="d-text d-flat">' + T('ادفع مستحقاتك (<b>' + money(d.owed) + '</b>) بتحويل من محفظتك، ومتجرك بيشتغل تاني <b>أول ما التحويل يتأكد</b> من غير ما تستنى مراجعة.', 'Pay your dues (<b>' + money(d.owed) + '</b>) by wallet transfer. Your store comes back <b>as soon as the transfer is confirmed</b> — no waiting for a review.') + '</p>' +
                '<div class="dues-row d-top"><div><label>' + T('المبلغ (من 1 جنيه لحد المستحق، تقدر تسدد جزء)', 'Amount (from 1 EGP up to the debt — you can pay part)') + '</label><input type="number" id="duesPayAmt" min="1" max="' + esc(d.owed) + '" step="0.01" value="' + esc(d.owed) + '"></div><div><label>' + T('رقم المحفظة اللي هتحوّل منها', 'The wallet number you will transfer from') + '</label><input type="tel" id="duesPayPhone" maxlength="16" dir="ltr" placeholder="01xxxxxxxxx" value="' + esc(on.payerPhone || '') + '"></div></div>' +
                '<button class="dues-btn green" id="duesPayOnline">' + (openPay ? T('كمّل الدفع', 'Continue payment') : T('ادفع دلوقتي', 'Pay now')) + '</button> <span class="d-small" id="duesPayState"></span>' +
                '<p class="d-muted d-sub">' + T('هتتحول لصفحة الدفع. حوّل <b>المبلغ بالظبط</b> زي ما هو مكتوب (فيه قروش بتعرّف دفعتك)، ولو طلبت رقم العملية اكتبه هناك.', 'You will be taken to the payment page. Transfer the <b>exact amount</b> shown (the extra piasters identify your payment); if it asks for the transaction number, enter it there.') + '</p></div>';
        }
        if (on.enabled && (on.payments || []).length) {
            var stTxt = { pending: T('بانتظار الدفع', 'Awaiting payment'), paid: T('تم ✅', 'Paid ✅'), revoked: T('ملغاة', 'Cancelled'), failed: T('فشلت', 'Failed') };
            h += '<div class="dues-box"><h3>🧾 ' + T('دفعاتك التلقائية', 'Your automatic payments') + '</h3><div class="dues-scroll"><table class="dues-paytbl"><tr><th>' + T('التاريخ', 'Date') + '</th><th>' + T('المبلغ', 'Amount') + '</th><th>' + T('الحالة', 'Status') + '</th><th></th></tr>' +
                on.payments.map(function (p, i) { return '<tr><td>' + dateAr(p.paidAt || p.createdAt) + '</td><td>' + money(p.amount) + '</td><td>' + (stTxt[p.status] || esc(p.status)) + '</td><td>' + (p.status === 'paid' ? '<button class="dues-btn gray" data-receipt="' + i + '">' + T('إيصال', 'Receipt') + '</button>' : (p.url ? '<a class="dues-btn gray" href="' + esc(p.url) + '" target="_blank" rel="noopener">' + T('كمّل الدفع', 'Continue') + '</a>' : '')) + '</td></tr>'; }).join('') + '</table></div></div>';
        }
        if (on.enabled) {
            h += '<div class="dues-box"><h3>🔗 ' + T('رابط الدفع وQR', 'Pay link & QR') + '</h3><p class="d-muted d-sub">' + T('رابط سري ثابت بيفتح دفع مستحقاتك الحالية من غير تسجيل دخول. ممكن تبعته لنفسك أو تطبعه كـ QR.', 'A private, stable link that opens payment of your current dues without logging in. Send it to yourself or print it as a QR.') + '</p>' +
                '<button class="dues-btn gray" id="duesLinkBtn">' + T('إظهار الرابط', 'Show link') + '</button><div id="duesLinkOut"></div></div>';
        }
        var mkeys = Object.keys(d.methods || {});
        h += '<div class="dues-box"><h3>💳 سداد المستحقات</h3>' + (on.enabled && d.owed >= 1 ? '<p class="d-muted d-sub">' + T('أو سدّد يدوي برفع إثبات التحويل (الرد خلال ' + esc(rv(d.reviewText)) + '):', 'Or pay manually by uploading proof of transfer (reply within ' + esc(rv(d.reviewText)) + '):') + '</p>' : '');
        if (!mkeys.length) h += '<p class="d-muted d-flat">طرق السداد لسه ماتفعلتش من الإدارة — جرّب بعد شوية.</p>';
        else {
            mkeys.forEach(function (k) { h += '<div class="dues-pay-line"><span>' + esc(d.methods[k].label) + '</span><b>' + esc(d.methods[k].details) + '</b></div>'; });
            h += '<div class="dues-row d-top"><div><label>المبلغ اللي حوّلته</label><input type="number" id="duesAmount" min="1" step="0.01" value="' + (d.owed || '') + '"></div>' +
                '<div><label>طريقة الدفع</label><select id="duesMethod">' + mkeys.map(function (k) { return '<option value="' + k + '">' + esc(d.methods[k].label) + '</option>'; }).join('') + '</select></div>' +
                '<div><label>رقم العملية / ملاحظة (اختياري)</label><input type="text" id="duesRef" maxlength="80"></div>' +
                '<div><label>صورة إثبات الدفع</label><input type="file" id="duesImage" accept="image/*"></div></div>' +
                '<button class="dues-btn green" id="duesSubmit">إرسال الإثبات</button> <span class="d-small">' + T('الرد خلال ', 'Response within ') + esc(rv(d.reviewText)) + '</span>';
        }
        h += '</div>';

        var pi = d.payInfo || {};
        var tm = pi.payTiming || 'advance';
        h += '<div class="dues-box"><h3>📲 طريقة استلام الدفع من عملائك</h3><p class="d-muted d-sub">بتظهر للمشتري لما يطلب منك. الدفع بيتم مباشرة بينكم، وانت اللي بتحدد الطريقة.</p>' +
            '<label>موعد الدفع</label>' +
            '<p><label class="d-inline"><input type="radio" name="piTiming" value="cod"' + (tm === 'cod' ? ' checked' : '') + '> الدفع عند الاستلام (كاش) — الطلب بيتبعتلك علطول من غير صفحة دفع</label></p>' +
            '<div id="piCodBox" class="dues-subbox' + (tm === 'cod' ? '' : ' dues-hide') + '">' +
                '<p><label class="d-inline"><input type="checkbox" id="piCashDelivery"' + (pi.cashDelivery ? ' checked' : '') + '> نقدي للمندوب / شركة الشحن عند الاستلام (للمنتجات)</label></p>' +
                '<p><label class="d-inline"><input type="checkbox" id="piCashInPerson"' + (pi.cashInPerson ? ' checked' : '') + '> نقدي لي مباشرة عند التنفيذ أو التسليم (للخدمات)</label></p></div>' +
            '<p><label class="d-inline"><input type="radio" name="piTiming" value="advance"' + (tm === 'advance' ? ' checked' : '') + '> دفع مقدم بالكامل — العميل بتظهرله صفحة الدفع ويرفع إثبات التحويل</label></p>' +
            '<p><label class="d-inline"><input type="radio" name="piTiming" value="deposit"' + (tm === 'deposit' ? ' checked' : '') + '> عربون — العميل يدفع نسبة دلوقتي والباقي عند التسليم</label></p>' +
            '<div id="piDepositBox" class="dues-subbox' + (tm === 'deposit' ? '' : ' dues-hide') + '"><label>نسبة العربون ٪ (من 1 لـ 99)</label><input type="number" id="piDeposit" min="1" max="99" step="1" value="' + esc(pi.depositPercent || 30) + '"></div>' +
            '<label>طريقة دفع تانية بصياغتك (اختياري)</label><input type="text" id="piCashText" maxlength="200" value="' + esc(pi.cashText) + '">' +
            '<p class="d-muted d-sub">أرقام الدفع الإلكتروني (إجبارية لو اخترت دفع مقدم أو عربون):</p>' +
            '<div class="dues-row"><div><label>فودافون كاش</label><input type="text" id="piVodafone" maxlength="120" value="' + esc(pi.vodafone) + '"></div>' +
            '<div><label>إنستا باي</label><input type="text" id="piInstapay" maxlength="120" value="' + esc(pi.instapay) + '"></div>' +
            '<div><label>فوري</label><input type="text" id="piFawry" maxlength="120" value="' + esc(pi.fawry) + '"></div>' +
            '<div><label>حساب بنكي</label><input type="text" id="piBank" maxlength="120" value="' + esc(pi.bank) + '"></div></div>' +
            '<label>ملاحظة للمشتري</label><input type="text" id="piNote" maxlength="200" value="' + esc(pi.note) + '">' +
            '<p><label class="d-inline"><input type="checkbox" id="piEscrow"' + (pi.escrowOptIn ? ' checked' : '') + '> أوافق على نظام الضامن (بيظهر بس لو المنصة مفعّلاه، ومش بيظهر لو بتستلم كاش)</label></p>' +
            '<div class="d-spacer"></div><button class="dues-btn" id="piSave">حفظ</button></div>';

        h += '<div class="dues-box"><h3>آخر الطلبات والعمولة</h3><div class="dues-scroll"><table class="dues-table"><tr><th>الطلب</th><th>القيمة</th><th>العمولة</th><th>التاريخ</th></tr>' +
            (d.ledger.length ? d.ledger.map(function (l) { return '<tr><td>' + (l.held ? '<span class="dues-pill held">محجوب</span> ' : '') + (l.held ? '—' : esc(l.title)) + '</td><td>' + money(l.base) + '</td><td>' + money(l.commission) + '</td><td>' + dateAr(l.createdAt) + '</td></tr>'; }).join('') : '<tr><td colspan="4" class="d-gray">لسه مفيش طلبات.</td></tr>') + '</table></div></div>';

        h += '<div class="dues-box"><h3>إثباتات الدفع السابقة</h3><div class="dues-scroll"><table class="dues-table"><tr><th>المبلغ</th><th>الطريقة</th><th>الحالة</th><th>التاريخ</th></tr>' +
            (d.proofs.length ? d.proofs.map(function (p) { var st = { pending: 'قيد المراجعة', approved: 'تمت الموافقة', rejected: 'مرفوض' }[p.status] || p.status; return '<tr><td>' + money(p.status === 'approved' ? p.approvedAmount : p.amount) + (p.purpose === 'plan' ? '<br><small>' + T('باقة: ', 'Plan: ') + esc(p.planName) + '</small>' : '') + '</td><td>' + esc(METHOD_LABELS[p.method] || p.method) + '</td><td><span class="dues-pill ' + esc(p.status) + '">' + st + '</span>' + (p.note ? ' <small>' + esc(p.note) + '</small>' : '') + '</td><td>' + dateAr(p.createdAt) + '</td></tr>'; }).join('') : '<tr><td colspan="4" class="d-gray">لسه ماحصلش.</td></tr>') + '</table></div></div>';
        box.innerHTML = h; localize(box);
        var fill = document.getElementById('duesBarFill'); if (fill) fill.style.width = pct + '%';

        var lb = document.getElementById('duesLinkBtn');
        if (lb) lb.addEventListener('click', function () { showPayLink(false); });
        box.querySelectorAll('[data-receipt]').forEach(function (b) { b.addEventListener('click', function () { openReceipt((on.payments || [])[Number(b.getAttribute('data-receipt'))], d); }); });
        var po = document.getElementById('duesPayOnline');
        if (po) po.addEventListener('click', function () {
            var stEl = document.getElementById('duesPayState'), w = window.open('', '_blank');   // opened synchronously so the popup blocker allows it
            po.disabled = true; stEl.textContent = '...';
            call('payOnline', { phone: val('duesPayPhone'), amount: val('duesPayAmt') }).then(function (r) {
                if (r.phoneOnline === false) toast(T('تنبيه: التأكيد التلقائي متوقف مؤقتاً، ممكن التأكيد يتأخر لحد ما الإدارة تراجع.', 'Note: automatic confirmation is paused right now; it may be delayed until the admin reviews it.'), 'info');
                if (w) { try { w.opener = null; } catch (e) {} w.location = r.url; } else { window.location.href = r.url; }
                stEl.textContent = T('استنى تأكيد التحويل… الصفحة بتتحدّث لوحدها.', 'Waiting for the transfer to be confirmed… this page updates by itself.');
                startPayPolling(); po.disabled = false;
            }).catch(function (e) { if (w) w.close(); toast(e.message || 'تعذّر', 'error'); stEl.textContent = ''; po.disabled = false; });
        });
        if ((on.payments || []).some(function (p) { return p.status === 'pending' && p.expiresAt > Date.now(); })) startPayPolling();
        var sub = document.getElementById('duesSubmit');
        if (sub) sub.addEventListener('click', function () {
            var f = document.getElementById('duesImage').files[0];
            sub.disabled = true;
            compress(f).then(function (img) {
                return call('submitProof', { amount: document.getElementById('duesAmount').value, method: document.getElementById('duesMethod').value, ref: document.getElementById('duesRef').value, image: img });
            }).then(function (r) { toast(T('تم إرسال الإثبات — الرد خلال ', 'Proof submitted — response within ') + rv(r.reviewText), 'success'); initDuesPage(); })
              .catch(function (e) { toast(e.message || 'تعذّر الإرسال', 'error'); sub.disabled = false; });
        });
        function timingVal() { var r = document.querySelector('input[name="piTiming"]:checked'); return r ? r.value : ''; }
        document.querySelectorAll('input[name="piTiming"]').forEach(function (r) {
            r.addEventListener('change', function () {
                var t = timingVal(), cod = document.getElementById('piCodBox'), dep = document.getElementById('piDepositBox');
                if (cod) cod.classList.toggle('dues-hide', t !== 'cod');
                if (dep) dep.classList.toggle('dues-hide', t !== 'deposit');
            });
        });
        var save = document.getElementById('piSave');
        if (save) save.addEventListener('click', function () {
            save.disabled = true;
            call('savePayInfo', { vodafone: val('piVodafone'), instapay: val('piInstapay'), fawry: val('piFawry'), bank: val('piBank'), note: val('piNote'), cashText: val('piCashText'), cashDelivery: chk('piCashDelivery'), cashInPerson: chk('piCashInPerson'), escrowOptIn: chk('piEscrow'), payTiming: timingVal(), depositPercent: val('piDeposit') })
                .then(function () { toast('تم الحفظ', 'success'); }).catch(function (e) { toast(e.message, 'error'); }).then(function () { save.disabled = false; });
        });
    }
    // Secret pay link + QR (SVG made by the vendored qrcode-generator; loaded on demand, same-origin so the CSP allows it).
    function loadQr() {
        return new Promise(function (res, rej) {
            if (window.qrcode) return res();
            var s = document.createElement('script'); s.src = '/js/vendor/qrcode.js?v=1'; s.onload = function () { window.qrcode ? res() : rej(); }; s.onerror = rej; document.head.appendChild(s);
        });
    }
    function showPayLink(rotate) {
        var out = document.getElementById('duesLinkOut'); if (!out) return;
        call('payLink', { rotate: !!rotate }).then(function (r) {
            return loadQr().catch(function () {}).then(function () {
                var svg = '';
                try { var q = window.qrcode(0, 'M'); q.addData(r.url); q.make(); svg = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); } catch (e) {}
                out.innerHTML = '<div class="dues-linkrow"><input type="text" id="duesLinkTxt" readonly value="' + esc(r.url) + '"><button class="dues-btn" id="duesLinkCopy">' + T('نسخ', 'Copy') + '</button><button class="dues-btn gray" id="duesLinkRot">' + T('تغيير الرابط', 'New link') + '</button></div>' + (svg ? '<div class="dues-qr">' + svg + '</div>' : '');
                var cp = document.getElementById('duesLinkCopy');
                cp.addEventListener('click', function () { var t = document.getElementById('duesLinkTxt'); t.select(); (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(r.url) : Promise.reject()).then(function () { toast(T('اتنسخ', 'Copied'), 'success'); }).catch(function () { document.execCommand && document.execCommand('copy'); toast(T('اتنسخ', 'Copied'), 'success'); }); });
                document.getElementById('duesLinkRot').addEventListener('click', function () { if (confirm(T('الرابط القديم هيتلغى. تكمل؟', 'The old link will stop working. Continue?'))) showPayLink(true); });
            });
        }).catch(function (e) { toast(e.message || 'تعذّر', 'error'); });
    }
    // Printable receipt (built with DOM nodes, no HTML strings).
    function openReceipt(p, d) {
        if (!p) return;
        var w = window.open('', '_blank'); if (!w) { toast(T('اسمح بالنوافذ المنبثقة', 'Allow pop-ups'), 'error'); return; }
        var doc = w.document; doc.title = T('إيصال سداد', 'Payment receipt'); doc.documentElement.setAttribute('dir', isEn() ? 'ltr' : 'rtl');
        var add = function (tag, text) { var e = doc.createElement(tag); e.textContent = text; doc.body.appendChild(e); };
        add('h2', T('إيصال سداد مستحقات', 'Dues payment receipt'));
        add('p', T('رقم الدفعة: ', 'Payment no.: ') + p.id);
        add('p', T('التاريخ: ', 'Date: ') + dateAr(p.paidAt));
        add('p', T('المبلغ المسدّد من المستحقات: ', 'Amount settled: ') + money(p.amount));
        if (p.paidAmount) add('p', T('المبلغ المحوّل فعلياً (شامل قروش التعريف): ', 'Amount transferred (incl. identifier piasters): ') + money(p.paidAmount));
        if (p.provider) add('p', T('وسيلة الدفع: ', 'Method: ') + p.provider);
        if (p.payTxn) add('p', T('رقم العملية: ', 'Transaction no.: ') + p.payTxn);
        add('p', T('الرصيد المتبقي بعد السداد: ', 'Remaining balance: ') + money(d.owed));
        add('small', T('مول الخدمات', 'Services Mall'));
        setTimeout(function () { try { w.print(); } catch (e) {} }, 300);
    }
    function commText(c) { return c ? (c.mode === 'fixed' ? c.value + ' جنيه ثابتة' : c.value + '٪') : '—'; }
    // While a payment is open the page asks the server (which asks the hub) every 10 s — a safety net if the hub's callback is late.
    var payTimer = null, payTicks = 0;
    function startPayPolling() {
        if (payTimer) return; payTicks = 0;
        payTimer = setInterval(function () {
            if (!document.getElementById('duesPayOnline') || ++payTicks > 180) { clearInterval(payTimer); payTimer = null; return; }
            if (document.hidden) return;
            call('checkOnline', {}).then(function (r) {
                if (r && r.paid > 0) { clearInterval(payTimer); payTimer = null; toast(T('✅ تم تأكيد الدفع وتفعيل متجرك', '✅ Payment confirmed — your store is active again'), 'success'); initDuesPage(); }
            }).catch(function () {});
        }, 10000);
    }
    function val(id) { var e = document.getElementById(id); return e ? e.value : ''; }
    function chk(id) { var e = document.getElementById(id); return !!(e && e.checked); }

    // ═════════════════════════ admin console ═══════════════════════════════════════════════════════════
    var adminTab = 'overview';
    function adminView(box) {
        box.innerHTML = '<div class="dues-tabs">' + [['overview', 'نظرة عامة'], ['proofs', 'إثباتات الدفع'], ['settings', 'الإعدادات']].map(function (t) { return '<button class="dues-tab ' + (adminTab === t[0] ? 'on' : '') + '" data-tab="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div><div id="duesAdminBody">جاري التحميل…</div>';
        box.querySelectorAll('[data-tab]').forEach(function (b) { b.addEventListener('click', function () { adminTab = b.getAttribute('data-tab'); adminView(box); }); });
        var body = document.getElementById('duesAdminBody');
        if (adminTab === 'settings') return adminSettings(body);
        call('adminOverview').then(function (d) { adminTab === 'proofs' ? adminProofs(body, d, box) : adminOverviewTab(body, d, box); })
            .catch(function (e) { body.innerHTML = '<div class="dues-alert bad">' + esc(e.message) + '</div>'; });
    }
    function adminOverviewTab(body, d, box) {
        body.innerHTML = '<div class="dues-grid"><div class="dues-card bad"><span>إجمالي المستحق على التجار</span><b>' + money(d.totals.owed) + '</b></div>' +
            '<div class="dues-card"><span>تجار محجوبة طلباتهم</span><b>' + d.totals.blocked + '</b></div><div class="dues-card"><span>إثباتات تنتظر المراجعة</span><b>' + d.totals.pendingProofs + '</b></div></div>' +
            '<div class="dues-box"><h3>علامة «تاجر موثّق»</h3><p class="d-muted d-sub">بتظهر تلقائي لكل تاجر اتقبل توثيقه. لو فيه تجار اتوثقوا قبل التحديث ده اضغط مرة واحدة:</p><button class="dues-btn gray" id="duesBackfill">مزامنة علامة التوثيق</button></div>' +
            '<div class="dues-box"><h3>نسبة عمولة خاصة لتاجر</h3><p class="d-muted d-sub">النسبة الخاصة بتنطبق على <b>الطلبات الجديدة</b> بس وبتغلب النسبة العامة (منتجات وخدمات). باقي التجار على النسبة العامة.</p>' +
            (d.rated && d.rated.length ? '<div class="dues-scroll"><table class="dues-table"><tr><th>التاجر</th><th>النسبة</th><th></th></tr>' + d.rated.map(function (r) { return '<tr><td>' + esc(r.name || r.sellerId.slice(0, 10)) + '<br><small class="d-gray">' + esc(r.sellerId) + '</small></td><td>' + commText(r.override) + '</td><td><button class="dues-btn gray" data-commclear="' + esc(r.sellerId) + '">إلغاء</button></td></tr>'; }).join('') + '</table></div>' : '<p class="d-muted d-flat">مفيش تجار بنسبة خاصة.</p>') +
            '<div class="dues-row d-top"><div><label>ابحث بالاسم</label><input type="text" id="commQ" maxlength="40" placeholder="أول حروف اسم التاجر"></div><div><label>&nbsp;</label><button class="dues-btn gray" id="commFind">بحث</button></div></div><div id="commFound"></div>' +
            '<div class="dues-row d-top"><div><label>معرّف التاجر (UID)</label><input type="text" id="commUid" maxlength="128" dir="ltr"></div><div><label>النوع</label><select id="commMode"><option value="percent">نسبة %</option><option value="fixed">مبلغ ثابت (جنيه)</option></select></div><div><label>القيمة</label><input type="number" id="commVal" min="0" step="0.01"></div></div><button class="dues-btn" id="commSave">حفظ النسبة الخاصة</button></div>' +
            '<div class="dues-box"><h3>التجار عليهم مستحقات</h3><div class="dues-scroll"><table class="dues-table"><tr><th>التاجر</th><th>المستحق</th><th>الحد</th><th>المبيعات</th><th>المدفوع</th><th></th></tr>' +
            (d.sellers.length ? d.sellers.map(function (s) { return '<tr><td>' + (s.blocked ? '<span class="dues-pill held">محجوب</span> ' : '') + esc(s.name || s.sellerId.slice(0, 8)) + (s.commissionOverride ? '<br><small class="d-gray">نسبة خاصة: ' + commText(s.commissionOverride) + '</small>' : '') + '</td><td>' + money(s.owed) + '</td><td>' + money(s.limit) + '</td><td>' + money(s.totalSales) + '</td><td>' + money(s.totalPaid) + '</td><td><button class="dues-btn gray" data-zero="' + esc(s.sellerId) + '">تصفير</button> <button class="dues-btn gray" data-lim="' + esc(s.sellerId) + '">حد خاص</button> <button class="dues-btn gray" data-comm="' + esc(s.sellerId) + '">نسبة خاصة</button> <button class="dues-btn gray" data-link="' + esc(s.sellerId) + '">رابط دفع</button></td></tr>'; }).join('') : '<tr><td colspan="6" class="d-gray">مفيش مستحقات.</td></tr>') + '</table></div></div>';
        var bf = document.getElementById('duesBackfill');
        if (bf) bf.addEventListener('click', function () { bf.disabled = true; backfillVerified().then(function (r) { toast('تم تعليم ' + r.marked + ' تاجر', 'success'); }).catch(function (e) { toast(e.message || 'تعذّر', 'error'); }).then(function () { bf.disabled = false; }); });
        body.querySelectorAll('[data-zero]').forEach(function (b) { b.addEventListener('click', function () {
            if (!confirm('تصفير رصيد التاجر وتفعيل متجره وإظهار طلباته المحجوبة؟')) return;
            call('adminZero', { sellerId: b.getAttribute('data-zero') }).then(function (r) { toast('تم التصفير' + (r.released ? ' — ظهر ' + r.released + ' طلب' : ''), 'success'); adminView(box); }).catch(function (e) { toast(e.message, 'error'); });
        }); });
        function setComm(uid, mode, value) { return call('adminSetCommission', { sellerId: uid, mode: mode, value: value }).then(function () { toast('تم', 'success'); adminView(box); }).catch(function (e) { toast(e.message, 'error'); }); }
        var cf = document.getElementById('commFind');
        if (cf) cf.addEventListener('click', function () {
            var out = document.getElementById('commFound'); out.textContent = '...';
            call('adminFindSeller', { q: val('commQ') }).then(function (r) {
                out.replaceChildren();
                if (!r.users.length) { out.textContent = 'مفيش نتايج.'; return; }
                r.users.forEach(function (u) {
                    var b = document.createElement('button'); b.className = 'dues-btn gray'; b.textContent = (u.name || u.uid) + (u.email ? ' — ' + u.email : '');
                    b.addEventListener('click', function () { document.getElementById('commUid').value = u.uid; });
                    out.appendChild(b); out.appendChild(document.createTextNode(' '));
                });
            }).catch(function (e) { out.textContent = e.message; });
        });
        var cs = document.getElementById('commSave');
        if (cs) cs.addEventListener('click', function () { var uid = val('commUid').trim(); if (!uid) { toast('اكتب معرّف التاجر', 'error'); return; } setComm(uid, val('commMode'), val('commVal')); });
        body.querySelectorAll('[data-link]').forEach(function (b) { b.addEventListener('click', function () {
            call('adminPayLink', { sellerId: b.getAttribute('data-link') }).then(function (r) { prompt('رابط الدفع الخاص بالتاجر (انسخه وابعته له، ممكن واتساب):', r.url); }).catch(function (e) { toast(e.message, 'error'); });
        }); });
        body.querySelectorAll('[data-commclear]').forEach(function (b) { b.addEventListener('click', function () { setComm(b.getAttribute('data-commclear'), 'clear', 0); }); });
        body.querySelectorAll('[data-comm]').forEach(function (b) { b.addEventListener('click', function () {
            var v = prompt('نسبة العمولة الخاصة بالتاجر ده (٪ من قيمة الطلب). اكتب 0 للإلغاء والرجوع للنسبة العامة:'); if (v === null) return;
            if (Number(v) > 0) setComm(b.getAttribute('data-comm'), 'percent', v); else setComm(b.getAttribute('data-comm'), 'clear', 0);
        }); });
        body.querySelectorAll('[data-lim]').forEach(function (b) { b.addEventListener('click', function () {
            var v = prompt('الحد الخاص بالتاجر ده (جنيه). اكتب 0 للرجوع للحد العام:'); if (v === null) return;
            call('adminSetLimit', { sellerId: b.getAttribute('data-lim'), limit: v }).then(function () { toast('تم', 'success'); adminView(box); }).catch(function (e) { toast(e.message, 'error'); });
        }); });
    }
    function adminProofs(body, d, box) {
        if (!d.proofs.length) { body.innerHTML = '<div class="dues-alert ok">مفيش إثباتات تنتظر المراجعة.</div>'; return; }
        body.innerHTML = d.proofs.map(function (p) {
            return '<div class="dues-proof"><img loading="lazy" decoding="async" src="' + esc(p.image) + '" alt="إثبات" data-zoom="' + esc(p.id) + '"><div><b>' + esc(p.sellerName || p.sellerId) + '</b>' + (p.purpose === 'plan' ? ' <span class="dues-pill pending">باقة مسوّق: ' + esc(p.planName) + ' (' + p.planDays + ' يوم' + (p.planClicks ? ' / ' + p.planClicks + ' نقرة' : '') + ')</span>' : '') + '<div class="d-text d-gap4">' + esc(METHOD_LABELS[p.method] || p.method) + ' — ' + dateAr(p.createdAt) + (p.ref ? ' — ' + esc(p.ref) : '') + '<br>كان عليه وقت الإرسال: ' + money(p.owedAtSubmit) + '</div>' +
                '<div class="dues-row"><div><label>المبلغ المعتمد</label><input type="number" step="0.01" min="0.01" value="' + p.amount + '" data-amt="' + esc(p.id) + '"></div><div><label>ملاحظة (للرفض)</label><input type="text" maxlength="200" data-note="' + esc(p.id) + '"></div></div>' +
                '<div class="dues-actions"><button class="dues-btn green" data-ok="' + esc(p.id) + '">موافقة وتفعيل</button><button class="dues-btn red" data-no="' + esc(p.id) + '">رفض</button></div></div></div>';
        }).join('');
        var q = function (a, id) { return body.querySelector('[' + a + '="' + id + '"]'); };
        var byId = {}; d.proofs.forEach(function (p) { byId[p.id] = p; });
        body.querySelectorAll('[data-zoom]').forEach(function (im) { im.addEventListener('click', function () { overlay('<img src="' + esc(byId[im.getAttribute('data-zoom')].image) + '" alt="" class="d-fullimg">'); }); });
        function review(id, decision) {
            call('reviewProof', { id: id, decision: decision, amount: q('data-amt', id).value, note: q('data-note', id).value })
                .then(function (r) { toast(decision === 'approve' ? 'تمت الموافقة' + (r.released ? ' — ظهر ' + r.released + ' طلب' : '') : 'تم الرفض', 'success'); adminView(box); })
                .catch(function (e) { toast(e.message, 'error'); });
        }
        body.querySelectorAll('[data-ok]').forEach(function (b) { b.addEventListener('click', function () { b.disabled = true; review(b.getAttribute('data-ok'), 'approve'); }); });
        body.querySelectorAll('[data-no]').forEach(function (b) { b.addEventListener('click', function () { b.disabled = true; review(b.getAttribute('data-no'), 'reject'); }); });
    }
    function adminSettings(body) {
        Promise.all([window.db.collection('settings').doc('duesConfig').get(), window.db.collection('settings').doc('duesPayMethods').get()]).then(function (r) {
            var c = Object.assign({}, DEFAULT_CFG, r[0].exists ? r[0].data() : {}), m = r[1].exists ? r[1].data() : {};
            c.COMMISSION = Object.assign({}, DEFAULT_CFG.COMMISSION, c.COMMISSION || {});
            var comm = function (k, label) { var x = c.COMMISSION[k] || DEFAULT_CFG.COMMISSION[k]; return '<div><label>عمولة ' + label + '</label><div class="dues-row d-flat"><select id="cm_' + k + '"><option value="percent"' + (x.mode !== 'fixed' ? ' selected' : '') + '>نسبة %</option><option value="fixed"' + (x.mode === 'fixed' ? ' selected' : '') + '>قيمة ثابتة</option></select><input type="number" step="0.01" min="0" id="cv_' + k + '" value="' + x.value + '"></div></div>'; };
            var h = '<div class="dues-box"><h3>التحكم العام</h3>' +
                '<p><label class="d-inline"><input type="checkbox" id="sDues"' + (c.DUES_ENABLED ? ' checked' : '') + '>تفعيل نظام العمولة والمستحقات</label></p>' +
                '<p><label class="d-inline"><input type="checkbox" id="sOnline"' + (c.ONLINE_PAYMENT_VISIBLE ? ' checked' : '') + '>إظهار الدفع من خلال الموقع (بوابة الدفع)</label></p>' +
                '<p class="d-small">نظام الضمان يُدار من زر واحد في «إعدادات المنصة».</p>' +
                '<div class="dues-row"><div><label>حد إيقاف الطلبات (جنيه)</label><input type="number" min="1" id="sLimit" value="' + c.LIMIT + '"></div><div><label>نص مدة المراجعة</label><input type="text" id="sHours" maxlength="60" value="' + esc(c.REVIEW_HOURS_TEXT) + '"></div></div>' +
                '<div class="dues-row">' + comm('products', 'المنتجات') + comm('services', 'الخدمات') + '</div>' +
                '<div class="dues-row"><div><label>عرض الإطلاق: بدون عمولة حتى تاريخ (اتركه فاضي لإيقاف العرض)</label><input type="date" id="sLaunch" value="' + esc(c.LAUNCH_FREE_UNTIL || '') + '"></div></div></div>' +
                '<div class="dues-box"><h3>طرق سداد التاجر للمنصة (فعّل واخفِ اللي تحبه)</h3>' + METHOD_KEYS.map(function (k) { var x = m[k] || {}; return '<div class="dues-row"><div><label class="d-inline"><input type="checkbox" id="mEn_' + k + '"' + (x.enabled ? ' checked' : '') + '>' + METHOD_LABELS[k] + '</label><input type="text" id="mLb_' + k + '" maxlength="40" value="' + esc(x.label || METHOD_LABELS[k]) + '"></div><div class="d-span2"><label>البيانات (رقم / حساب / اسم المستفيد)</label><input type="text" id="mDt_' + k + '" maxlength="300" value="' + esc(x.details || '') + '"></div></div>'; }).join('') + '</div>' +
                '<div class="dues-box"><h3>🔔 إشعارات الأجهزة</h3><p class="d-muted d-flat" id="pushStatus">جاري الفحص…</p></div>' +
                '<button class="dues-btn green" id="sSave">حفظ الإعدادات</button>';
            body.innerHTML = h;
            fetch('/api/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'config' }) })
                .then(function (x) { return x.json(); }).then(function (j) {
                    document.getElementById('pushStatus').textContent = j.publicKey ? '✅ مفعّلة: مفاتيح VAPID متظبطة على السيرفر.' : '⚠️ لسه مش مفعّلة: ضيف VAPID_PUBLIC_KEY و VAPID_PRIVATE_KEY في إعدادات Cloudflare (التعليمات في docs/PUSH_SETUP.md).';
                }).catch(function () { document.getElementById('pushStatus').textContent = 'تعذّر الفحص'; });
            document.getElementById('sSave').addEventListener('click', function () {
                var cfg = { DUES_ENABLED: document.getElementById('sDues').checked, ONLINE_PAYMENT_VISIBLE: document.getElementById('sOnline').checked,
                    LIMIT: Number(val('sLimit')) || 100, REVIEW_HOURS_TEXT: val('sHours') || DEFAULT_CFG.REVIEW_HOURS_TEXT, LAUNCH_FREE_UNTIL: val('sLaunch') || '',
                    COMMISSION: { products: { mode: val('cm_products'), value: Number(val('cv_products')) || 0 }, services: { mode: val('cm_services'), value: Number(val('cv_services')) || 0 } } };
                var methods = {}; METHOD_KEYS.forEach(function (k) { methods[k] = { enabled: document.getElementById('mEn_' + k).checked, label: val('mLb_' + k), details: val('mDt_' + k) }; });
                Promise.all([window.db.collection('settings').doc('duesConfig').set(cfg, { merge: true }), window.db.collection('settings').doc('duesPayMethods').set(methods, { merge: true })])
                    .then(function () { toast('تم حفظ الإعدادات', 'success'); loadCfg(true); }).catch(function (e) { toast(e.message || 'تعذّر الحفظ', 'error'); });
            });
        }).catch(function (e) { body.innerHTML = '<div class="dues-alert bad">' + esc(e.message) + '</div>'; });
    }

    // Marketer (affiliate-store) package paid by transfer: choose method, upload the proof; the admin approves → package active.
    function payPlan(planId, onDone) {
        return call('planPayInfo', { planId: planId }).then(function (r) {
            var pl = r.plan, mk = Object.keys(r.methods || {});
            if (!mk.length) { toast('طرق الدفع لسه ماتفعلتش من الإدارة', 'warning'); return; }
            var lines = mk.map(function (k) { return '<div class="dues-pay-line"><span>' + esc(r.methods[k].label) + '</span><b>' + esc(r.methods[k].details) + '</b></div>'; }).join('');
            var m = overlay('<h3>' + T('💳 دفع باقة «' + esc(pl.name) + '»', '💳 Pay plan “' + esc(pl.name) + '”') + '</h3>' +
                '<p class="d-text">' + T('المدة: ' + pl.days + ' يوم — ' + (pl.clicks > 0 ? pl.clicks + ' نقرة' : 'نقرات غير محدودة') + ' — السعر: <b>' + money(pl.price) + '</b>', 'Duration: ' + pl.days + ' days — ' + (pl.clicks > 0 ? pl.clicks + ' clicks' : 'unlimited clicks') + ' — Price: <b>' + money(pl.price) + '</b>') + '</p>' + lines +
                '<div class="dues-row d-top"><div><label>المبلغ اللي حوّلته</label><input type="number" id="ppAmount" min="1" step="0.01" value="' + pl.price + '"></div>' +
                '<div><label>طريقة الدفع</label><select id="ppMethod">' + mk.map(function (k) { return '<option value="' + k + '">' + esc(r.methods[k].label) + '</option>'; }).join('') + '</select></div>' +
                '<div><label>رقم العملية (اختياري)</label><input type="text" id="ppRef" maxlength="80"></div>' +
                '<div><label>صورة إثبات الدفع</label><input type="file" id="ppImage" accept="image/*"></div></div>' +
                '<div class="dues-actions"><button class="dues-btn green" id="ppSend">إرسال الإثبات</button><button class="dues-btn gray" id="ppClose">إغلاق</button></div>' +
                '<p class="d-small">' + T('بيتفعّل الاشتراك بعد موافقة الإدارة خلال ' + esc(r.reviewText) + '.', 'The subscription is activated after admin approval, within ' + esc(rv(r.reviewText)) + '.') + '</p>');
            m.querySelector('#ppClose').addEventListener('click', function () { m.remove(); });
            var send = m.querySelector('#ppSend');
            send.addEventListener('click', function () {
                send.disabled = true;
                compress(m.querySelector('#ppImage').files[0]).then(function (img) {
                    return call('submitProof', { purpose: 'plan', planId: planId, amount: m.querySelector('#ppAmount').value, method: m.querySelector('#ppMethod').value, ref: m.querySelector('#ppRef').value, image: img });
                }).then(function (x) { toast(T('تم إرسال الإثبات — الرد خلال ', 'Proof submitted — response within ') + rv(x.reviewText), 'success'); m.remove(); if (typeof onDone === 'function') onDone(); })
                  .catch(function (e) { toast(e.message || 'تعذّر الإرسال', 'error'); send.disabled = false; });
            });
        }).catch(function (e) { toast(e.message || 'تعذّر تحميل الباقة', 'error'); });
    }


    // ── «تاجر موثّق»: elements carrying data-vseller="<sellerId>" are revealed when verified_sellers/<id> exists ──────────
    var vCache = {}, vQueue = {}, vTimer = null;
    function revealVerified(node) {
        if (!node.querySelectorAll) return;
        var list = node.matches && node.matches('[data-vseller][hidden]') ? [node] : [];
        node.querySelectorAll('[data-vseller][hidden]').forEach(function (e) { list.push(e); });
        list.forEach(function (e) {
            var id = e.getAttribute('data-vseller');
            if (!id) return;
            if (vCache[id] === true) { e.hidden = false; return; }
            if (vCache[id] === false) return;
            (vQueue[id] = vQueue[id] || []).push(e);
        });
        if (Object.keys(vQueue).length && !vTimer) vTimer = setTimeout(flushVerified, 60);
    }
    function flushVerified() {
        vTimer = null;
        var ids = Object.keys(vQueue), q = vQueue; vQueue = {};
        if (!window.db) { ids.forEach(function (id) { (vQueue[id] = q[id]); }); vTimer = setTimeout(flushVerified, 800); return; }
        ids.forEach(function (id) {
            window.db.collection('verified_sellers').doc(id).get().then(function (s) {
                vCache[id] = !!(s.exists && s.data().verified);
                if (vCache[id]) q[id].forEach(function (e) { e.hidden = false; });
            }).catch(function () { /* leave hidden: never claim verification we could not confirm */ });
        });
    }
    // ── guarantor badge per seller: elements with data-escrow-seller="<id>" show only when the platform shows the badge,
    //    the seller opted in, and he is NOT collecting cash (seller_pay_public/<id>, written by /api/dues) ──────────────
    var eCache = {};
    function revealEscrow(node) {
        if (!node.querySelectorAll) return;
        var list = node.matches && node.matches('[data-escrow-seller][hidden]') ? [node] : [];
        node.querySelectorAll('[data-escrow-seller][hidden]').forEach(function (e) { list.push(e); });
        list.forEach(function (e) {
            var id = e.getAttribute('data-escrow-seller'); if (!id) return;
            if (!window.db) return;
            var ok = function (d) { if (d && d.escrow && !d.cash && window.ESCROW_ENABLED === true) e.hidden = false; };
            if (eCache[id] !== undefined) return ok(eCache[id]);
            window.db.collection('seller_pay_public').doc(id).get().then(function (s) { eCache[id] = s.exists ? s.data() : null; ok(eCache[id]); }).catch(function () {});
        });
    }
    function watchVerified() {
        revealVerified(document.body); revealEscrow(document.body);
        new MutationObserver(function (muts) { muts.forEach(function (m) { m.addedNodes.forEach(function (n) { if (n.nodeType === 1) { revealVerified(n); revealEscrow(n); } }); }); })
            .observe(document.body, { childList: true, subtree: true });
    }
    function backfillVerified() { return window.secureApiCall('/api/kyc', 'backfillVerified', {}); }
    if (document.body) watchVerified(); else document.addEventListener('DOMContentLoaded', watchVerified);

    // ── page entry (navigateTo('dues') → initDuesPage) ─────────────────────────────────────────────────
    function initDuesPage() {
        // hosted inside the store dashboard tab? refresh that copy instead (the standalone page may be hidden)
        var eh = document.getElementById('duesEmbedHost');
        if (eh && eh.offsetParent !== null) return renderSellerDuesTab(eh.parentNode);
        var box = document.getElementById('duesContent'); if (!box) return;
        var u = window.AppState && window.AppState.currentUser;
        if (!u) { box.innerHTML = '<div class="dues-alert info">' + T('سجّل دخولك الأول.', 'Please sign in first.') + '</div>'; return; }
        box.innerHTML = '<div class="dues-title">' + T('💰 المستحقات والعمولة', '💰 Dues & commission') + '</div><p class="dues-sub">' + (isAdmin() ? T('لوحة الإدارة: المستحقات، إثباتات الدفع، والإعدادات.', 'Admin console: dues, payment proofs and settings.') : T('عمولة المنصة على طلباتك وسداد المستحقات.', 'Platform commission on your orders and paying your dues.')) + '</p><div id="duesInner">' + T('جاري التحميل…', 'Loading…') + '</div>'; localize(box);
        var inner = document.getElementById('duesInner');
        if (isAdmin()) return adminView(inner);
        call('myDues').then(function (d) { sellerView(inner, d); }).catch(function (e) { inner.innerHTML = '<div class="dues-alert bad">' + esc(e.message) + '</div>'; });
    }

    // The same console, hosted inside the admin dashboard's «المستحقات والعمولة» tab (js/dashboard.js → adminTab('dues')).
    function renderAdminTab(container) {
        container.innerHTML = '<div class="dues-wrap dues-embedded" id="duesAdminHost"></div>';
        adminView(document.getElementById('duesAdminHost'));
    }
    // The seller console hosted inside the store dashboard (tab «المستحقات والعمولة» next to Settings, js/stores.js → _tabDues).
    function renderSellerDuesTab(container) {
        var u = window.AppState && window.AppState.currentUser;
        if (!u) { container.innerHTML = '<div class="dues-alert info">' + T('سجّل دخولك الأول.', 'Please sign in first.') + '</div>'; return; }
        container.innerHTML = '<div class="dues-wrap dues-embedded" id="duesEmbedHost"><div class="dues-title">' + T('💰 المستحقات والعمولة', '💰 Dues & commission') + '</div><div id="duesEmbedInner"></div></div>';
        var inner = document.getElementById('duesEmbedInner');
        if (isAdmin()) return adminView(inner);
        call('myDues').then(function (d) { sellerView(inner, d); }).catch(function (e) { inner.innerHTML = '<div class="dues-alert bad">' + esc(e.message) + '</div>'; });
    }
    window.renderSellerDuesTab = renderSellerDuesTab;
    window.initDuesPage = initDuesPage;
    function directStatus(orderId, to) { return call('directStatus', { orderId: orderId, to: to }); }
    function online() { var c = window.DUES_CFG || DEFAULT_CFG; return !c.DUES_ENABLED || !!c.ONLINE_PAYMENT_VISIBLE; }
    function escrow() { return window.ESCROW_ENABLED === true; }
    window.DuesClient = { renderAdminTab: renderAdminTab, backfillVerified: backfillVerified, payPlan: payPlan, online: online, escrow: escrow, directStatus: directStatus, loadCfg: loadCfg, afterOrderCreated: afterOrderCreated, showDirectPay: showDirectPay, showCartPay: showCartPay, viewOrderProof: viewOrderProof, reverseOrder: function (id) { return call('reverseOrder', { orderId: id }).catch(function () {}); } };
    (function boot(tries) { if (window.db) { loadCfg(); return; } if (tries < 40) setTimeout(function () { boot(tries + 1); }, 500); })(0);
})();
