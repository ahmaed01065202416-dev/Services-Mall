/**
 * js/order-print.js — print / share an order, and print a batch of orders (today's orders).
 * No popup windows and no inline styles (strict CSP): the sheet is drawn into #printLayer and css/order-print.css shows
 * ONLY that layer while the browser's print dialog is open (body.is-printing).
 */
(function () {
    'use strict';
    const isAr = () => (window.AppState && AppState.language) !== 'en';
    const esc = (v) => (window.escapeHtml ? window.escapeHtml(v) : String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    const toMs = (ts) => { if (!ts) return 0; if (ts.toDate) return ts.toDate().getTime(); if (ts.seconds) return ts.seconds * 1000; const t = new Date(ts).getTime(); return isNaN(t) ? 0 : t; };
    const fmtDate = (ts) => { const m = toMs(ts); return m ? new Date(m).toLocaleString(isAr() ? 'ar-EG' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—'; };
    const money = (n) => (window.formatCurrency ? window.formatCurrency(Number(n) || 0) : String(Number(n) || 0));
    const toast = (m, t) => { if (window.showToast) window.showToast(m, t || 'info'); };
    const shortId = (o) => String(o.id || '').slice(-8).toUpperCase();
    const statusText = (o) => { try { return window.getStatusText ? window.getStatusText(o.status) : String(o.status || ''); } catch (_) { return String(o.status || ''); } };

    function payText(o) {
        if (o.paymentMode === 'direct') return isAr() ? 'دفع مباشر مع التاجر' : 'Direct payment to the seller';
        if (o.paymentStatus === 'paid' || o.escrowHeld) return isAr() ? 'مدفوع (محجوز بالمنصة)' : 'Paid (held by the platform)';
        return isAr() ? 'لم يُدفع بعد' : 'Not paid yet';
    }

    /** [label, value] rows of one order — the single source for the printed sheet and the share text */
    function rows(o, withContact) {
        const ar = isAr(), i = o.shippingInfo || {}, r = [];
        r.push([ar ? 'رقم الطلب' : 'Order no.', '#' + shortId(o)]);
        r.push([ar ? 'التاريخ' : 'Date', fmtDate(o.createdAt)]);
        r.push([ar ? 'الحالة' : 'Status', statusText(o)]);
        r.push([o.listingType === 'product' ? (ar ? 'المنتج' : 'Product') : (ar ? 'الخدمة' : 'Service'), o.serviceTitle || '—']);
        if (o.selectedFields && Object.keys(o.selectedFields).length) {
            r.push([ar ? 'الاختيارات' : 'Options', Object.values(o.selectedFields).map(f => (f.label || '') + ': ' + (f.value || '')).join(' — ')]);
        }
        r.push([ar ? 'السعر' : 'Price', money(o.price)]);
        if (Number(o.shippingFee) > 0) r.push([ar ? 'الشحن' : 'Shipping', money(o.shippingFee)]);
        if (Number(o.shippingFee) > 0) r.push([ar ? 'الإجمالي' : 'Total', money((Number(o.price) || 0) + (Number(o.shippingFee) || 0))]);
        r.push([ar ? 'الدفع' : 'Payment', payText(o)]);
        if (Number(o.codAmount) > 0) r.push([ar ? 'المطلوب تحصيله عند الاستلام' : 'Cash on delivery', money(o.codAmount)]);
        r.push([ar ? 'العميل' : 'Customer', o.buyerName || i.fullName || '—']);
        if (withContact) {
            if (i.fullName && i.fullName !== o.buyerName) r.push([ar ? 'اسم المستلم' : 'Recipient', i.fullName]);
            if (i.phone) r.push([ar ? 'الهاتف' : 'Phone', i.phone]);
            if (i.address) r.push([ar ? 'العنوان' : 'Address', i.address]);
            if (i.notes) r.push([ar ? 'ملاحظات' : 'Notes', i.notes]);
        }
        r.push([ar ? 'التاجر / مقدم الخدمة' : 'Seller', o.sellerName || '—']);
        if (o.carrier || o.trackingNumber) r.push([ar ? 'الشحن' : 'Shipping', [o.carrier, o.trackingNumber].filter(Boolean).join(' — ')]);
        if (o.requestDetails) r.push([ar ? 'تفاصيل الطلب' : 'Request details', o.requestDetails]);
        if (o.requestDeadline) r.push([ar ? 'الميعاد' : 'Deadline', o.requestDeadline]);
        if (o.requestBudget) r.push([ar ? 'الميزانية' : 'Budget', o.requestBudget]);
        return r;
    }

    function blockHtml(o, withContact) {
        return `<section class="op-order"><table class="op-table"><tbody>${rows(o, withContact).map(x =>
            `<tr><th>${esc(x[0])}</th><td>${esc(x[1])}</td></tr>`).join('')}</tbody></table></section>`;
    }

    function layer() {
        let el = document.getElementById('printLayer');
        if (!el) { el = document.createElement('div'); el.id = 'printLayer'; el.setAttribute('aria-hidden', 'true'); document.body.appendChild(el); }
        el.setAttribute('dir', isAr() ? 'rtl' : 'ltr');
        return el;
    }
    function printHtml(html) {
        const el = layer();
        el.innerHTML = html;
        document.body.classList.add('is-printing');
        const done = () => { document.body.classList.remove('is-printing'); el.innerHTML = ''; window.removeEventListener('afterprint', done); };
        window.addEventListener('afterprint', done);
        setTimeout(() => { try { window.print(); } catch (_) { done(); } }, 60);
    }

    function head(title, sub) {
        const site = isAr() ? 'مول الخدمات' : 'Mall Services';
        return `<header class="op-head"><b>${esc(site)}</b><h1>${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</header>`;
    }

    /** one order → print dialog */
    function printOrder(o, withContact) {
        if (!o) return;
        printHtml(head((isAr() ? 'طلب #' : 'Order #') + shortId(o), fmtDate(Date.now())) + blockHtml(o, withContact !== false));
    }
    /** many orders (e.g. today's) → one printed report with every order's details */
    function printMany(list, title) {
        if (!list || !list.length) { toast(isAr() ? 'مفيش طلبات للطباعة' : 'No orders to print', 'warning'); return; }
        const total = list.reduce((t, o) => t + (Number(o.price) || 0) + (Number(o.shippingFee) || 0), 0);
        const sub = (isAr() ? 'عدد الطلبات: ' : 'Orders: ') + list.length + ' — ' + (isAr() ? 'الإجمالي: ' : 'Total: ') + money(total) + ' — ' + fmtDate(Date.now());
        printHtml(head(title || (isAr() ? 'طلبات اليوم' : "Today's orders"), sub) + list.map(o => blockHtml(o, true)).join(''));
    }

    /** share text. The recipient's phone/address are included only when the sharer asks for them (the seller forwarding to a courier). */
    function shareText(o, withContact) {
        return rows(o, withContact).map(x => x[0] + ': ' + x[1]).join('\n');
    }
    async function share(o, withContact) {
        if (!o) return;
        const url = location.origin + '/#workspace-' + o.id, title = (isAr() ? 'طلب #' : 'Order #') + shortId(o);
        const text = shareText(o, !!withContact);
        if (navigator.share) {
            try { await navigator.share({ title, text, url }); return; }
            catch (e) { if (e && e.name === 'AbortError') return; }
        }
        try { await navigator.clipboard.writeText(text + '\n' + url); toast(isAr() ? 'تم نسخ تفاصيل الطلب — الصقها في أي مكان' : 'Order details copied', 'success'); }
        catch (_) { window.open('https://wa.me/?text=' + encodeURIComponent(text + '\n' + url), '_blank', 'noopener'); }
    }

    const cur = () => (window.AppState && AppState.currentOrder) || null;
    const isSellerOf = (o) => !!(o && AppState.currentUser && o.sellerId === AppState.currentUser.uid);

    window.OrderPrint = {
        printOrder, printMany, share, shareText, rows,
        printCurrent() { const o = cur(); printOrder(o, true); },
        shareCurrent() { const o = cur(); share(o, isSellerOf(o)); },
    };
})();
