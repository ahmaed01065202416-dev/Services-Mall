/**
 * ============================================================================
 * REQUEST-SYSTEM.JS — Service Request Flow (No Payment)
 * Opens a request modal → creates order in Firestore → opens chat workspace
 * ============================================================================
 */
(function () {
    'use strict';

    // Currently selected service for the pending request
    let _pendingService = null;
    // When true, submitRequest() skips the seller-approval step: the order
    // is created already ACCEPTED and payment starts immediately (System 2:
    // "pay + brief together"). When false (default), it's the classic
    // request → seller approves → buyer pays flow (System 1).
    let _instantMode = false;

    // ── Direct-sale commission (functions/api/dues.js) ───────────────────────
    // Called right after an order document is created. 'direct' = the customer pays the merchant himself (the site
    // books the commission and may HOLD the order — hidden from the merchant — when his unpaid commission hit the limit).
    // On any failure it answers 'online', i.e. the previous behaviour.
    async function _bookDues(orderId) {
        // bounded: a slow server must never freeze the buyer's screen. 'unknown' = no answer in time → the order exists, send him to «طلباتي».
        try { if (window.DuesClient) return await _withTimeout(window.DuesClient.afterOrderCreated(orderId), 15000, { mode: 'unknown', held: false }); } catch (_) { /* keep old flow */ }
        return { mode: 'online', held: false };
    }
    function _withTimeout(p, ms, fallback) {
        return Promise.race([Promise.resolve(p).catch(() => fallback), new Promise(r => setTimeout(() => r(fallback), ms))]);
    }
    // Chat link + first message. Always run through here: the caller waits at most `waitMs`, the work itself continues in the
    // background (before, a stalled Realtime Database froze the whole order screen until the user refreshed).
    function _postChatBrief(orderId, payload, waitMs) {
        const job = (async () => {
            try {
                if (!window.rtdb) return;
                await _linkChatViaServer(orderId);
                window.rtdb.ref(`chats/${orderId}/messages`).push(payload).catch(e => console.error('[RequestSystem] chat brief failed:', e));
            } catch (e) { console.error('[RequestSystem] chat link failed (order was still created):', e); }
        })();
        return _withTimeout(job, waitMs || 6000, null);
    }
    // After the order exists: direct payment details / online payment / «طلباتي» when the answer did not arrive.
    function _afterOrder(orderId, dues, isAr, opts) {
        opts = opts || {};
        if (dues.mode === 'direct' && window.DuesClient) { window.DuesClient.showDirectPay(orderId, !!dues.held, dues.payInfo); return Promise.resolve(); }
        if (dues.mode === 'unknown') {
            showToast(isAr ? 'تم إنشاء طلبك — تابعه من «مشترياتي»' : 'Your order was created — follow it in My Purchases', 'success', 4000);
            navigateTo('orders'); return Promise.resolve();
        }
        if (window.PaymentSystem) return window.PaymentSystem.payForOrder(orderId);
        navigateTo('orders'); return Promise.resolve();
    }

    // ── Link the buyer on the RTDB chat node through the server ──────────────
    // ⚠️ FIXED: this file used to do `rtdb.ref('chats/<id>/buyerId').set(uid)`
    // straight from the browser, but database.rules.json sets `.write: false`
    // on buyerId/sellerId (only functions/api/link-chat-participant.js may
    // write them, after checking the real order). The write was always denied,
    // so the very next `messages.push()` was denied too — the buyer's request
    // brief / product-order card NEVER reached the chat (the catch block just
    // logged it and moved on). The order doc already exists when this runs, so
    // the endpoint can verify it.
    async function _linkChatViaServer(orderId) {
        const delays = [0, 500, 1500];
        let lastErr = null;
        for (const d of delays) {
            if (d) await new Promise(r => setTimeout(r, d));
            try {
                const idToken = await window.auth.currentUser.getIdToken();
                const resp = await fetch('/api/link-chat-participant', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + idToken },
                    body: JSON.stringify({ orderId }),
                });
                const data = await resp.json().catch(() => ({}));
                if (resp.ok && data.success) return true;
                lastErr = new Error(data.error || ('HTTP ' + resp.status));
            } catch (e) { lastErr = e; }
        }
        throw lastErr || new Error('chat link failed');
    }

    /**
     * Open the request modal for a given service object
     * service = { id, title, price, image, sellerId, sellerName, deliveryDays }
     */
    function openRequestModal(service) {
        _instantMode = false;
        if (!_openModalCommon(service)) return;
        const title = document.getElementById('requestModalTitle');
        const info  = document.getElementById('requestModalInfo');
        const btn   = document.getElementById('submitRequestBtn');
        if (title) title.textContent = 'طلب الخدمة';
        if (info)  info.textContent  = 'اكتب تفاصيل ما تحتاجه وسيصل طلبك مباشرةً لمقدم الخدمة، ثم تنطلق المحادثة بينكما فوراً. الدفع بيبقى متاح بس بعد ما يوافق على طلبك.';
        if (btn)   btn.innerHTML     = '<i class="fa-solid fa-paper-plane"></i> إرسال الطلب وبدء المحادثة';
        openModal('requestServiceModal');
    }

    /**
     * Open the SAME modal but in "instant" mode — no approval wait: submitting
     * creates the order already accepted and takes the buyer straight to
     * payment, with their brief attached for the seller to see once paid.
     */
    function openInstantModal(service) {
        _instantMode = true;
        if (!_openModalCommon(service)) return;
        const title = document.getElementById('requestModalTitle');
        const info  = document.getElementById('requestModalInfo');
        const btn   = document.getElementById('submitRequestBtn');
        const online = !!(window.DuesClient && window.DuesClient.online());
        if (title) title.textContent = online ? 'اطلب وادفع الآن' : 'اطلب الآن';
        if (info)  info.textContent  = online
            ? ('اكتب تفاصيل طلبك، وهتنتقل على طول لصفحة الدفع — البائع هيبدأ الشغل فور ما يوصله الطلب والدفع مع بعض.' + (window.ESCROW_ENABLED === true ? ' فلوسك هتفضل محجوزة في الضمان لحد ما تستلم وتأكد.' : ''))
            : 'اكتب تفاصيل طلبك، وهتظهرلك بيانات الدفع اللي حدّدها التاجر. الدفع بينك وبينه مباشرة والمنصة مش طرف فيه. تابع معاه من المحادثة.';
        if (btn)   btn.innerHTML     = online ? '<i class="fa-solid fa-lock"></i> إرسال الطلب والدفع الآن' : '<i class="fa-solid fa-paper-plane"></i> إرسال الطلب';
        openModal('requestServiceModal');
    }

    // Shared setup for both modal modes — validates login, resets the form,
    // fills in the service name, and stores the pending service.
    function _openModalCommon(service) {
        if (!AppState.currentUser) {
            showToast(AppState.language === 'en' ? 'Please login first' : 'يرجى تسجيل الدخول أولاً', 'warning');
            navigateTo('login');
            return false;
        }
        if (!service || !service.id) { showToast(AppState.language === 'en' ? 'Error: incomplete service data' : 'خطأ: بيانات الخدمة غير مكتملة', 'error'); return false; }

        if (AppState.currentUser.uid === service.sellerId) {
            showToast(AppState.language === 'en' ? 'This is your own service' : 'لا يمكنك طلب خدمتك الخاصة', 'warning');
            return false;
        }

        _pendingService = service;

        const details  = document.getElementById('requestDetails');
        const deadline = document.getElementById('requestDeadline');
        const budget   = document.getElementById('requestBudget');
        if (details)  details.value  = '';
        if (deadline) deadline.value = '';
        if (budget)   budget.value   = '';

        const nameEl = document.getElementById('requestServiceName');
        if (nameEl) nameEl.textContent = service.title || '';
        // Digital service providers say what they need from the buyer — show it right above the brief box so the brief covers it.
        if (details && details.parentNode) {
            let nb = document.getElementById('requestClientNeeds');
            if (!nb) { nb = document.createElement('div'); nb.id = 'requestClientNeeds'; details.parentNode.insertBefore(nb, details); }
            nb.innerHTML = service.clientNeeds
                ? `<div class="mb-2 rounded-xl border border-purple-200 bg-purple-50 text-purple-900 text-xs p-3"><b><i class="fa-solid fa-clipboard-list me-1"></i>${AppState.language === 'en' ? 'The provider needs from you:' : 'مقدم الخدمة محتاج منك:'}</b> ${escapeHtml(service.clientNeeds)}</div>` : '';
        }

        closeModal('serviceModal');
        return true;
    }

    /**
     * Submit the request: create Firestore order → open workspace chat
     */
    async function submitRequest() {
        let service = _pendingService;
        if (!service) return;

        const user    = AppState.currentUser;
        const isAr    = AppState.language !== 'en';
        if (!user) { showToast(isAr ? 'يرجى تسجيل الدخول أولاً' : 'Please login first', 'warning'); return; }

        const details  = document.getElementById('requestDetails')?.value?.trim();
        const deadline = document.getElementById('requestDeadline')?.value?.trim();
        const budget   = document.getElementById('requestBudget')?.value?.trim();

        if (!details) {
            showToast(isAr ? 'يرجى كتابة تفاصيل الطلب' : 'Please write the request details', 'warning');
            document.getElementById('requestDetails')?.focus();
            return;
        }

        // ⚠️ ADDED: same off-platform contact/payment scan used on listings and
        // the order chat — a buyer's request brief is free text too and was
        // never checked before this.
        {
            const leakKind = window.scanForContactLeak(details);
            if (leakKind) {
                window.flagSuspiciousContent({ userId: user.uid, source: 'request_brief', serviceId: service.id }, details, leakKind);
                showToast(window.contactLeakWarning(isAr), 'error');
                return;
            }
        }

        if (window.scanFieldsForProhibited && window.scanFieldsForProhibited([details])) { showToast(window.prohibitedTextWarning(isAr), 'error'); return; }

        if (service.sellerId && service.sellerId === user.uid) {
            showToast(isAr ? 'ده إعلانك انت — مينفعش تطلب من نفسك. جرّب بحساب عميل تاني' : 'This is your own listing — you cannot order from yourself', 'warning');
            return;
        }

        const btn = document.getElementById('submitRequestBtn');
        let instant = _instantMode;
        if (btn) { btn.disabled = true; btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${isAr ? (instant ? 'جاري التجهيز...' : 'جاري الإرسال...') : 'Sending...'}`; }

        try {
            showLoading(isAr ? (instant ? 'جاري إنشاء الطلب...' : 'جاري إنشاء الطلب...') : 'Creating request...');

            // The card/modal data can be stale (price edited, listing switched from instant to request-first, seller changed).
            // firestore.rules compare sellerId / price / orderMode with the LIVE listing, so read it fresh and use it.
            try {
                const liveSnap = await window.db.collection(COLLECTIONS.SERVICES).doc(service.id).get();
                if (!liveSnap.exists) { hideLoading(); showToast(isAr ? 'الإعلان ده اتحذف أو مش متاح' : 'This listing is no longer available', 'error'); return; }
                const live = liveSnap.data();
                if (live.sellerId === user.uid) { hideLoading(); showToast(isAr ? 'ده إعلانك انت — مينفعش تطلب من نفسك' : 'You cannot order your own listing', 'warning'); return; }
                await StoreIdentity.prime([StoreIdentity.idOf(live)]);   // the order shows the STORE's name, never the owner's
                service = Object.assign({}, service, { sellerId: live.sellerId, sellerName: StoreIdentity.nameOf(live) || '', price: live.price, title: live.title || service.title, deliveryDays: live.deliveryDays || service.deliveryDays });
                if (instant && !(live.listingType === 'product' || live.orderMode === 'instant')) instant = false;   // rules: 'accepted' start only for instant listings
            } catch (_) { /* offline read: fall through with the modal's data */ }

            // Build order document
            const orderId = generateId('ord_');
            const now     = serverTimestamp();

            const orderData = {
                id:            orderId,
                serviceId:     service.id,
                serviceTitle:  service.title  || '',
                serviceImage:  getServiceImage(service),
                sellerId:      service.sellerId  || '',
                sellerName:    service.sellerName || '',
                buyerId:       user.uid,
                buyerName:     user.displayName || user.email || (isAr ? 'عميل' : 'Customer'),
                buyerAvatar:   user.photoURL || '',
                price:         service.price || 0,
                deliveryDays:  service.deliveryDays || 3,
                // Instant mode (System 2 — "pay + brief together"): skip the
                // approval wait, order goes straight to ACCEPTED so
                // PaymentSystem.payForOrder() can take the buyer to payment
                // immediately. Request-first mode (System 1) stays PENDING
                // until the seller explicitly accepts.
                status:        instant ? ORDER_STATUS.ACCEPTED : ORDER_STATUS.PENDING,
                // Request details (brief) — kept either way so the seller has
                // the buyer's brief once they open the order.
                requestDetails: details,
                requestDeadline: deadline || '',
                requestBudget:   budget   || '',
                orderMode:      instant ? 'instant' : 'request_first',
                createdAt:     now,
                updatedAt:     now,
                lastMessageAt: now,
            };
            // firestore.rules require paymentStatus == 'no_payment' on EVERY new order (instant ones included) —
            // without it the create was denied and the order never reached «طلباتي» nor the merchant.
            orderData.paymentStatus = 'no_payment';

            // Write order to Firestore
            await window.db.collection(COLLECTIONS.ORDERS).doc(orderId).set(orderData);
            const dues = await _bookDues(orderId);            // direct-sale: commission booked / order possibly held

            // ⚠️ FIXED: the order above is already saved at this point. Below,
            // the RTDB chat message used to run un-guarded — any failure there
            // (Realtime Database not provisioned, a rules denial, a network
            // blip, an ad-blocker on firebaseio.com) threw out to the outer
            // catch, which showed "حدث خطأ حاول مرة أخرى" as if NOTHING had
            // happened. The buyer would then resubmit, creating a duplicate
            // order for a request that had actually already gone through.
            // Chat/notification failures are now non-fatal, same as the
            // notification block already correctly does below.
            if (!dues.held) {
                // Send first message in chat — a structured request-brief card (bounded wait, see _postChatBrief)
                await _postChatBrief(orderId, {
                    senderId:   user.uid,
                    senderName: user.displayName || user.email || 'عميل',
                    type:       'request_brief',
                    details,
                    deadline:   deadline || '',
                    budget:     budget || '',
                    readBy:     { [user.uid]: true },
                    createdAt:  firebase.database.ServerValue.TIMESTAMP,
                });
            }

            // Notify the seller (direct-sale orders are announced by the server — and never for a held order)
            try {
                if (dues.mode === 'direct') throw new Error('notified by /api/dues');
                await window.db.collection(COLLECTIONS.NOTIFICATIONS).add({
                    userId:    service.sellerId,
                    type:      instant ? 'new_order' : 'new_request',
                    title:     instant ? (isAr ? '💰 طلب جديد مدفوع!' : '💰 New paid order!') : (isAr ? 'طلب خدمة جديد' : 'New Service Request'),
                    body:      instant
                        ? (isAr ? `${escapeHtml(user.displayName || 'عميل')} دفع وطلب خدمة "${escapeHtml(service.title || '')}" — تقدر تبدأ التنفيذ`
                                : `${escapeHtml(user.displayName || 'Client')} paid for "${escapeHtml(service.title || '')}" — you can start work`)
                        : (isAr ? `${escapeHtml(user.displayName || 'عميل')} طلب خدمة "${escapeHtml(service.title || '')}"`
                                : `${escapeHtml(user.displayName || 'Client')} requested "${escapeHtml(service.title || '')}"`),
                    orderId,
                    read:      false,
                    createdAt: now,
                });
            } catch(_) { /* notifications non-critical */ }

            hideLoading();
            closeModal('requestServiceModal');
            _pendingService = null;
            _instantMode = false;

            if (dues.held || (instant && dues.mode !== 'online')) {
                // direct-sale (or a held order): the buyer pays the merchant himself — show the details at once
                showToast(isAr ? 'تم استلام طلبك — الدفع مباشرة مع التاجر' : 'Order received — pay the merchant directly', 'success', 2500);
                await _afterOrder(orderId, dues.held ? { ...dues, mode: 'direct' } : dues, isAr);
                return;
            }
            if (instant) {
                showToast(isAr ? 'تم إنشاء الطلب — انتقل للدفع الآن' : 'Order created — proceeding to payment', 'success', 2500);
                await _afterOrder(orderId, dues, isAr);
                return;
            }

            showToast(
                isAr ? 'تم إرسال طلبك! جاري فتح المحادثة...' : 'Request sent! Opening chat...',
                'success',
                3000
            );

            // Navigate to the chat workspace
            if (typeof openWorkspace === 'function') {
                openWorkspace(orderId);
            } else {
                navigateTo('orders');
            }

        } catch (err) {
            hideLoading();
            console.error('[RequestSystem]', err);
            const denied = err && (err.code === 'permission-denied' || /permission/i.test(err.message || ''));
            showToast(denied ? (isAr ? 'مش مسموح بإنشاء الطلب ده. اتأكد إنك مسجّل دخول بحساب عميل وإن الإعلان لسه متاح، وحدّث الصفحة وجرّب تاني' : 'Order not allowed. Make sure you are signed in as a customer and the listing is still available, then refresh and retry')
                              : (isAr ? 'حدث خطأ، حاول مرة أخرى' : 'Error, please try again'), 'error');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = instant
                    ? '<i class="fa-solid fa-lock"></i> إرسال الطلب والدفع الآن'
                    : `<i class="fa-solid fa-paper-plane"></i> ${isAr ? 'إرسال الطلب وبدء المحادثة' : 'Send request & start chat'}`;
            }
        }
    }

    // ── AI Brief Assistant ────────────────────────────────────────────────────
    function openBriefAssistant() {
        const box = document.getElementById('briefAssistantBox');
        if (box) box.classList.toggle('hidden');
    }

    async function generateBrief() {
        const isAr    = AppState.language !== 'en';
        if (!AppState.currentUser) { showToast(isAr ? 'يرجى تسجيل الدخول أولاً' : 'Please login first', 'warning'); return; }
        const goal    = document.getElementById('briefGoal')?.value?.trim();
        const outcome = document.getElementById('briefOutcome')?.value?.trim();
        const notes   = document.getElementById('briefNotes')?.value?.trim();

        if (!goal && !outcome) {
            showToast(isAr ? 'جاوب على سؤال واحد على الأقل' : 'Answer at least one question', 'warning');
            return;
        }

        const btn = document.getElementById('briefGenBtn');
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> جاري الكتابة...'; }

        try {
            const idToken = window.auth?.currentUser ? await window.auth.currentUser.getIdToken() : '';
            const resp = await fetch('/api/ai-brief', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + idToken },
                body: JSON.stringify({ goal, outcome, notes, serviceTitle: _pendingService?.title || '' }),
            });
            const data = await resp.json();
            if (!resp.ok || !data.brief) throw new Error(data.error || (isAr ? 'تعذر توليد النص' : 'Could not generate text'));

            const details = document.getElementById('requestDetails');
            if (details) details.value = data.brief;
            const box = document.getElementById('briefAssistantBox');
            if (box) box.classList.add('hidden');
            showToast(isAr ? '✅ اتكتب الطلب — تقدر تعدّل فيه براحتك' : '✅ Brief written — feel free to edit it', 'success');
        } catch (err) {
            showToast(err.message, 'error');
        } finally {
            if (btn) { btn.disabled = false; btn.innerHTML = `<i class="fa-solid fa-sparkles"></i> ${isAr ? 'اكتب لي الطلب' : 'Write it for me'}`; }
        }
    }

    // ── Instant product purchase — no request/approval step ───────────────────
    // ⚠️ ADDED: for listingType 'product' (ready-made digital items — templates,
    // e-books, scripts...), the buyer shouldn't have to submit a request and
    // wait for seller approval like a custom service. This creates the order
    // directly at status 'accepted' (firestore.rules only allows that for
    // listingType 'product' — see the comment there) and hands straight off to
    // the existing "pay for an accepted order" flow (PaymentSystem.payForOrder),
    // so it reuses the exact same payment/escrow/dispute protection as every
    // other order — only the request/approval step is skipped, not the
    // buyer/seller protections around the money itself.
    async function buyProductNow(service) {
        const isAr = AppState.language !== 'en';
        if (!AppState.currentUser) {
            showToast(isAr ? 'يرجى تسجيل الدخول أولاً' : 'Please login first', 'warning');
            navigateTo('login');
            return;
        }
        if (!service || !service.id) { showToast(isAr ? 'خطأ: بيانات المنتج غير مكتملة' : 'Error: incomplete product data', 'error'); return; }
        if (AppState.currentUser.uid === service.sellerId) {
            showToast(isAr ? 'لا يمكنك شراء منتجك الخاص' : "You can't buy your own product", 'warning');
            return;
        }

        const user = AppState.currentUser;
        showLoading(isAr ? 'جاري تجهيز طلبك...' : 'Preparing your order...');
        try {
            // ⚠️ ADDED: re-check stock/expiry against the LIVE service doc, not
            // the (possibly stale) card data passed in — stock can change
            // between the buyer loading the page and clicking buy.
            const svcSnap = await window.db.collection(COLLECTIONS.SERVICES).doc(service.id).get();
            const svcData = svcSnap.data();
            if (!svcData) throw new Error(isAr ? 'المنتج لم يعد متاحًا' : 'This product is no longer available');
            if (svcData.sellerId === user.uid) { hideLoading(); showToast(isAr ? 'ده منتجك انت — مينفعش تشتري من نفسك' : 'This is your own product — you cannot buy from yourself', 'warning'); return; }
            // rules compare sellerId + price with the live listing, so use the live values
            await StoreIdentity.prime([StoreIdentity.idOf(svcData)]);   // the order shows the STORE's name, never the owner's
            service = Object.assign({}, service, { sellerId: svcData.sellerId, sellerName: StoreIdentity.nameOf(svcData) || '', price: svcData.price, title: svcData.title || service.title });
            if (svcData.expiryDate && new Date(svcData.expiryDate) < new Date()) {
                hideLoading();
                showToast(isAr ? 'انتهى عرض هذا المنتج' : 'This product offer has expired', 'warning');
                return;
            }
            if (svcData.stockLimit != null && svcData.stockLimit <= 0) {
                hideLoading();
                showToast(isAr ? 'نفدت الكمية المتاحة من هذا المنتج' : 'This product is out of stock', 'warning');
                return;
            }

            const orderId = generateId('ord_');
            await window.db.collection(COLLECTIONS.ORDERS).doc(orderId).set({
                id: orderId,
                serviceId:     service.id,
                serviceTitle:  service.title,
                serviceImage:  getServiceImage(service),
                image:         getServiceImage(service),
                sellerId:      service.sellerId,
                sellerName:    service.sellerName || '',
                buyerId:       user.uid,
                buyerName:     user.displayName || user.email || '',
                buyerAvatar:   user.photoURL || '',
                price:         service.price || 0,
                deliveryDays:  service.deliveryDays || 0,
                listingType:   'product',
                status:        ORDER_STATUS.ACCEPTED,
                paymentStatus: 'no_payment',
                createdAt:     serverTimestamp(),
                updatedAt:     serverTimestamp(),
            });
            const dues = await _bookDues(orderId);

            hideLoading();
            await _afterOrder(orderId, dues, isAr);
        } catch (err) {
            hideLoading();
            console.error('[RequestSystem] buyProductNow failed:', err);
            showToast(isAr ? 'حدث خطأ، حاول مرة أخرى' : 'Something went wrong, please try again', 'error');
        }
    }

    // ── Product order form (buyer details + seller rules + platform terms) ──
    // Replaces the old buyProductNow() direct-to-payment flow: now the buyer
    // fills in shipping/contact details and must agree to the platform's
    // terms + the seller's own rules (if the seller wrote any) before the
    // order is created and payment opens. The actual order creation and
    // payment handoff below reuse buyProductNow()'s logic (stock/expiry
    // re-check against the live doc, ORDER_STATUS.ACCEPTED, straight to
    // PaymentSystem.payForOrder) — only the extra buyer-info collection step
    // in front of it is new.
    let _pendingProduct = null;

    function openProductOrderModal(service) {
        const isAr = AppState.language !== 'en';
        if (!AppState.currentUser) {
            showToast(isAr ? 'يرجى تسجيل الدخول أولاً' : 'Please login first', 'warning');
            navigateTo('login');
            return;
        }
        if (!service || !service.id) { showToast(isAr ? 'خطأ: بيانات المنتج غير مكتملة' : 'Error: incomplete product data', 'error'); return; }
        if (AppState.currentUser.uid === service.sellerId) {
            showToast(isAr ? 'لا يمكنك شراء منتجك الخاص' : "You can't buy your own product", 'warning');
            return;
        }

        _pendingProduct = service;
        const isDigital = service.category === 'digital';

        const nameEl = document.getElementById('productOrderName');
        if (nameEl) nameEl.textContent = service.title || '';

        // ⚠️ ADDED: digital products need no shipping address/phone at all —
        // delivery is automatic right after payment (see saveService's
        // category-based digitalDelivery requirement in services.js).
        document.getElementById('productShippingFields')?.classList.toggle('hidden', isDigital);
        // Seller-defined shipping: free / paid online with the product / cash on delivery
        const shipBox = document.getElementById('productShippingNotice');
        if (shipBox) {
            const fee = Number(service.shippingFee) || 0, cod = service.shippingMode === 'cod';
            shipBox.classList.toggle('hidden', isDigital);
            shipBox.innerHTML = fee <= 0
                ? `<i class="fa-solid fa-truck-fast me-1"></i>${isAr ? 'شحن مجاني' : 'Free shipping'}`
                : cod ? `<i class="fa-solid fa-truck-fast me-1"></i>${isAr ? `الشحن ${formatCurrency(fee)} — بتدفعه كاش للمندوب عند الاستلام (مش داخل في الدفع الآن).` : `Shipping ${formatCurrency(fee)} — pay the courier in cash on delivery (not part of today's payment).`}`
                      : `<i class="fa-solid fa-truck-fast me-1"></i>${isAr ? `الشحن ${formatCurrency(fee)} — بيتدفع أونلاين مع المنتج وبيتضاف للإجمالي.` : `Shipping ${formatCurrency(fee)} — paid online with the product and added to the total.`}`;
        }
        document.getElementById('productDigitalNotice')?.classList.toggle('hidden', !isDigital);

        const rulesBox  = document.getElementById('productSellerRulesBox');
        const rulesText = document.getElementById('productSellerRulesText');
        if (service.orderRules && service.orderRules.trim()) {
            if (rulesText) rulesText.textContent = service.orderRules;
            if (rulesBox)  rulesBox.classList.remove('hidden');
        } else if (rulesBox) {
            rulesBox.classList.add('hidden');
        }

        // ⚠️ ADDED: render the seller's enabled structured fields (size,
        // color, warranty...) as real dropdowns/text inputs instead of
        // leaving everything to the free-text notes box below.
        const fieldsContainer = document.getElementById('productStructuredFields');
        const fields = Array.isArray(service.structuredFields) ? service.structuredFields : [];
        if (fieldsContainer) {
            fieldsContainer.innerHTML = fields.map(f => `
              <div>
                <label class="block text-sm font-black text-gray-700 mb-2">${escapeHtml(f.label)} <span class="text-red-500">*</span></label>
                ${f.type === 'select' && f.options?.length ? `
                  <select class="form-input w-full text-sm" data-field-key="${escapeHtml(f.key)}" data-field-label="${escapeHtml(f.label)}">
                    <option value="">${isAr ? '-- اختر --' : '-- Select --'}</option>
                    ${f.options.map(o => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join('')}
                  </select>`
                : `<input type="text" class="form-input w-full text-sm" data-field-key="${escapeHtml(f.key)}" data-field-label="${escapeHtml(f.label)}" placeholder="${escapeHtml(f.label)}">`}
              </div>`).join('');
        }

        // Pre-fill name/phone from the user's profile if available, but
        // always let them edit — the shipping name isn't always the account
        // name (gifts, family orders, etc.).
        const nameField  = document.getElementById('productBuyerName');
        const phoneField = document.getElementById('productBuyerPhone');
        const addrField  = document.getElementById('productBuyerAddress');
        const notesField = document.getElementById('productBuyerNotes');
        const agreeBox   = document.getElementById('productAgreeRules');
        if (nameField)  nameField.value  = AppState.currentUser.displayName || '';
        if (phoneField) phoneField.value = AppState.currentUser.phone || '';
        if (addrField)  addrField.value  = '';
        ['productBuyerGov', 'productBuyerCity', 'productBuyerLandmark', 'productBuyerAltPhone', 'productBuyerTime'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });   // optional delivery details start empty
        if (notesField) notesField.value = '';
        if (agreeBox)   agreeBox.checked = false;

        openModal('productOrderModal');
    }

    async function submitProductOrder() {
        let service = _pendingProduct;
        if (!service) return;
        const isAr = AppState.language !== 'en';
        const user = AppState.currentUser;
        if (!user) { showToast(isAr ? 'يرجى تسجيل الدخول أولاً' : 'Please login first', 'warning'); return; }

        // ⚠️ ADDED: digital products skip shipping entirely — no name/phone/
        // address needed, delivery is automatic on payment.
        const isDigital = service.category === 'digital';
        const fullName = isDigital ? '' : document.getElementById('productBuyerName')?.value?.trim();
        const phone    = isDigital ? '' : document.getElementById('productBuyerPhone')?.value?.trim();
        const address  = isDigital ? '' : document.getElementById('productBuyerAddress')?.value?.trim();
        const notes    = sanitizeInput(document.getElementById('productBuyerNotes')?.value?.trim() || '', 500);
        const agreed   = document.getElementById('productAgreeRules')?.checked;

        // ⚠️ ADDED: every structured field (size/color/etc.) the seller
        // enabled for this product is required — an order with a picked
        // color but no size (for example) is exactly the ambiguity this
        // feature exists to prevent.
        const fieldInputs = Array.from(document.querySelectorAll('#productStructuredFields [data-field-key]'));
        const selectedFields = {};
        for (const el of fieldInputs) {
            const val = el.value?.trim();
            if (!val) {
                showToast(isAr ? `اختر "${el.dataset.fieldLabel}"` : `Choose "${el.dataset.fieldLabel}"`, 'warning');
                el.focus();
                return;
            }
            selectedFields[el.dataset.fieldKey] = { label: el.dataset.fieldLabel, value: sanitizeInput(val, 100) };
        }

        if (!isDigital) {
            if (!fullName)  { showToast(isAr ? 'اكتب الاسم بالكامل' : 'Enter your full name', 'warning'); document.getElementById('productBuyerName')?.focus(); return; }
            if (!phone)     { showToast(isAr ? 'اكتب رقم الهاتف' : 'Enter your phone number', 'warning'); document.getElementById('productBuyerPhone')?.focus(); return; }
            if (!address)   { showToast(isAr ? 'اكتب عنوان التوصيل بالكامل' : 'Enter your full delivery address', 'warning'); document.getElementById('productBuyerAddress')?.focus(); return; }
        }
        // Optional delivery details (none required). Folded into the address / notes lines every seller screen already shows.
        const _opt = (id, max) => sanitizeInput(document.getElementById(id)?.value?.trim() || '', max);
        const gov = isDigital ? '' : _opt('productBuyerGov', 40), city = isDigital ? '' : _opt('productBuyerCity', 80), landmark = isDigital ? '' : _opt('productBuyerLandmark', 100);
        const altPhone = isDigital ? '' : _opt('productBuyerAltPhone', 20), deliveryTime = isDigital ? '' : _opt('productBuyerTime', 20);
        if (altPhone && !/^[0-9+\s-]{7,20}$/.test(altPhone)) { showToast(isAr ? 'رقم الهاتف البديل غير صحيح' : 'The alternative phone number is not valid', 'warning'); document.getElementById('productBuyerAltPhone')?.focus(); return; }
        if (!agreed)    { showToast(isAr ? 'يجب الموافقة على شروط المنصة والبائع أولاً' : 'You must agree to the platform and seller terms first', 'warning'); return; }

        if (window.scanFieldsForProhibited && window.scanFieldsForProhibited([notes])) { showToast(window.prohibitedTextWarning(isAr), 'error'); return; }

        // ⚠️ ADDED: scan the free-text notes only — NOT phone/address, which
        // are legitimately required here for physical shipping.
        {
            const leakKind = window.scanForContactLeak(notes);
            if (leakKind) {
                window.flagSuspiciousContent({ userId: user.uid, source: 'product_order_notes', serviceId: service.id }, notes, leakKind);
                showToast(window.contactLeakWarning(isAr), 'error');
                return;
            }
        }

        const btn = document.getElementById('submitProductOrderBtn');
        const _payWord = (window.DuesClient && !window.DuesClient.online());
        const _btnLabel = () => `<i class="fa-solid fa-lock"></i> ${_payWord ? (isAr ? 'تأكيد الطلب' : 'Confirm order') : (isAr ? 'تأكيد الطلب والدفع' : 'Confirm order & pay')}`;
        if (btn) { btn.disabled = true; btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${isAr ? 'جاري تجهيز طلبك...' : 'Preparing your order...'}`; }

        showLoading(isAr ? 'جاري إنشاء الطلب...' : 'Creating your order...');
        try {
            // Re-check stock/expiry against the LIVE doc, not the (possibly
            // stale) card data — same protection buyProductNow() had.
            const svcSnap = await window.db.collection(COLLECTIONS.SERVICES).doc(service.id).get();
            const svcData = svcSnap.data();
            if (!svcData) throw new Error(isAr ? 'المنتج لم يعد متاحًا' : 'This product is no longer available');
            if (svcData.sellerId === user.uid) { hideLoading(); showToast(isAr ? 'ده منتجك انت — مينفعش تشتري من نفسك' : 'This is your own product — you cannot buy from yourself', 'warning'); return; }
            // rules compare sellerId + price with the live listing, so use the live values
            await StoreIdentity.prime([StoreIdentity.idOf(svcData)]);   // the order shows the STORE's name, never the owner's
            service = Object.assign({}, service, { sellerId: svcData.sellerId, sellerName: StoreIdentity.nameOf(svcData) || '', price: svcData.price, title: svcData.title || service.title });
            if (svcData.expiryDate && new Date(svcData.expiryDate) < new Date()) {
                hideLoading();
                showToast(isAr ? 'انتهى عرض هذا المنتج' : 'This product offer has expired', 'warning');
                return;
            }
            if (svcData.stockLimit != null && svcData.stockLimit <= 0) {
                hideLoading();
                showToast(isAr ? 'نفدت الكمية المتاحة من هذا المنتج' : 'This product is out of stock', 'warning');
                return;
            }

            const orderId = generateId('ord_');
            // ⚠️ CHANGED: shippingInfo/shippingStatus only apply to physical
            // (non-digital) products now — a digital order has nothing to
            // ship, so it skips both and relies purely on the automatic
            // digitalDelivery flow (functions/api/payment.js) after payment.
            const orderDoc = {
                id: orderId,
                serviceId:     service.id,
                serviceTitle:  service.title,
                serviceImage:  getServiceImage(service),
                image:         getServiceImage(service),
                sellerId:      service.sellerId,
                sellerName:    service.sellerName || '',
                buyerId:       user.uid,
                buyerName:     user.displayName || user.email || '',
                buyerAvatar:   user.photoURL || '',
                price:         service.price || 0,
                deliveryDays:  service.deliveryDays || 0,
                listingType:   'product',
                category:      svcData.category || service.category || '',
                status:        ORDER_STATUS.ACCEPTED,
                paymentStatus: 'no_payment',
                selectedFields: selectedFields,
                sellerOrderRules: svcData.orderRules || '',
                createdAt:     serverTimestamp(),
                updatedAt:     serverTimestamp(),
            };
            if (!isDigital) {
                const addressFull = [address, city, gov, landmark ? (isAr ? 'علامة: ' : 'Landmark: ') + landmark : ''].filter(Boolean).join(' — ');
                const notesFull = [notes, altPhone ? (isAr ? 'هاتف بديل: ' : 'Alt. phone: ') + altPhone : '', deliveryTime ? (isAr ? 'وقت التوصيل: ' : 'Delivery time: ') + deliveryTime : ''].filter(Boolean).join(' | ');   // built AFTER the contact-leak scan of the typed notes
                orderDoc.shippingInfo   = { fullName: sanitizeInput(fullName, 120), phone: sanitizeInput(phone, 30), address: sanitizeInput(addressFull, 600), notes: sanitizeInput(notesFull, 700) };
                orderDoc.shippingStatus = 'processing';
                orderDoc.shippingFee  = Math.max(0, Number(svcData.shippingFee) || 0);      // display copy — the server re-reads it from the listing at payment
                orderDoc.shippingMode = svcData.shippingMode === 'cod' ? 'cod' : 'online';
            } else if (notes) {
                orderDoc.buyerNotes = notes;
            }
            await window.db.collection(COLLECTIONS.ORDERS).doc(orderId).set(orderDoc);
            const dues = await _bookDues(orderId);            // direct-sale: commission booked / order possibly held

            // Post the buyer's shipping details as the first chat message —
            // same "structured brief card" pattern as service requests, so
            // the seller sees it immediately in the order workspace chat.
            // ⚠️ CHANGED: skipped for digital orders — there's no shipping
            // info to show, and the buyer already sees their instant
            // delivery content via the dedicated card in the order page.
            if (!isDigital && !dues.held) {
                await _postChatBrief(orderId, {
                    senderId:   user.uid,
                    senderName: user.displayName || user.email || (isAr ? 'عميل' : 'Customer'),
                    type:       'product_order_brief',
                    fullName: orderDoc.shippingInfo.fullName, phone: orderDoc.shippingInfo.phone,
                    address: orderDoc.shippingInfo.address, notes: orderDoc.shippingInfo.notes,
                    selectedFields: Object.values(selectedFields).map(f => `${f.label}: ${f.value}`).join(' · '),
                    readBy:     { [user.uid]: true },
                    createdAt:  firebase.database.ServerValue.TIMESTAMP,
                });
            }

            hideLoading();
            closeModal('productOrderModal');
            if (btn) { btn.disabled = false; btn.innerHTML = _btnLabel(); }   // the next order starts from a clean button
            await _afterOrder(orderId, dues, isAr);
        } catch (err) {
            hideLoading();
            if (btn) { btn.disabled = false; btn.innerHTML = _btnLabel(); }
            console.error('[RequestSystem] submitProductOrder failed:', err);
            showToast(err.message || (isAr ? 'حدث خطأ، حاول مرة أخرى' : 'Something went wrong, please try again'), 'error');
        }
    }

    // ── Expose ────────────────────────────────────────────────────────────────
    window.RequestSystem = { openRequestModal, openInstantModal, submitRequest, openBriefAssistant, generateBrief, buyProductNow, openProductOrderModal, submitProductOrder };

    console.log('✅ RequestSystem loaded — No-payment request flow');
})();
