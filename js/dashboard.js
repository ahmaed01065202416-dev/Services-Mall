/**
 * ============================================================================
 * DASHBOARD.JS v4.0 — Full Admin Control · Seller · Buyer · Wallet
 * ============================================================================
 */
(function () {
    'use strict';

    // ══════════════════════════════════════════════════════════════════════════
    // DASHBOARD MANAGER
    // ══════════════════════════════════════════════════════════════════════════

        /* Admin screens read WHOLE collections (users / services / orders / escrow / transactions) to compute totals — every
         * click re-billed the entire platform as Firestore reads. Reads are now shared for 5 minutes across the overview,
         * analytics and broadcast screens (same numbers, up to 5 min old; reloading the page always refetches). */
        const _adminReadCache = {};
        async function adminReadAll(key, makeQuery) {
            const hit = _adminReadCache[key];
            if (hit && Date.now() - hit.t < 300000) return hit.snap;
            const snap = await makeQuery().get();
            _adminReadCache[key] = { t: Date.now(), snap };
            return snap;
        }
        window.adminReadAll = adminReadAll;   // used by the admin dashboard (admin-tools/admin-dashboard.js)

        const DashboardManager = {

        async initDashboardPage() {
            const container = document.getElementById('dashboardContent');
            if (!container) return;
            const user = AppState.currentUser;
            if (!user) {
                container.innerHTML = `<div class="text-center py-20"><button data-on-click="navigateTo('login')" class="btn-primary px-8">${t('auth.login')}</button></div>`;
                return;
            }
            const role = user.role;
            if (role === 'admin')  { this.renderAdminDashboard(container);  return; }
            if (role === 'seller') { this.renderSellerDashboard(container); return; }
            this.renderBuyerDashboard(container);
        },

        // ── Buyer ─────────────────────────────────────────────────────────────
        renderBuyerDashboard(container) {
            const user = AppState.currentUser, isAr = AppState.language !== 'en', wallet = AppState.wallet || {};
            container.innerHTML = `
            <div>
              <div class="flex items-center justify-between mb-8">
                <div><h1 class="text-2xl font-black text-gray-900">${isAr?`مرحباً، ${escapeHtml(user.displayName?.split(' ')[0]||'')}! 👋`:`Welcome, ${escapeHtml(user.displayName?.split(' ')[0]||'')}! 👋`}</h1>
                  <p class="text-gray-500 text-sm">${isAr?'لوحة المشتري':'Buyer Dashboard'}</p></div>
                <button data-on-click="navigateTo('services')" class="btn-primary px-5 py-2.5 text-sm"><i class="fa-solid fa-plus me-1"></i>${isAr?'طلب خدمة':'Order Service'}</button>
              </div>
              <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
                <div class="bg-white rounded-2xl p-5 shadow-sm border border-gray-100 text-center"><i class="fa-solid fa-bag-shopping text-blue-600 text-2xl mb-2"></i><p id="buyerTotalOrders" class="text-2xl font-black text-gray-900">—</p><p class="text-sm text-gray-500">${isAr?'الطلبات':'Orders'}</p></div>
                <div class="bg-white rounded-2xl p-5 shadow-sm border border-gray-100 text-center"><i class="fa-solid fa-circle-check text-green-600 text-2xl mb-2"></i><p id="buyerCompletedOrders" class="text-2xl font-black text-gray-900">—</p><p class="text-sm text-gray-500">${isAr?'مكتملة':'Completed'}</p></div>
                <div class="bg-white rounded-2xl p-5 shadow-sm border border-gray-100 text-center"><i class="fa-solid fa-wallet text-amber-600 text-2xl mb-2"></i><p class="text-2xl font-black text-gray-900">${formatCurrency(wallet.balance||0)}</p><p class="text-sm text-gray-500">${isAr?'المحفظة':'Wallet'}</p></div>
                <div class="bg-gradient-to-br from-navy-50 to-navy-100 rounded-2xl p-5 border border-navy-200 text-center cursor-pointer hover:border-navy-400 transition" data-on-click="DashboardManager.switchToSellerView()">
  <i class="fa-solid fa-rocket text-navy-600 text-2xl mb-2"></i>
  <p class="font-black text-navy-700 text-sm">${isAr?'انتقل للبيع':'Start Selling'}</p>
  <p class="text-navy-500 text-xs mt-1">${isAr?'لوحة البائع':'Seller View'}</p>
</div>
              </div>
              <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
                <button data-on-click="navigateTo('orders')" class="bg-white rounded-2xl p-5 text-center border border-gray-100 hover:border-navy-300 transition"><i class="fa-solid fa-receipt text-navy-600 text-2xl mb-2"></i><p class="font-bold text-gray-800 text-sm">${t('orders.title')}</p></button>
                <button data-on-click="navigateTo('wallet')" class="bg-white rounded-2xl p-5 text-center border border-gray-100 hover:border-navy-300 transition"><i class="fa-solid fa-wallet text-green-600 text-2xl mb-2"></i><p class="font-bold text-gray-800 text-sm">${t('nav.wallet')}</p></button>
                <button data-on-click="navigateTo('profile')" class="bg-white rounded-2xl p-5 text-center border border-gray-100 hover:border-navy-300 transition"><i class="fa-solid fa-user text-purple-600 text-2xl mb-2"></i><p class="font-bold text-gray-800 text-sm">${t('nav.profile')}</p></button>
                <button data-on-click="navigateTo('services')" class="bg-white rounded-2xl p-5 text-center border border-gray-100 hover:border-navy-300 transition"><i class="fa-solid fa-store text-orange-500 text-2xl mb-2"></i><p class="font-bold text-gray-800 text-sm">${isAr?'تصفح الخدمات':'Browse'}</p></button>
              </div>
              <div class="bg-white rounded-2xl p-5 shadow-sm border border-gray-100"><h3 class="font-black text-gray-900 mb-4">${isAr?'آخر الطلبات':'Recent Orders'}</h3><div id="buyerRecentOrders"></div></div>
            </div>`;
            this._loadBuyerStats();
        },

        async _loadBuyerStats() {
            const user = AppState.currentUser;
            try {
                const snap = await window.db.collection(COLLECTIONS.ORDERS).where('buyerId','==',user.uid).get();
                const orders = snap.docs.map(d=>d.data()), completed = orders.filter(o=>o.status===ORDER_STATUS.COMPLETED).length;
                document.getElementById('buyerTotalOrders').textContent = orders.length;
                document.getElementById('buyerCompletedOrders').textContent = completed;
                const recent = snap.docs.slice(0,5).map(d=>({id:d.id,...d.data()}));
                const c = document.getElementById('buyerRecentOrders');
                if (c) c.innerHTML = recent.length===0 ? `<p class="text-gray-400 text-center py-4">${t('orders.empty')}</p>` : recent.map(o=>`
                  <div class="flex items-center gap-3 py-3 border-b border-gray-50 last:border-0 cursor-pointer hover:bg-gray-50 rounded-xl px-2" data-on-click="openWorkspace('${o.id}')">
                    <div class="flex-1 min-w-0"><p class="font-bold text-gray-900 text-sm truncate">${escapeHtml(o.serviceTitle||'—')}</p><p class="text-xs text-gray-400">${formatDateAr(o.createdAt)}</p></div>
                    <span class="status-badge ${getStatusClass(o.status)} text-xs">${getStatusText(o.status)}</span>
                  </div>`).join('');
            } catch(e) { console.warn('[Buyer]',e.message); }
        },

        // ── Seller ────────────────────────────────────────────────────────────
        async renderSellerDashboard(container) {
            const user = AppState.currentUser, isAr = AppState.language !== 'en';
            // Wrapper with wallet strip + seller dashboard tabs
            container.innerHTML = `
            <div>
              <!-- Header -->
              <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-6 mb-6 border-b border-gray-100">
                <div>
                  <div class="flex items-center gap-3 mb-1 flex-wrap">
                    <h1 class="text-2xl font-black text-gray-900">${isAr?'لوحة تحكم البائع':'Seller Dashboard'}</h1>
                    <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-turquoise-50 text-turquoise-700 border border-turquoise-200">
                      <span class="w-2 h-2 rounded-full bg-turquoise-500 animate-pulse"></span>${isAr?'حساب معتمد':'Verified account'}
                    </span>
                  </div>
                  <p class="text-gray-500 text-sm">${isAr?`أهلاً بعودتك يا`:`Welcome back,`} <span class="font-bold text-gray-800">${escapeHtml(user.displayName?.split(' ')[0]||'')}</span></p>
                </div>
                <div class="flex flex-wrap items-center gap-3">
                  <button data-on-click="ServicesManager.openAddServiceForm('service')" class="flex items-center gap-2 px-4 py-2.5 bg-navy-700 hover:bg-navy-800 text-white rounded-xl font-bold text-sm transition">
                    <i class="fa-solid fa-plus text-xs"></i><span>${isAr?'إضافة خدمة':'Add Service'}</span>
                  </button>
                  <button data-on-click="ServicesManager.openAddServiceForm('product')" class="flex items-center gap-2 px-4 py-2.5 bg-gray-900 hover:bg-gray-800 text-white rounded-xl font-bold text-sm transition">
                    <i class="fa-solid fa-box-archive text-amber-400 text-xs"></i><span>${isAr?'إضافة منتج':'Add Product'}</span>
                  </button>
                  <button data-on-click="WalletManager.openWithdrawForm()" class="flex items-center gap-2 px-4 py-2.5 bg-white hover:bg-gray-50 text-gray-700 border border-gray-200 rounded-xl font-bold text-sm transition">
                    <i class="fa-solid fa-money-bill-transfer text-turquoise-600 text-xs"></i><span>${isAr?'سحب الأرباح':'Withdraw earnings'}</span>
                  </button>
                  <button data-on-click="DashboardManager.switchToBuyerView()" class="flex items-center gap-2 px-3.5 py-2.5 text-xs font-bold text-gray-700 bg-gray-100 hover:bg-gray-200 border border-gray-200 rounded-xl transition">
                    <i class="fa-solid fa-store text-gray-500"></i><span>${isAr?'واجهة المشتري':'Buyer View'}</span>
                  </button>
                </div>
              </div>
              <!-- Full Seller Dashboard -->
              <div id="sellerDashWrapper"></div>
            </div>`;
            // Render the full SellerDash module
            const wrapper = document.getElementById('sellerDashWrapper');
            if (wrapper && window.SellerDash) {
                await window.SellerDash.render(wrapper);
            }
        },

        async loadSellerServices() {
            const user = AppState.currentUser, container = document.getElementById('sellerServicesList');
            if (!container || !user) return;
            const isAr = AppState.language !== 'en';
            try {
                const snap0 = await window.db.collection(COLLECTIONS.SERVICES).where('sellerId','==',user.uid).get();
                const snap = { docs: snap0.docs.filter(d => !d.data().isAffiliate) };   // link products are managed from «متجري» → التسويق
                snap.size = snap.docs.length; snap.empty = !snap.size;
                const cnt = document.getElementById('sellerServicesCount');
                if (cnt) cnt.textContent = snap.size;
                if (snap.empty) { container.innerHTML = `<div class="text-center py-8"><i class="fa-solid fa-layer-group text-gray-200 text-4xl mb-3"></i><p class="text-gray-400">${isAr?'لا توجد خدمات بعد':'No services yet'}</p></div>`; return; }
                container.innerHTML = snap.docs.map(doc => {
                    const s = {id:doc.id,...doc.data()};
                    const editData = JSON.stringify({id:s.id,title:s.title||'',description:s.description||'',category:s.category||'',price:s.price||0,deliveryDays:s.deliveryDays||3,revisions:s.revisions||2,image:s.image||''}).replace(/"/g,'&quot;');
                    return `
                    <div class="flex items-center gap-4 py-3 border-b border-gray-50 last:border-0" data-service-id="${s.id}">
                      <img loading="lazy" decoding="async" src="${getServiceImage(s) || 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=80'}" class="w-12 h-12 rounded-xl object-contain bg-gray-50 flex-shrink-0">
                      <div class="flex-1 min-w-0"><p class="font-bold text-gray-900 truncate">${escapeHtml(s.title||'—')}</p><p class="text-sm text-gray-500">${formatCurrency(s.price||0)} · ${s.orderCount||0} ${isAr?'طلب':'orders'}</p>${(window.ModerationUI&&ModerationUI.isModerated(s))?`<p class="text-xs text-red-600 font-bold mt-1">${escapeHtml(ModerationUI.noticeFor(s))}</p>`:''}</div>
                      <div class="flex gap-2">
                        <button aria-label="تعديل" title="تعديل" data-on-click="navigateTo('add-service', ${editData})" class="w-8 h-8 bg-gray-100 rounded-lg flex items-center justify-center text-gray-600 hover:bg-navy-100 hover:text-navy-600 transition"><i class="fa-solid fa-pen text-xs"></i></button>
                        ${(window.ModerationUI&&ModerationUI.isModerated(s))?'':`<button aria-label="حذف" title="حذف" data-on-click="ServicesManager.deleteService('${s.id}')" class="w-8 h-8 bg-gray-100 rounded-lg flex items-center justify-center text-gray-600 hover:bg-red-100 hover:text-red-600 transition"><i class="fa-solid fa-trash text-xs"></i></button>`}
                      </div>
                    </div>`;
                }).join('');
            } catch(e) { console.warn('[Seller] Services:',e.message); }
        },

        async _loadSellerStats() {
            const user = AppState.currentUser;
            try {
                const ordersSnap = await window.db.collection(COLLECTIONS.ORDERS).where('sellerId','==',user.uid).get();
                const orders = ordersSnap.docs.map(d=>d.data());
                const el = document.getElementById('sellerOrders');
                if (el) el.textContent = orders.length;
                const reviewsSnap = await window.db.collection(COLLECTIONS.REVIEWS).where('sellerId','==',user.uid).get();
                if (!reviewsSnap.empty) {
                    const avg = reviewsSnap.docs.reduce((s,d)=>s+(d.data().rating||0),0)/reviewsSnap.size;
                    const el2 = document.getElementById('sellerRating');
                    if (el2) el2.textContent = avg.toFixed(1);
                }
                const recent = ordersSnap.docs.slice(0,5).map(d=>({id:d.id,...d.data()}));
                const c = document.getElementById('sellerRecentOrders');
                if (c) c.innerHTML = recent.length===0 ? `<p class="text-gray-400 text-center py-4">${t('orders.empty')}</p>` : recent.map(o=>`
                  <div class="flex items-center gap-3 py-3 border-b border-gray-50 last:border-0 cursor-pointer hover:bg-gray-50 rounded-xl px-2" data-on-click="openWorkspace('${o.id}')">
                    <div class="flex-1 min-w-0"><p class="font-bold text-gray-900 text-sm truncate">${escapeHtml(o.serviceTitle||'—')}</p><p class="text-xs text-gray-400">${escapeHtml(o.buyerName||'—')} · ${formatDateAr(o.createdAt)}</p></div>
                    <div class="flex items-center gap-2"><span class="font-black text-navy-700 text-sm">${formatCurrency(o.price||0)}</span><span class="status-badge ${getStatusClass(o.status)} text-xs">${getStatusText(o.status)}</span></div>
                  </div>`).join('');
            } catch(e) { console.warn('[Seller] Stats:',e.message); }
        },

        // ── Admin Dashboard (entry point from /dashboard for admin role) ──────

        async renderAdminDashboard(container) {
            // Admin screens are NOT part of this public script: they are fetched on demand, after the server verified the admin.
            await window.AdminTools.ensureDashboard();
            return window.DashboardManager.renderAdminDashboard(container);
        },

        // ── Role Switching: Buyer ↔ Seller ──────────────────────────────────
        switchToBuyerView() {
            // Temporarily render buyer view without changing Firestore role
            AppState._viewMode = 'buyer';
            const container = document.getElementById('dashboardContent');
            if (container) this.renderBuyerDashboard(container);
            const isAr = AppState.language !== 'en';
            showToast(isAr ? 'تم الانتقال لواجهة المشتري' : 'Switched to Buyer view', 'success');
        },

        switchToSellerView() {
            const user = AppState.currentUser;
            if (!user) return navigateTo('login');
            const isAr = AppState.language !== 'en';
            if (user.role !== 'seller' && user.role !== 'admin') {
                // Upgrade to seller
                AuthManager.upgradeToSeller();
            } else {
                AppState._viewMode = 'seller';
                const container = document.getElementById('dashboardContent');
                if (container) this.renderSellerDashboard(container);
                showToast(isAr ? 'تم الانتقال لواجهة البائع' : 'Switched to Seller view', 'success');
            }
        },

        // ⚠️ REWRITTEN as part of the "Super Admin" visual redesign — now pulls
        // escrow + disputes too (not just users/services/orders) so the KPI
        // row and the escrow compliance bar above the tabs show real numbers
        // instead of the static mock values from the design reference.
        // Commission cards on the admin home (needs the dues system ON; one cheap call to /api/dues adminOverview).
    };

    // ══════════════════════════════════════════════════════════════════════════
    // ADMIN TAB RENDERER — كل تاب بتحكم كامل
    // ══════════════════════════════════════════════════════════════════════════
    // ⚠️ ADDED: admin-only hard delete for an order and/or its chat, callable
    // from anywhere (the admin orders list below, or the order workspace
    // itself) — not nested inside adminTab('orders') so it's available even
    // if that tab was never opened this session. Realtime Database's own
    // security rules have no "admin" concept at all (see database.rules.json
    // — every rule only checks "is this the buyer/seller of THIS chat"), so
    // this can't be done safely with a plain client-side RTDB call — it goes
    // through functions/api/admin-delete.js, which verifies a real Firebase
    // ID token server-side before using service-account credentials to
    // bypass both Firestore's and RTDB's rules at once.
    const WalletManager = {
        initWalletPage() {
            const container = document.getElementById('walletContent');
            if (!container) return;
            const user = AppState.currentUser, isAr = AppState.language !== 'en', wallet = AppState.wallet||{};
            if (!user) { container.innerHTML = `<div class="text-center py-16"><button data-on-click="navigateTo('login')" class="btn-primary">${t('auth.login')}</button></div>`; return; }
            container.innerHTML = `
            <div>
              <h1 class="text-2xl font-black text-gray-900 mb-8">${t('nav.wallet')}</h1>
              <div class="bg-gradient-to-br from-navy-600 to-navy-900 rounded-3xl p-7 text-white mb-8 relative overflow-hidden">
                <div class="absolute top-0 end-0 w-48 h-48 bg-white/5 rounded-full -translate-y-1/4 translate-x-1/4"></div>
                <div class="relative">
                  <p class="text-navy-200 text-sm mb-1">${isAr?'الرصيد المتاح':'Available Balance'}</p>
                  <p class="text-4xl font-black mb-6">${formatCurrency(wallet.balance||0)}</p>
                  <div class="flex gap-3 flex-wrap">
                    <button data-on-click="WalletManager.openWithdrawForm()" class="bg-white text-navy-700 font-black px-6 py-3 rounded-xl hover:bg-navy-50 transition text-sm flex items-center gap-2"><i class="fa-solid fa-money-bill-transfer"></i>${t('dash.withdraw')}</button>
                  </div>
                </div>
              </div>
              <div class="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 mb-8">
                <h3 class="font-black text-gray-900 mb-4">${isAr?'حركة المحفظة (آخر 6 شهور)':'Wallet Activity (last 6 months)'}</h3>
                <div data-style="height:180px"><canvas id="walletChart"></canvas></div>
              </div>
              <div class="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 mb-8" id="mySubscriptions"></div>
              <div class="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 mb-8" id="affiliateCard"></div>
              <div class="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
                <h3 class="font-black text-gray-900 mb-5">${isAr?'سجل المعاملات':'Transaction History'}</h3>
                <div id="walletTransactions"><div class="text-center py-6"><i class="fa-solid fa-spinner fa-spin text-navy-500 text-2xl"></i></div></div>
              </div>
            </div>`;
            this._loadTransactions();
            this._loadAffiliateCard();
            if (window.SubscriptionSystem) SubscriptionSystem.listMine();
        },

        // ── Affiliate referral card (only rendered if admin enabled the program) ──
        async _loadAffiliateCard() {
            const card = document.getElementById('affiliateCard');
            const user = AppState.currentUser;
            if (!card || !user) return;
            const isAr = AppState.language !== 'en';
            try {
                const settingsSnap = await window.db.collection('settings').doc('platform').get();
                const cfg = settingsSnap.exists ? settingsSnap.data() : {};
                if (!cfg.AFFILIATE_ENABLED) { card.remove(); return; }

                const link = `${window.location.origin}${window.location.pathname}?ref=${user.uid}`;
                const referredSnap = await window.db.collection(COLLECTIONS.USERS).where('referredBy','==',user.uid).get().catch(()=>({size:0}));

                card.innerHTML = `
                  <h3 class="font-black text-gray-900 mb-2 flex items-center gap-2"><i class="fa-solid fa-user-plus text-purple-500"></i>${isAr?'ادعُ أصحابك واكسب':'Invite friends & earn'}</h3>
                  <p class="text-xs text-gray-400 mb-4">${isAr?`هتاخد نسبة من عمولة المنصة لأول 5 مبيعات لكل شخص بيسجل من رابطك (${cfg.AFFILIATE_COMMISSION_PERCENT||0}% من عمولة المنصة على كل عملية)`:`You earn a share of the platform fee for the first 5 sales of each person who signs up via your link (${cfg.AFFILIATE_COMMISSION_PERCENT||0}% of the platform fee per order)`}</p>
                  <div class="flex gap-2 mb-3">
                    <input type="text" readonly value="${link}" id="affiliateLinkInput" class="form-input flex-1 text-xs" dir="ltr">
                    <button aria-label="نسخ رابط الإحالة" title="نسخ رابط الإحالة" data-on-click="WalletManager.copyAffiliateLink()" class="btn-secondary px-4 text-sm whitespace-nowrap"><i class="fa-solid fa-copy"></i></button>
                  </div>
                  <p class="text-xs text-gray-500">${isAr?'عدد اللي سجلوا من رابطك':'People who signed up via your link'}: <span class="font-bold text-gray-800">${referredSnap.size||0}</span></p>
                `;
            } catch (e) { card.remove(); }
        },

        copyAffiliateLink() {
            const input = document.getElementById('affiliateLinkInput');
            if (!input) return;
            input.select();
            navigator.clipboard?.writeText(input.value).then(() => {
                showToast(AppState.language==='en' ? 'Link copied!' : 'تم نسخ الرابط!', 'success');
            }).catch(() => document.execCommand('copy'));
        },

        async _loadTransactions() {
            const user = AppState.currentUser, container = document.getElementById('walletTransactions');
            if (!container||!user) return;
            const isAr = AppState.language !== 'en';
            try {
                const snap = await window.db.collection(COLLECTIONS.TRANSACTIONS).where('userId','==',user.uid).orderBy('createdAt','desc').limit(20).get();

                // ⚠️ ADDED: wallet activity chart — grouped from the same 20
                // recent transactions already being fetched (no extra read).
                this._renderWalletChart(snap.docs.map(d => d.data()), isAr);

                if (snap.empty) { container.innerHTML = `<p class="text-gray-400 text-center py-6">${isAr?'لا توجد معاملات':'No transactions yet'}</p>`; return; }
                container.innerHTML = snap.docs.map(doc => {
                    const tx = doc.data(), isEarning = tx.type==='earning';
                    return `<div class="flex items-center gap-4 py-4 border-b border-gray-50 last:border-0">
                      <div class="w-10 h-10 ${isEarning?'bg-green-100':'bg-red-100'} rounded-xl flex items-center justify-center flex-shrink-0"><i class="fa-solid ${isEarning?'fa-arrow-down text-green-600':'fa-arrow-up text-red-500'}"></i></div>
                      <div class="flex-1 min-w-0"><p class="font-bold text-gray-900 text-sm">${escapeHtml(tx.description||(isEarning?(isAr?'أرباح':'Earning'):(isAr?'سحب':'Withdrawal')))}</p><p class="text-xs text-gray-400">${formatDateAr(tx.createdAt)}</p></div>
                      <div class="text-end"><p class="font-black ${isEarning?'text-green-600':'text-red-500'}">${isEarning?'+':'-'}${formatCurrency(tx.amount||0)}</p><p class="text-xs text-gray-400">${tx.status||'—'}</p></div>
                    </div>`;
                }).join('');
            } catch(e) {
                if (e.code==='failed-precondition') container.innerHTML = `<p class="text-gray-400 text-center py-4 text-sm">${isAr?'جاري تهيئة السجل...':'Setting up...'}</p>`;
                else container.innerHTML = `<p class="text-red-400 text-center py-4">${t('general.error')}</p>`;
            }
        },

        _renderWalletChart(txs, isAr) {
            const canvas = document.getElementById('walletChart');
            if (!canvas || !window.Chart) return;

            const months = {};
            txs.forEach(tx => {
                if (!tx.createdAt) return;
                const d = tx.createdAt.toDate ? tx.createdAt.toDate() : new Date(tx.createdAt);
                const key = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
                if (!months[key]) months[key] = { in: 0, out: 0 };
                if (tx.type === 'earning' || tx.type === 'refund') months[key].in += (tx.amount || 0);
                else months[key].out += (tx.amount || 0);
            });
            const sorted = Object.entries(months).sort((a,b) => a[0] > b[0] ? 1 : -1).slice(-6);

            if (window._walletChartInstance) window._walletChartInstance.destroy();
            if (sorted.length === 0) return;

            window._walletChartInstance = new Chart(canvas, {
                type: 'bar',
                data: {
                    labels: sorted.map(([m]) => m),
                    datasets: [
                        { label: isAr ? 'داخل' : 'In',  data: sorted.map(([,v]) => v.in),  backgroundColor: '#0D9488', borderRadius: 6 },
                        { label: isAr ? 'خارج' : 'Out', data: sorted.map(([,v]) => v.out), backgroundColor: '#0F172A', borderRadius: 6 },
                    ],
                },
                options: {
                    responsive: true, maintainAspectRatio: false,
                    plugins: { legend: { position: 'bottom' } },
                    scales: { y: { beginAtZero: true, ticks: { callback: v => formatCurrency(v) } } },
                },
            });
        },

        async openWithdrawForm() {
            const isAr = AppState.language !== 'en', wallet = AppState.wallet||{}, balance = wallet.balance||0;
            if (balance < PLATFORM.MIN_WITHDRAWAL) { showToast(`${isAr?'الحد الأدنى':'Min'}: ${formatCurrency(PLATFORM.MIN_WITHDRAWAL)}`,'warning'); return; }
            // ⚠️ CHANGED (privacy audit): payoutMethod/payoutAccount now live
            // in users/{uid}/private/contact, not the main /users doc.
            let savedMethod = 'bank', savedAccount = '';
            try {
                const privSnap = await window.db.collection(COLLECTIONS.USERS).doc(AppState.currentUser.uid).collection('private').doc('contact').get();
                const priv = privSnap.data() || {};
                if (priv.payoutAccount) { savedMethod = priv.payoutMethod || 'bank'; savedAccount = priv.payoutAccount; }
                else if (AppState.currentUser.payoutAccount) { savedMethod = AppState.currentUser.payoutMethod || 'bank'; savedAccount = AppState.currentUser.payoutAccount; }
            } catch (_) { /* non-critical — falls back to a blank form */ }
            document.getElementById('withdrawModal')?.remove();
            const modal = document.createElement('div');
            modal.id = 'withdrawModal';
            modal.className = 'fixed inset-0 bg-black/70 z-[99999] flex items-center justify-center p-4';
            modal.innerHTML = `
              <div class="bg-white rounded-3xl shadow-2xl w-full max-w-md p-8">
                <h3 class="text-xl font-black text-gray-900 mb-6">${isAr?'طلب سحب':'Withdrawal Request'}</h3>
                ${PLATFORM.WITHDRAWAL_NOTE?`<div class="bg-amber-50 border border-amber-200 rounded-xl p-3 mb-4 text-sm text-amber-700">${PLATFORM.WITHDRAWAL_NOTE}</div>`:''}
                ${PLATFORM.PAYOUT_SCHEDULE_NOTE?`<div class="bg-blue-50 border border-blue-200 rounded-xl p-3 mb-4 text-sm text-blue-700 flex items-start gap-2"><i class="fa-solid fa-calendar-days mt-0.5"></i><span>${escapeHtml(PLATFORM.PAYOUT_SCHEDULE_NOTE)}</span></div>`:''}
                <div class="space-y-4">
                  <div><label class="block text-sm font-bold text-gray-700 mb-2">${isAr?'المبلغ (ج.م)':'Amount (EGP)'}</label>
                    <input type="number" id="withdrawAmount" class="form-input" min="${PLATFORM.MIN_WITHDRAWAL}" max="${Math.min(balance,PLATFORM.MAX_WITHDRAWAL)}" value="${balance}" placeholder="${PLATFORM.MIN_WITHDRAWAL}" data-on-input="WalletManager.updateWithdrawPreview()">
                    <p class="text-xs text-gray-400 mt-1">${isAr?'الرصيد':'Balance'}: ${formatCurrency(balance)} · ${isAr?'الحد الأقصى':'Max'}: ${formatCurrency(PLATFORM.MAX_WITHDRAWAL)}</p></div>
                  <!-- ⚠️ ADDED: net-amount preview — the seller sees exactly what
                       will arrive after the payout provider's transfer fee, before
                       they submit, instead of finding out later. -->
                  <div id="withdrawPreview" class="bg-gray-50 rounded-xl p-3 text-sm ${PLATFORM.WITHDRAWAL_FEE_PERCENT ? '' : 'hidden'}"></div>
                  <div><label class="block text-sm font-bold text-gray-700 mb-2">${isAr?'طريقة الاستلام (داخل مصر فقط حاليًا)':'Payout Method (Egypt only for now)'}</label>
                    <select id="withdrawMethod" class="form-input"><option value="bank" ${savedMethod==='bank'?'selected':''}>${isAr?'تحويل بنكي':'Bank Transfer'}</option><option value="vodafone" ${savedMethod==='vodafone'?'selected':''}>${isAr?'فودافون كاش':'Vodafone Cash'}</option><option value="instapay" ${savedMethod==='instapay'?'selected':''}>InstaPay</option></select></div>
                  <div><label class="block text-sm font-bold text-gray-700 mb-2">${isAr?'تفاصيل الحساب':'Account Details'}</label>
                    <input type="text" id="withdrawAccount" class="form-input" value="${escapeHtml(savedAccount)}" placeholder="${isAr?'رقم الحساب أو المحفظة':'Account or wallet number'}" dir="ltr"></div>
                </div>
                <div class="flex gap-3 mt-6">
                  <button data-on-click="document.getElementById('withdrawModal').remove()" class="btn-secondary flex-1 py-3">${t('general.cancel')}</button>
                  <button data-on-click="WalletManager.submitWithdrawal()" class="btn-primary flex-1 py-3">${isAr?'إرسال الطلب':'Submit'}</button>
                </div>
              </div>`;
            document.body.appendChild(modal);
            WalletManager.updateWithdrawPreview();
        },

        updateWithdrawPreview() {
            const isAr = AppState.language !== 'en';
            const el = document.getElementById('withdrawPreview');
            if (!el) return;
            const amt = parseFloat(document.getElementById('withdrawAmount')?.value) || 0;
            const feePercent = Number(PLATFORM.WITHDRAWAL_FEE_PERCENT) || 0;
            if (!feePercent || amt <= 0) { el.classList.add('hidden'); return; }
            const fee = Number((amt * feePercent / 100).toFixed(2));
            const net = Number((amt - fee).toFixed(2));
            el.classList.remove('hidden');
            el.innerHTML = `
              <div class="flex justify-between text-gray-500"><span>${isAr?'مبلغ السحب':'Withdrawal amount'}</span><span>${formatCurrency(amt)}</span></div>
              <div class="flex justify-between text-gray-500 mt-1"><span>${isAr?'عمولة التحويل':'Transfer fee'} (${feePercent}%)</span><span>-${formatCurrency(fee)}</span></div>
              <div class="flex justify-between font-black text-gray-900 mt-2 pt-2 border-t border-gray-200"><span>${isAr?'هيوصلك صافي':'You will receive'}</span><span>${formatCurrency(net)}</span></div>
            `;
        },

        async submitWithdrawal() {
            const amount = parseFloat(document.getElementById('withdrawAmount')?.value);
            const method = document.getElementById('withdrawMethod')?.value;
            const account = document.getElementById('withdrawAccount')?.value?.trim();
            const isAr = AppState.language !== 'en';
            if (!amount||amount<PLATFORM.MIN_WITHDRAWAL) { showToast(isAr?'المبلغ غير صالح':'Invalid amount','warning'); return; }
            if (!account) { showToast(isAr?'أدخل تفاصيل الحساب':'Enter account details','warning'); return; }
            showLoading();
            try {
                // Balance check + deduction happen server-side (atomic) — the
                // browser can no longer write to /wallets directly.
                const idToken = window.auth && window.auth.currentUser ? await window.auth.currentUser.getIdToken() : '';
                const resp = await fetch('/api/payment', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + idToken },
                    body: JSON.stringify({ action: 'requestWithdrawal', amount, method, accountInfo: sanitizeInput(account) }),
                });
                const data = await resp.json();
                if (!resp.ok || !data.success) throw new Error(data.error || (isAr?'تعذر إرسال الطلب':'Could not submit request'));
                if (AppState.wallet) AppState.wallet.balance = data.newBalance;
                document.getElementById('withdrawModal')?.remove();
                hideLoading();
                const netMsg = data.feeAmount > 0
                    ? (isAr ? `تم إرسال الطلب! هيوصلك صافي ${formatCurrency(data.netAmount)} بعد خصم عمولة التحويل` : `Request submitted! You'll receive ${formatCurrency(data.netAmount)} net after the transfer fee`)
                    : (isAr ? 'تم إرسال طلب السحب!' : 'Request submitted!');
                showToast(netMsg,'success',6000);
            } catch(e) { hideLoading(); showToast(e.message || t('general.error'),'error'); }
        },

        // ⚠️ CHANGED: this used to just flip a status flag with no real meaning
        // (no notification, no distinction from "still pending"). Now it's the
        // admin's actual confirmation that they've sent the money externally
        // (bank transfer / Vodafone Cash / InstaPay) — it closes the request out
        // as 'completed' and notifies the seller with the exact date & time so
        // they have a clear, timestamped record of when they got paid.
        async approveWithdrawal(reqId) {
            const isAr = AppState.language !== 'en';
            showLoading();
            try {
                const snap = await window.db.collection(COLLECTIONS.WITHDRAWALS).doc(reqId).get();
                const req  = snap.data();
                if (!req) throw new Error(isAr?'الطلب غير موجود':'Request not found');
                // ⚠️ ADDED (audit — defense in depth): refuse to re-process a
                // request that isn't still pending, so a double-click (or two
                // admins acting on the same request) can't send a second
                // "your money arrived" notification for one payout.
                if (req.status !== 'pending') { hideLoading(); showToast(isAr?'تم التعامل مع هذا الطلب بالفعل':'This request was already processed','warning'); return; }

                const paidAt = new Date();
                const dateStr = paidAt.toLocaleDateString(isAr?'ar-EG':'en-GB', { year:'numeric', month:'long', day:'numeric' });
                const timeStr = paidAt.toLocaleTimeString(isAr?'ar-EG':'en-GB', { hour:'2-digit', minute:'2-digit' });
                const paidAmount = req.feeAmount ? req.netAmount : req.amount;

                const batch = window.db.batch();
                batch.update(window.db.collection(COLLECTIONS.WITHDRAWALS).doc(reqId), { status:'completed', paidAt: serverTimestamp() });
                batch.set(window.db.collection(COLLECTIONS.NOTIFICATIONS).doc(), {
                    userId: req.userId, type: 'withdrawal_paid',
                    title: isAr ? '💸 تم تحويل أرباحك' : '💸 Your payout was sent',
                    message: isAr
                        ? `تم تحويل ${formatCurrency(paidAmount)} لحسابك يوم ${dateStr} الساعة ${timeStr}`
                        : `${formatCurrency(paidAmount)} was transferred to you on ${dateStr} at ${timeStr}`,
                    read: false, createdAt: serverTimestamp(),
                });
                await batch.commit();

                hideLoading(); showToast(isAr?'تم تسجيل الدفع وإشعار البائع':'Payment recorded and seller notified','success');
                adminTab('withdraw');
            } catch(e) { hideLoading(); showToast(e.message,'error'); }
        },

        async rejectWithdrawal(reqId) {
            const isAr = AppState.language !== 'en';
            showLoading();
            try {
                const snap = await window.db.collection(COLLECTIONS.WITHDRAWALS).doc(reqId).get();
                const req  = snap.data();
                if (!req) throw new Error(isAr?'الطلب غير موجود':'Request not found');
                // ⚠️ ADDED (audit — defense in depth): this credits the wallet
                // back by req.amount, undoing the debit made when the request
                // was created (functions/api/payment.js handleRequestWithdrawal).
                // Only ever safe to do once, for a request that is still
                // 'pending' — refusing anything else stops a request from
                // being rejected twice (crediting the balance back twice for
                // one real debit) or rejected after already being marked paid.
                if (req.status !== 'pending') { hideLoading(); showToast(isAr?'تم التعامل مع هذا الطلب بالفعل':'This request was already processed','warning'); return; }
                await window.db.collection(COLLECTIONS.WALLET).doc(req.userId).update({ balance:increment(req.amount), updatedAt:serverTimestamp() });
                await window.db.collection(COLLECTIONS.WITHDRAWALS).doc(reqId).update({ status:'rejected', processedAt:serverTimestamp() });
                hideLoading(); showToast(AppState.language==='en'?'Rejected':'تم الرفض','info');
                adminTab('withdraw');
            } catch(e) { hideLoading(); showToast(e.message,'error'); }
        },
    };

    // ── Expose ────────────────────────────────────────────────────────────────
    window.DashboardManager = DashboardManager;
    window.DashboardManager.switchToBuyerView  = () => DashboardManager.switchToBuyerView();
    window.DashboardManager.switchToSellerView = () => DashboardManager.switchToSellerView();
    window.WalletManager    = WalletManager;
    window.AdminActions = { deleteOrderOrChat: (a, b) => window.AdminTools.ensureDashboard().then(() => window.AdminActions.deleteOrderOrChat(a, b)) };   // replaced by the real one once loaded
    window.adminTab         = (tab) => window.AdminTools.ensureDashboard().then(() => window.adminTab(tab));   // replaced by the real one once loaded
    window.initDashboardPage  = () => DashboardManager.initDashboardPage();
    window.initWalletPage     = () => WalletManager.initWalletPage();
    window.DashboardManager.loadSellerServices = () => DashboardManager.loadSellerServices();


    // ── initAdminPage — called by navigateTo('admin') ─────────────────────────
    // The admin console (adminTab + every admin screen) lives in admin-tools/admin-dashboard.js and is delivered by /api/admin-tool only
    // to a server-verified admin. A non-admin never receives it, whatever they call from the console.
    window.initAdminPage = function () {
        const user = AppState.currentUser, isAr = AppState.language !== 'en';
        const container = document.getElementById('adminContent');
        if (!container) return;
        if (!user || user.role !== 'admin') {
            container.innerHTML = `<div class="text-center py-20"><i class="fa-solid fa-lock text-gray-300 text-5xl mb-4"></i><h3 class="text-xl font-black text-gray-700">${isAr ? 'هذه الصفحة للمشرفين فقط' : 'Admins only'}</h3></div>`;
            return;
        }
        window.AdminTools.ensureDashboard().then(() => window.__initAdminPageImpl()).catch(() => {
            container.innerHTML = `<div class="text-center py-20"><h3 class="text-lg font-black text-gray-700">${isAr ? 'تعذّر تحميل لوحة الإدارة' : 'Could not load the admin console'}</h3></div>`;
        });
    };

    console.log('✅ Dashboard v4.0');
})();
