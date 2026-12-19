/**
 * js/delivery-ask.js — «هل وصلك طلبك؟» banner in the buyer's orders list (مشترياتي).
 * The cron (functions/api/delivery-followup.js) stamps order.deliveryAsk1At once the merchant's delivery period has
 * passed; this banner lets the buyer answer. «Received» on a delivered order opens the normal confirm-receipt flow,
 * which then asks for the store rating (js/escrow.js → ReviewsUI).
 */
(function () {
    'use strict';
    const isAr = () => !window.AppState || AppState.language !== 'en';
    const OPEN = ['payment_held', 'in_progress', 'revision', 'delivered'];
    const toast = (m, t) => { if (typeof showToast === 'function') showToast(m, t || 'info'); };

    const DeliveryAsk = {
        bannerHtml(order, isBuyer) {
            if (!isBuyer || !order || !order.deliveryAsk1At || order.deliveryAnswer === 'received') return '';
            if (!OPEN.includes(order.status)) return '';
            const ar = isAr(), id = String(order.id || '').replace(/[^A-Za-z0-9_-]/g, '');
            return `<div class="w-full bg-amber-50 border border-amber-200 rounded-2xl p-3 flex items-center gap-3 flex-wrap">
              <span class="text-sm font-bold text-amber-900 flex-1"><i class="fa-solid fa-box me-1"></i>${ar ? 'انتهت مدة التسليم — هل وصلك الطلب؟' : 'Delivery period is over — did your order arrive?'}</span>
              <button data-on-click="DeliveryAsk.answer('${id}', true)" class="text-xs px-3 py-2 bg-green-600 text-white rounded-xl font-bold">${ar ? 'وصلني' : 'Received'}</button>
              <button data-on-click="DeliveryAsk.answer('${id}', false)" class="text-xs px-3 py-2 bg-white border border-amber-300 text-amber-800 rounded-xl font-bold">${ar ? 'لسه' : 'Not yet'}</button>
            </div>`;
        },
        async answer(orderId, received) {
            const ar = isAr();
            try {
                if (typeof showLoading === 'function') showLoading();
                const r = await window.secureApiCall('/api/delivery-followup', 'answer', { orderId, received: !!received });
                if (typeof hideLoading === 'function') hideLoading();
                if (received && r && r.status === 'delivered' && window.EscrowManager) { return window.EscrowManager.confirmDelivery(orderId); }
                toast(received
                    ? (ar ? 'تمام، بلغنا التاجر عشان يقفل الطلب. هتقدر تقيّم المتجر بعد القفل.' : 'Thanks — the seller was asked to close the order. You can rate the store afterwards.')
                    : (ar ? 'تمام، هنبلّغ التاجر ونرجع نسألك بكرة.' : 'OK — the seller was notified and we will ask again tomorrow.'), 'success');
                if (window.OrdersManager && OrdersManager.loadOrders) OrdersManager.loadOrders();
            } catch (e) {
                if (typeof hideLoading === 'function') hideLoading();
                toast((e && e.message) || 'Error', 'error');
            }
        }
    };
    window.DeliveryAsk = DeliveryAsk;
})();
