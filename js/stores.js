/**
 * ============================================================================
 * STORES.JS — seller storefronts + paid "featured at the top" packages
 * ----------------------------------------------------------------------------
 * • A seller has ONE store (stores/{sellerUid}); every listing he publishes appears in it automatically.
 * • The admin defines packages (store_plans). A seller buys one (/api/stores → Fawaterak);
 *   while stores/{uid}.featuredUntil is in the future the store is shown at the TOP of the home page
 *   and of the stores page, ordered by the package rank.
 * ============================================================================
 */
(function () {
    'use strict';

    const COUNTRIES = [
        ['EG', 'مصر', 'Egypt'], ['SA', 'السعودية', 'Saudi Arabia'], ['AE', 'الإمارات', 'UAE'], ['KW', 'الكويت', 'Kuwait'],
        ['QA', 'قطر', 'Qatar'], ['BH', 'البحرين', 'Bahrain'], ['OM', 'عُمان', 'Oman'], ['JO', 'الأردن', 'Jordan'], ['OTHER', 'دولة أخرى', 'Other'],
    ];
    // Store types a seller picks when opening a store (1–3). IDs are stored in stores/{id}.categories and
    // MUST match the allow-list in firestore.rules. [id, Arabic, English, Font Awesome icon]
    const CATEGORIES = [
        ['fashion', 'ملابس وأزياء', 'Clothing & Fashion', 'fa-shirt'],
        ['accessories', 'إكسسوارات ومجوهرات', 'Accessories & Jewelry', 'fa-gem'],
        ['shoes_bags', 'أحذية وحقائب', 'Shoes & Bags', 'fa-bag-shopping'],
        ['sports', 'رياضة ولياقة', 'Sports & Fitness', 'fa-dumbbell'],
        ['electronics', 'إلكترونيات', 'Electronics', 'fa-microchip'],
        ['mobiles', 'موبايلات وملحقاتها', 'Mobiles & Accessories', 'fa-mobile-screen'],
        ['home', 'أدوات منزلية وديكور', 'Home & Decor', 'fa-couch'],
        ['beauty', 'تجميل وعناية', 'Beauty & Care', 'fa-spa'],
        ['food', 'أطعمة ومشروبات', 'Food & Drinks', 'fa-utensils'],
        ['kids', 'أطفال وألعاب', 'Kids & Toys', 'fa-baby'],
        ['books', 'كتب وقرطاسية', 'Books & Stationery', 'fa-book'],
        ['digital', 'منتجات رقمية', 'Digital Products', 'fa-download'],
        ['services', 'خدمات', 'Services', 'fa-handshake'],
        ['auto', 'سيارات وقطع غيار', 'Auto & Parts', 'fa-car'],
        ['health', 'صحة ومكملات', 'Health & Supplements', 'fa-heart-pulse'],
        ['handmade', 'منتجات يدوية', 'Handmade', 'fa-hands'],
        ['other', 'أخرى', 'Other', 'fa-ellipsis'],
    ];
    const MAX_CATS = 3;
    // What the store IS: sells products itself, sells services, or promotes other platforms' products by link for a commission.
    // Stores created before this field existed have no type ('') and keep every tab (nothing breaks for them).
    const STORE_TYPES = [
        ['products', 'متجر منتجات', 'Products store', 'fa-box', 'بتبيع منتجات وتوصّلها للعميل — والدفع مباشرة مع عميلك', 'You sell products and ship them — customers pay you directly'],
        ['services', 'متجر خدمات', 'Services store', 'fa-toolbox', 'بتقدّم خدمات (تصميم، برمجة، صيانة...) والعميل بيطلبها منك', 'You offer services and customers order them from you'],
        ['digital', 'متجر خدمات رقمية', 'Digital services store', 'fa-laptop-code', 'بتقدّم خدمات رقمية أونلاين (تصميم، برمجة، تسويق، كتابة، ذكاء اصطناعي...) وبتسلّمها ملفات أو روابط', 'You sell online-delivered services (design, dev, marketing, writing, AI...) delivered as files or links'],
        ['affiliate', 'متجر تسويق بالعمولة', 'Affiliate store', 'fa-link', 'بتعرض منتجات من منصات تانية (أمازون وغيرها) بلينك والعميل بيشتري من هناك', 'You showcase other platforms\' products by link; customers buy there'],
    ];
    const isSvc = (t) => t === 'services' || t === 'digital';   // both behave as «services» stores everywhere
    const isType = (id) => STORE_TYPES.some(t => t[0] === id);
    const typeOf = (s) => (s && isType(s.storeType)) ? s.storeType : '';
    const typeInfo = (id) => STORE_TYPES.find(t => t[0] === id) || null;
    const typeLabel = (id) => { const t = typeInfo(id); return t ? (AppState.language !== 'en' ? t[1] : t[2]) : ''; };
    const isAr = () => AppState.language !== 'en';
    // WHO the store is, in the words customers use: merchant (products) · service provider (services) · affiliate marketer.
    const ROLES = { products: ['تاجر', 'Merchant', 'fa-store', 'bg-blue-50 text-blue-700 border-blue-200'], services: ['مقدم خدمة', 'Service provider', 'fa-user-gear', 'bg-purple-50 text-purple-700 border-purple-200'],
                    digital: ['مقدم خدمة رقمية', 'Digital service provider', 'fa-laptop-code', 'bg-teal-50 text-teal-700 border-teal-200'],
                    affiliate: ['تسويق بالعمولة', 'Affiliate marketing', 'fa-link', 'bg-orange-50 text-orange-700 border-orange-200'] };
    const roleLabel = (id) => ROLES[id] ? (AppState.language !== 'en' ? ROLES[id][0] : ROLES[id][1]) : '';
    const roleBadge = (id, big) => ROLES[id] ? `<span class="inline-flex items-center gap-1.5 border rounded-full font-black ${big ? 'text-sm px-4 py-1.5' : 'text-[11px] px-2.5 py-1'} ${ROLES[id][3]}"><i class="fa-solid ${ROLES[id][2]}"></i>${esc(roleLabel(id))}</span>` : '';
    // Display order inside a store: pinned first, then the store's chosen mode (stores/<id>.sortMode, listings' sortOrder / storePin).
    const SORT_MODES = [['newest', 'الأحدث أولاً', 'Newest first'], ['bestselling', 'الأكثر طلباً', 'Most ordered'], ['toprated', 'الأعلى تقييماً', 'Top rated'],
                        ['priceAsc', 'السعر: الأقل أولاً', 'Price: low to high'], ['priceDesc', 'السعر: الأعلى أولاً', 'Price: high to low'], ['manual', 'ترتيب يدوي (أنا أحدده)', 'Manual (my order)']];
    const sortItems = (items, mode) => {
        const n = (x, k) => Number(x[k]) || 0, orders = (x) => n(x, 'orderCount') + n(x, 'ordersCount');
        const newest = (a, b) => toMs(b.createdAt) - toMs(a.createdAt);
        const by = {
            newest,
            bestselling: (a, b) => (orders(b) - orders(a)) || newest(a, b),
            toprated: (a, b) => ((n(b, 'rating') * Math.log(2 + n(b, 'reviewCount'))) - (n(a, 'rating') * Math.log(2 + n(a, 'reviewCount')))) || newest(a, b),
            priceAsc: (a, b) => (n(a, 'price') - n(b, 'price')) || newest(a, b),
            priceDesc: (a, b) => (n(b, 'price') - n(a, 'price')) || newest(a, b),
            manual: (a, b) => ((a.sortOrder == null ? 1e9 : n(a, 'sortOrder')) - (b.sortOrder == null ? 1e9 : n(b, 'sortOrder'))) || newest(a, b),
        };
        return items.slice().sort((a, b) => ((b.storePin ? 1 : 0) - (a.storePin ? 1 : 0)) || (by[mode] || by.newest)(a, b));
    };
    const isCat = (id) => CATEGORIES.some(c => c[0] === id);
    const catOf = (id) => CATEGORIES.find(c => c[0] === id);
    const catLabel = (id) => { const c = catOf(id); return c ? (isAr() ? c[1] : c[2]) : ''; };
    const catIds = (s) => (Array.isArray(s && s.categories) ? s.categories : []).filter(isCat).slice(0, MAX_CATS);
    const catPicker = (selected, id) => `<div id="${id}" class="cat-picker">${CATEGORIES.map(c => `<button type="button" class="cat-chip${selected.includes(c[0]) ? ' on' : ''}" data-cat="${c[0]}" data-on-click="StoresManager.toggleCat(this)"><i class="fa-solid ${c[3]}"></i> ${esc(isAr() ? c[1] : c[2])}</button>`).join('')}</div>`;
    const pickedCats = (id) => Array.from(document.querySelectorAll('#' + id + ' .cat-chip.on')).map(b => b.dataset.cat).filter(isCat).slice(0, MAX_CATS);
    const esc = (v) => (window.escapeHtml ? window.escapeHtml(v) : String(v == null ? '' : v));
    const countryName = (c) => { const x = COUNTRIES.find(k => k[0] === c); return x ? (isAr() ? x[1] : x[2]) : ''; };
    const toMs = (ts) => { if (!ts) return 0; if (ts.toDate) return ts.toDate().getTime(); if (ts.seconds) return ts.seconds * 1000; const t = new Date(ts).getTime(); return isNaN(t) ? 0 : t; };
    const isFeatured = (s) => toMs(s.featuredUntil) > Date.now();
    const sortStores = (a, b) => (isFeatured(b) - isFeatured(a)) || ((b.planRank || 0) - (a.planRank || 0)) || String(a.name || '').localeCompare(String(b.name || ''), 'ar');
    const fallbackLogo = (n) => `https://ui-avatars.com/api/?name=${window.encName(n || 'S')}&background=0f172a&color=fff&size=128`;

    async function api(body) {
        const token = window.auth && window.auth.currentUser ? await window.auth.currentUser.getIdToken() : '';
        const resp = await fetch('/api/stores', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token }, body: JSON.stringify(body) });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(data.error || (isAr() ? 'تعذّر تنفيذ الطلب' : 'Request failed'));
        return data;
    }

    function storeCard(s) {
        const f = isFeatured(s);
        return `
        <button data-on-click="StoresManager.openStore('${esc(s.id)}')" class="text-start bg-white rounded-2xl border ${f ? 'border-amber-300 shadow-md' : 'border-gray-100 shadow-sm'} p-4 hover:shadow-lg transition relative w-full">
          ${f ? `<span class="absolute top-3 end-3 bg-gradient-to-r from-amber-500 to-orange-500 text-white text-[11px] font-black px-2.5 py-1 rounded-full"><i class="fa-solid fa-star"></i> ${isAr() ? 'متجر مميز' : 'Featured'}</span>` : ''}
          <div class="flex items-center gap-3 mb-3">
            <img src="${esc(s.logo || fallbackLogo(s.name))}" class="w-14 h-14 rounded-2xl object-cover border border-gray-100 flex-shrink-0" loading="lazy" alt="${esc(s.name || '')}" data-on-error="this.src='${fallbackLogo(s.name)}'">
            <div class="min-w-0"><p class="font-black text-gray-900 truncate">${esc(s.name || '—')}</p>
              <p class="text-xs text-gray-400 truncate"><i class="fa-solid fa-location-dot"></i> ${esc([countryName(s.country), s.city].filter(Boolean).join(' — ') || '—')}</p></div>
          </div>
          <p class="text-xs text-gray-500 line-clamp-2 min-h-[2rem]">${esc(s.description || '')}</p>
          ${(typeOf(s) || catIds(s).length) ? `<div class="st-tags">${typeOf(s) ? `<span class="st-tag"><i class="fa-solid ${typeInfo(typeOf(s))[3]}"></i> ${esc(roleLabel(typeOf(s)))}</span>` : ''}${catIds(s).slice(0, typeOf(s) ? 1 : 2).map(id => `<span class="st-tag">${esc(catLabel(id))}</span>`).join('')}</div>` : ''}
        </button>`;
    }

    const StoresManager = {
        COUNTRIES, countryName, isFeatured, CATEGORIES, sortItems, roleBadge, roleLabel,
        _all: [],
        _cat: '',
        _TTL: 60000,
        _cacheGet(k) { try { const o = JSON.parse(sessionStorage.getItem('stc_' + k) || 'null'); return o && Date.now() - o.t < this._TTL ? o.v : null; } catch (_) { return null; } },
        _cacheSet(k, v) { try { sessionStorage.setItem('stc_' + k, JSON.stringify({ t: Date.now(), v })); } catch (_) {} },
        _cacheBust(o) { try { Object.keys(sessionStorage).filter(k => k.startsWith('stc_')).forEach(k => sessionStorage.removeItem(k)); } catch (_) {} if (window.freshenAfterWrite) window.freshenAfterWrite(o); },
        // Stores deleted from THIS browser stay hidden for 30 min even if a cached feed (edge cache, up to ~5 min) still lists them.
        _deletedSet() { try { const o = JSON.parse(localStorage.getItem('mall_deleted_stores') || '{}'), now = Date.now(), out = {}; Object.keys(o).forEach(k => { if (now - o[k] < 1800000) out[k] = o[k]; }); return out; } catch (_) { return {}; } },
        _markDeleted(id) { try { const o = this._deletedSet(); o[id] = Date.now(); localStorage.setItem('mall_deleted_stores', JSON.stringify(o)); } catch (_) {} },
        _notDeleted(list) { const d = this._deletedSet(); return (list || []).filter(x => !d[x.id]); },

        // ── Home: featured stores at the very top ───────────────────────────
        async loadHomeStrip() {
            const sec = document.getElementById('homeStoresSection'), grid = document.getElementById('homeStoresGrid');
            if (!sec || !grid || PLATFORM.STORES_ENABLED === false) return;
            try {
                let raw = this._cacheGet('home');
                if (!raw) {
                    const feed = window.fetchHomeFeed ? await window.fetchHomeFeed('stores') : null;   // small JSON, logos served as cacheable images
                    if (feed && Array.isArray(feed.items) && feed.items.length) raw = feed.items;
                    else if (window.db) { const snap = await window.db.collection(COLLECTIONS.STORES).orderBy('createdAt', 'desc').limit(24).get(); raw = snap.docs.map(d => ({ id: d.id, ...d.data() })); }
                    else return;
                    this._cacheSet('home', raw);
                }
                const list = this._notDeleted(raw).filter(s => s.status !== 'paused').sort(sortStores).slice(0, 5);   // top 5 only — the full list is on the stores page
                if (!list.length) { sec.classList.add('hidden'); return; }
                grid.innerHTML = list.map(storeCard).join('');
                const h = sec.querySelector('h2');   // "متاجر مميزة" only when a store is really featured; otherwise an honest title
                if (h) { const hasFeatured = list.some(isFeatured); h.lastChild.textContent = hasFeatured ? ' متاجر مميزة' : ' متاجر على مول الخدمات'; }
                sec.classList.remove('hidden');
            } catch (e) { console.warn('[Stores] home strip:', e.message); sec.classList.add('hidden'); }
        },

        // ── Stores directory ────────────────────────────────────────────────
        async initStoresPage() {
            const grid = document.getElementById('storesGrid');
            if (!grid) return;
            grid.innerHTML = '<div class="rounded-2xl border border-gray-100 bg-white overflow-hidden animate-pulse" aria-hidden="true"><div class="h-44 bg-gray-100"></div><div class="p-4 space-y-3"><div class="h-3 w-1/3 bg-gray-100 rounded"></div><div class="h-4 w-4/5 bg-gray-100 rounded"></div><div class="h-3 w-2/3 bg-gray-100 rounded"></div><div class="h-5 w-1/4 bg-gray-100 rounded"></div></div></div>'.repeat(6);   // card-shaped placeholders instead of a spinner
            const sel = document.getElementById('storesCountry');
            if (sel && !sel.dataset.ready) {
                sel.innerHTML = `<option value="">${isAr() ? 'كل الدول' : 'All countries'}</option>` + COUNTRIES.map(c => `<option value="${c[0]}">${isAr() ? c[1] : c[2]}</option>`).join('');
                sel.dataset.ready = '1';
            }
            const si = document.getElementById('storesSearch');
            if (si) si.placeholder = isAr() ? 'ابحث باسم المتجر أو نوعه (ملابس، رياضة، إكسسوارات...)' : 'Search by store name or type (clothing, sports, accessories...)';
            try {
                let raw = this._cacheGet('all');
                if (!raw) { const snap = await window.db.collection(COLLECTIONS.STORES).limit(200).get(); raw = snap.docs.map(d => ({ id: d.id, ...d.data() })); this._cacheSet('all', raw); }
                this._all = this._notDeleted(raw).filter(s => s.status !== 'paused' && s.name);   // a nameless doc is a leftover, never a real store
            } catch (e) { grid.innerHTML = `<p class="col-span-full text-center text-red-500 py-8">${esc(e.message)}</p>`; return; }
            this._renderCats();
            this.filterStores();
        },
        // Type chips on the stores page — only types that at least one store uses, with a count.
        _renderCats() {
            const box = document.getElementById('storesCats'); if (!box) return;
            const counts = {};
            this._all.forEach(s => catIds(s).forEach(id => { counts[id] = (counts[id] || 0) + 1; }));
            const present = CATEGORIES.filter(c => counts[c[0]]);
            const cur = this._cat || '', curT = this._type || '';
            const tCounts = {}; this._all.forEach(s => { const k = typeOf(s); if (k) tCounts[k] = (tCounts[k] || 0) + 1; });
            const typeChips = STORE_TYPES.filter(t => tCounts[t[0]]).map(t => `<button type="button" class="cat-chip${curT === t[0] ? ' on' : ''}" data-on-click="StoresManager.setType('${t[0]}')"><i class="fa-solid ${t[3]}"></i> ${esc(isAr() ? t[1] : t[2])} <span class="cat-n">${tCounts[t[0]]}</span></button>`).join('');
            box.innerHTML = (present.length || typeChips)
                ? `<button type="button" class="cat-chip${cur || curT ? '' : ' on'}" data-on-click="StoresManager.setCat('')">${isAr() ? 'الكل' : 'All'} <span class="cat-n">${this._all.length}</span></button>`
                  + typeChips
                  + present.map(c => `<button type="button" class="cat-chip${cur === c[0] ? ' on' : ''}" data-on-click="StoresManager.setCat('${c[0]}')"><i class="fa-solid ${c[3]}"></i> ${esc(isAr() ? c[1] : c[2])} <span class="cat-n">${counts[c[0]]}</span></button>`).join('')
                : '';
        },
        setCat(id) { if (!id) this._type = ''; this._cat = (this._cat === id) ? '' : id; this._renderCats(); this.filterStores(); },
        setType(id) { this._type = (this._type === id) ? '' : id; this._renderCats(); this.filterStores(); },
        // Used by the type picker in the create-store dialog and in store settings (max 3 selected).
        toggleCat(btn) {
            if (btn.classList.contains('on')) { btn.classList.remove('on'); return; }
            const box = btn.closest('.cat-picker');
            if (box && box.querySelectorAll('.cat-chip.on').length >= MAX_CATS) { showToast(isAr() ? 'تقدر تختار 3 أنواع كحد أقصى' : 'You can pick up to 3 types', 'warning'); return; }
            btn.classList.add('on');
        },
        // search box: debounced; chips / selects call filterStores() directly (instant)
        filterStoresTyping() { clearTimeout(this._storesT); this._storesT = setTimeout(() => this.filterStores(), 200); },
        filterStores() {
            const grid = document.getElementById('storesGrid'); if (!grid) return;
            const q = (document.getElementById('storesSearch')?.value || '').trim().toLowerCase();
            const c = document.getElementById('storesCountry')?.value || '';
            const cat = this._cat || '';
            // text search matches the store's name, tagline, description AND its type names (Arabic + English)
            const hay = (s) => [s.name, s.tagline, s.description, ...(typeOf(s) ? [typeInfo(typeOf(s))[1], typeInfo(typeOf(s))[2]] : []), ...catIds(s).flatMap(id => { const k = catOf(id); return [k[1], k[2]]; })].join(' ').toLowerCase();
            const ty = this._type || '';
            const list = this._all.filter(s => (!q || hay(s).includes(q)) && (!c || s.country === c) && (!cat || catIds(s).includes(cat)) && (!ty || typeOf(s) === ty)).sort(sortStores);
            this._shown = list; this._n = 24; grid.innerHTML = list.length ? list.slice(0, 24).map(storeCard).join('') + (list.length > 24 ? `<button data-on-click="StoresManager.moreStores()" id="storesMore" class="col-span-full btn-primary py-3">${isAr() ? 'عرض المزيد' : 'Load more'}</button>` : '') : `<p class="col-span-full text-center text-gray-400 py-12">${isAr() ? 'مفيش متاجر مطابقة' : 'No stores found'}</p>`;
        },

        moreStores() {
            const grid = document.getElementById('storesGrid'), btn = document.getElementById('storesMore'); if (!grid || !this._shown) return;
            const next = this._shown.slice(this._n, this._n + 24); this._n += 24;
            if (btn) btn.remove();
            grid.insertAdjacentHTML('beforeend', next.map(storeCard).join('') + (this._n < this._shown.length ? `<button data-on-click="StoresManager.moreStores()" id="storesMore" class="col-span-full btn-primary py-3">${isAr() ? 'عرض المزيد' : 'Load more'}</button>` : ''));
        },

        // ── One store page (public) — themed by the owner ───────────────────
        async openStore(storeId) {
            storeId = window.safeId ? window.safeId(storeId) : storeId;   // may come from the URL hash / inline handlers
            if (!storeId) return;
            navigateTo('store');
            try { history.replaceState({ page: 'store' }, '', '#store-' + storeId); } catch (_) {}
            const head = document.getElementById('storeHeader');
            if (head) head.innerHTML = '<div class="animate-pulse" aria-hidden="true"><div class="h-40 bg-gray-100 rounded-2xl"></div><div class="flex items-center gap-4 mt-4"><div class="w-20 h-20 rounded-2xl bg-gray-100"></div><div class="flex-1 space-y-3"><div class="h-5 w-1/3 bg-gray-100 rounded"></div><div class="h-3 w-2/3 bg-gray-100 rounded"></div><div class="h-3 w-1/2 bg-gray-100 rounded"></div></div></div></div>';
            let store = null, items = [];
            try {
                const SV = window.db.collection(COLLECTIONS.SERVICES);
                // Run the store doc, the storeId query and the legacy sellerId query in parallel (was sequential).
                const [ss, byStore, bySeller] = await Promise.all([
                    window.db.collection(COLLECTIONS.STORES).doc(storeId).get(),
                    SV.where('storeId', '==', storeId).where('active', '==', true).limit(60).get(),
                    SV.where('sellerId', '==', storeId).where('active', '==', true).limit(60).get().catch(() => ({ docs: [] })),
                ]);
                store = ss.exists ? { id: ss.id, ...ss.data() } : null;
                const isFirst = !store || store.id === store.ownerId;
                const seen = new Set(); const ls = { docs: [...byStore.docs, ...(isFirst ? bySeller.docs : [])].filter(d => !seen.has(d.id) && seen.add(d.id)) };
                items = ls.docs.map(d => ({ id: d.id, ...d.data() }));   // link (partner) products are normal listings too — same card, same page as every other product
                if (isFirst) items = items.filter(x => !x.storeId || x.storeId === storeId);
            } catch (e) { if (head) head.innerHTML = `<p class="text-center text-red-500 py-8">${esc(e.message)}</p>`; return; }
            if (!store && !items.length) { if (head) head.innerHTML = `<p class="text-center text-gray-400 py-12">${isAr() ? 'المتجر غير موجود' : 'Store not found'}</p>`; return; }

            // The store's kind decides what its page shows: products → only products, services → only services, affiliate → only link products.
            const ty = typeOf(store);
            if (ty === 'products' || isSvc(ty)) items = items.filter(x => !x.isAffiliate);   // these two kinds never show link products
            if (ty === 'products') items = items.filter(x => x.listingType === 'product');
            else if (isSvc(ty)) items = items.filter(x => x.listingType !== 'product');
            else if (ty === 'affiliate') items = items.filter(x => x.isAffiliate);
            const name = store ? store.name : (items[0].sellerName || '—');
            const color = (store && /^#[0-9a-fA-F]{6}$/.test(store.themeColor || '')) ? store.themeColor : '#0f172a';
            const f = store && isFeatured(store);
            const rev = items.reduce((n, x) => n + (Number(x.reviewCount) || 0), 0);
            const avg = rev ? items.reduce((n, x) => n + (Number(x.rating) || 0) * (Number(x.reviewCount) || 0), 0) / rev : 0;
            items = sortItems(items, (store && store.sortMode) || 'newest');   // pinned first, then the owner's chosen order
            this._items = items;
            // "Hero product" for themes that spotlight one item: best reviewed, else first with a picture.
            const heroItem = items.slice().sort((a, b) => ((Number(b.reviewCount) || 0) * (Number(b.rating) || 0)) - ((Number(a.reviewCount) || 0) * (Number(a.rating) || 0)))[0];
            const hero = heroItem ? { id: heroItem.id, title: heroItem.title || '', price: heroItem.price || 0, image: (window.getServiceImage && getServiceImage(heroItem)) || '', product: heroItem.listingType === 'product' } : null;
            const themeId = (store && store.theme) || 'classic';
            if (window.StoreThemes) StoreThemes.apply(document.getElementById('storeThemeWrap'), themeId, color);
            if (head) head.innerHTML = window.StoreThemes ? StoreThemes.header(themeId, {
                name, tagline: store && store.tagline, logo: store && store.logo, banner: store && store.banner, color, featured: !!f,
                count: items.length, rev, avg, loc: [store && countryName(store.country), store && store.city].filter(Boolean).join(' — '),
                desc: store && store.description, announcement: store && store.announcement,
                shippingPolicy: store && store.shippingPolicy, returnPolicy: store && store.returnPolicy, hero,
            }) : '';
            // Who this store is, written at the very top: merchant / service provider / affiliate marketing.
            if (head) { const roleTy = ty || (items.some(x => x.listingType === 'product') ? 'products' : 'services'); head.insertAdjacentHTML('afterbegin', `<div data-store-role class="max-w-5xl mx-auto px-4 pt-3 flex justify-center">${roleBadge(roleTy, true)}</div>`); }
            if (head && store && !head.querySelector('[data-store-rating]')) {
                const rc = Number(store.reviewCount) || 0, rv = Number(store.rating) || 0;
                const stars = (window.ReviewsUI && ReviewsUI.starsHtml) ? ReviewsUI.starsHtml(rv, 'text-sm') : '';
                head.insertAdjacentHTML('afterbegin', `<div data-store-rating class="max-w-5xl mx-auto px-4 pt-3 flex justify-center"><div class="inline-flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-full px-4 py-1.5 text-sm">${rc > 0 ? `<span class="flex gap-0.5">${stars}</span><b class="text-gray-900">${rv.toFixed(1)}</b><span class="text-gray-500">(${rc} ${isAr() ? 'تقييم' : 'reviews'})</span>` : `<span class="text-gray-500">${isAr() ? 'متجر جديد — لا توجد تقييمات بعد' : 'New store — no reviews yet'}</span>`}</div></div>`);
            }
            if (head && store && !head.querySelector('[data-store-share]')) { head.insertAdjacentHTML('beforeend', `<div data-store-share class="max-w-5xl mx-auto px-4">${this.shareBarHtml(storeId, name, true)}</div>`); }
            const grid = document.getElementById('storeProductsGrid');
            if (grid) {
                const layout = (store && store.layout) || 'grid3';
                grid.className = layout === 'list' ? 'grid grid-cols-1 gap-5 max-w-3xl mx-auto' : layout === 'grid4' ? 'grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5' : 'grid sm:grid-cols-2 lg:grid-cols-3 gap-5';
            }
            const emptyEl = document.getElementById('storeProductsEmpty');
            if (emptyEl) emptyEl.textContent = isSvc(ty) ? (isAr() ? 'مفيش خدمات في المتجر ده لسه' : 'No services in this store yet') : (isAr() ? 'مفيش منتجات في المتجر ده لسه' : 'No products in this store yet');
            if (window.ServicesManager) ServicesManager._renderServiceCards(items, 'storeProductsGrid', 'storeProductsEmpty');
            if (window.StoreExtras) StoreExtras.setup('storeProductsGrid', store && store.productAnim, store && store.customTheme);
            const affBox = document.getElementById('storeAffGrid');
            if (affBox) affBox.innerHTML = (window.AffiliateUI && items.some(x => x.isAffiliate)) ? AffiliateUI.partnerNote() : '';
        },

        /** Marketplace theme search box: filters the store's listings in place. */
        filterItems(q) { clearTimeout(this._itemsT); this._itemsT = setTimeout(() => this._runFilterItems(q), 200); },
        _runFilterItems(q) {
            if (!window.ServicesManager || !this._items) return;
            const needle = String(q || '').trim().toLowerCase();
            const list = needle ? this._items.filter(x => String(x.title || '').toLowerCase().includes(needle) || String(x.category || '').toLowerCase().includes(needle)) : this._items;
            ServicesManager._renderServiceCards(list, 'storeProductsGrid', 'storeProductsEmpty');
        },

        // ── Shareable store link (/s/<id>: real page with its own title + preview image for Facebook / WhatsApp / Google) ──
        storeLink(id) { return location.origin + '/s/' + encodeURIComponent(id); },
        shareBarHtml(id, name, compact) {
            id = window.safeId ? window.safeId(id) : id;
            if (!id) return '';
            (this._shareNames = this._shareNames || {})[id] = name || '';
            const link = this.storeLink(id);
            const btn = (bg, ic, label, fn) => `<button type="button" data-on-click="StoresManager.${fn}('${esc(id)}')" class="px-3 py-2 text-xs font-bold rounded-xl" data-style="background:${bg};color:#fff"><i class="${ic} me-1"></i>${label}</button>`;
            if (compact) {   // public store page: one small line, same three actions
                const sm = (bg, ic, label, fn) => `<button type="button" data-on-click="StoresManager.${fn}('${esc(id)}')" class="px-2.5 py-1 text-[11px] font-bold rounded-lg" data-style="background:${bg};color:#fff"><i class="${ic} me-1"></i>${label}</button>`;
                return `<div class="mt-3 flex flex-wrap items-center gap-1.5" dir="${isAr() ? 'rtl' : 'ltr'}">
                  <span class="text-[11px] font-bold text-gray-500"><i class="fa-solid fa-link me-1"></i>${isAr() ? 'رابط المتجر' : 'Store link'}</span>
                  <input readonly value="${esc(link)}" data-on-click="this.select()" dir="ltr" aria-label="${isAr() ? 'رابط المتجر' : 'Store link'}" class="form-input text-[11px] py-1 px-2 w-40 max-w-full">
                  ${sm('#1e293b', 'fa-solid fa-copy', isAr() ? 'نسخ الرابط' : 'Copy link', 'copyLink')}
                  ${sm('#1877F2', 'fa-brands fa-facebook-f', 'Facebook', 'shareFacebook')}
                  ${sm('#25D366', 'fa-brands fa-whatsapp', 'WhatsApp', 'shareWhatsApp')}
                  ${navigator.share ? sm('#475569', 'fa-solid fa-share-nodes', isAr() ? 'مشاركة' : 'Share', 'shareNative') : ''}
                </div>`;
            }
            return `<div class="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 mb-6" dir="${isAr() ? 'rtl' : 'ltr'}">
              <p class="font-black text-gray-900 text-sm mb-1"><i class="fa-solid fa-link me-1 text-navy-600"></i>${isAr() ? 'رابط متجرك — شاركه على فيسبوك وواتساب وأي مكان' : 'Your store link — share it anywhere'}</p>
              <p class="text-xs text-gray-500 mb-2">${isAr() ? 'أي حد يفتح الرابط هيشوف متجرك مباشرة، وهيظهر باسم المتجر وشعاره لما تنشره.' : 'Anyone opening it lands on your store; it previews with your store name and logo.'}</p>
              <div class="flex flex-wrap items-center gap-2">
                <input readonly value="${esc(link)}" data-on-click="this.select()" dir="ltr" class="form-input flex-1 min-w-[12rem] text-xs">
                <button type="button" data-on-click="StoresManager.copyLink('${esc(id)}')" class="px-3 py-2 text-xs font-bold rounded-xl bg-navy-800 text-white"><i class="fa-solid fa-copy me-1"></i>${isAr() ? 'نسخ' : 'Copy'}</button>
                ${btn('#1877F2', 'fa-brands fa-facebook-f', 'Facebook', 'shareFacebook')}
                ${btn('#25D366', 'fa-brands fa-whatsapp', 'WhatsApp', 'shareWhatsApp')}
                ${navigator.share ? btn('#475569', 'fa-solid fa-share-nodes', isAr() ? 'مشاركة' : 'Share', 'shareNative') : ''}
              </div>
            </div>`;
        },
        async copyLink(id) {
            const link = this.storeLink(id);
            try { await navigator.clipboard.writeText(link); }
            catch (_) { const i = document.createElement('input'); i.value = link; document.body.appendChild(i); i.select(); try { document.execCommand('copy'); } catch (__) {} i.remove(); }
            showToast(isAr() ? '✅ تم نسخ رابط المتجر' : '✅ Store link copied', 'success');
        },
        _shareText(id) { const n = (this._shareNames || {})[id]; return (n ? n + ' — ' : '') + (isAr() ? 'تسوّق من متجري على مول الخدمات' : 'Shop my store on Mall Services'); },
        shareFacebook(id) { window.open('https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(this.storeLink(id)), '_blank', 'noopener,noreferrer,width=640,height=560'); },
        shareWhatsApp(id) { window.open('https://wa.me/?text=' + encodeURIComponent(this._shareText(id) + '\n' + this.storeLink(id)), '_blank', 'noopener,noreferrer'); },
        shareNative(id) { try { navigator.share({ title: (this._shareNames || {})[id] || '', text: this._shareText(id), url: this.storeLink(id) }); } catch (_) {} },

        // ═════════════════════════════════════════════════════════════════
        //  SELLER DASHBOARD — «متجري»
        // ═════════════════════════════════════════════════════════════════
        PALETTE: ['#0f172a', '#1d4ed8', '#0891b2', '#059669', '#d97706', '#dc2626', '#be185d', '#7c3aed'],
        _D: { stores: [], plans: [], listings: [], orders: [], aff: [], cur: null, tab: 'overview' },

        async initMyStorePage() {
            const box = document.getElementById('myStoreContent'); if (!box) return;
            const user = AppState.currentUser;
            if (!user) { box.innerHTML = `<div class="text-center py-16"><p class="text-gray-500 mb-4">${isAr() ? 'سجّل دخولك الأول' : 'Please log in'}</p><button data-on-click="navigateTo('login')" class="btn-primary px-8">${isAr() ? 'تسجيل الدخول' : 'Log in'}</button></div>`; return; }
            if (user.role !== 'seller' && user.role !== 'admin') {
                box.innerHTML = `<div class="text-center py-16"><i class="fa-solid fa-lock text-gray-300 text-5xl mb-4"></i><h3 class="text-xl font-black text-gray-500 mb-3">${isAr() ? 'يجب أن تكون بائعًا' : 'Seller account required'}</h3><button data-on-click="AuthManager.upgradeToSeller()" class="btn-primary px-8">${isAr() ? 'الترقية لبائع' : 'Upgrade to Seller'}</button></div>`; return;
            }
            const _qs = new URLSearchParams(location.search), q = _qs.get('store_payment'), m = _qs.get('mkt_payment');
            if (q === 'success') showToast(isAr() ? '✅ تم الدفع — الباقة هتتفعّل خلال لحظات' : '✅ Paid — package activates shortly', 'success');
            if (q === 'failed') showToast(isAr() ? 'فشل الدفع' : 'Payment failed', 'error');
            // coming back from paying the marketing-products dues: say what happened, land on that tab, then clean the address
            if (m === 'success') showToast(isAr() ? '✅ تم استلام الدفع — المستحقات بتتحدّث خلال لحظات' : '✅ Payment received — your balance updates shortly', 'success');
            else if (m === 'failed') showToast(isAr() ? 'فشل الدفع' : 'Payment failed', 'error');
            else if (m) showToast(isAr() ? 'الدفع قيد التأكيد — هيتحدّث الرصيد تلقائياً' : 'Payment is being confirmed — your balance will update automatically', 'info');
            if (q || m) { try { history.replaceState(null, '', location.pathname + location.hash); } catch (_) {} }
            box.innerHTML = '<div class="animate-pulse space-y-4" aria-hidden="true"><div class="h-6 w-1/3 bg-gray-100 rounded"></div><div class="h-20 bg-gray-100 rounded-2xl"></div><div class="h-40 bg-gray-100 rounded-2xl"></div></div>';
            await this._reloadDash();
            if (m) this._D.tab = 'affiliate'; else if (q) this._D.tab = 'promo';
            else { try { const sv = sessionStorage.getItem('mall_store_tab'); if (sv && /^[a-z]+$/.test(sv)) this._D.tab = sv; } catch (_) {} }   // refresh keeps the tab the seller was on   // a tab this store doesn't have falls back to the overview (see _renderDashInner)
            this._renderDash();
        },

        async _reloadDash() {
            const user = AppState.currentUser, D = this._D;
            const [ss, ps, ls, os, afs] = await Promise.all([
                window.db.collection(COLLECTIONS.STORES).where('ownerId', '==', user.uid).get(),
                window.db.collection(COLLECTIONS.STORE_PLANS).get(),
                window.db.collection(COLLECTIONS.SERVICES).where('sellerId', '==', user.uid).get(),
                window.db.collection(COLLECTIONS.ORDERS).where('sellerId', '==', user.uid).get().catch(() => ({ docs: [] })),
                window.db.collection('affiliate_products').where('marketerId', '==', user.uid).get().catch(() => ({ docs: [] })),
            ]);
            D.aff = afs.docs.map(d => ({ id: d.id, ...d.data() }));
            D.stores = ss.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.id === user.uid ? -1 : 0) - (b.id === user.uid ? -1 : 0) || String(a.id).localeCompare(b.id));
            D.plans = ps.docs.map(d => ({ id: d.id, ...d.data() })).filter(p => p.enabled !== false).sort((a, b) => (a.price || 0) - (b.price || 0));
            D.listings = ls.docs.map(d => ({ id: d.id, ...d.data() })).filter(x => !x.isAffiliate);   // mirrored link products are managed from the marketer tab (D.aff), not as normal listings
            D.orders = os.docs.map(d => ({ id: d.id, ...d.data() }));
            if (!D.cur || !D.stores.find(x => x.id === D.cur)) D.cur = D.stores[0] ? D.stores[0].id : null;
        },
        _store() { return this._D.stores.find(x => x.id === this._D.cur) || null; },
        _storeListings() {
            const uid = AppState.currentUser.uid, id = this._D.cur;
            const ty = typeOf(this._store());
            return this._D.listings.filter(x => (x.storeId || uid) === id)      // listings without a storeId belong to the first store
                .filter(x => ty === 'products' ? x.listingType === 'product' : isSvc(ty) ? x.listingType !== 'product' : ty === 'affiliate' ? false : true);
        },
        setStore(id) { this._D.cur = id; this._renderDash(); },
        setTab(t) { this._D.tab = t; try { sessionStorage.setItem('mall_store_tab', t); } catch (_) {} this._renderDash(); },

        _modalInput(title, label, placeholder) {
            return new Promise(resolve => {
                const ov = document.createElement('div');
                ov.className = 'fixed inset-0 bg-black/70 z-[99999] flex items-center justify-center p-4';
                ov.innerHTML = `<div class="bg-white rounded-3xl shadow-2xl w-full max-w-sm p-6"><h3 class="text-lg font-black text-gray-900 mb-3">${esc(title)}</h3>
                  <label class="text-xs font-bold text-gray-600 block mb-1">${esc(label)}</label><input id="miv" maxlength="60" class="form-input w-full mb-4" placeholder="${esc(placeholder || '')}">
                  <div class="flex gap-3"><button id="mic" class="btn-secondary flex-1 py-2.5">${isAr() ? 'إلغاء' : 'Cancel'}</button><button id="mio" class="btn-primary flex-1 py-2.5">${isAr() ? 'إنشاء' : 'Create'}</button></div></div>`;
                document.body.appendChild(ov);
                const done = (v) => { ov.remove(); resolve(v); };
                ov.querySelector('#mic').onclick = () => done(null);
                ov.querySelector('#mio').onclick = () => done(ov.querySelector('#miv').value.trim());
                setTimeout(() => ov.querySelector('#miv').focus(), 50);
            });
        },

        _createStoreModal() {
            return new Promise(resolve => {
                const ov = document.createElement('div');
                ov.className = 'fixed inset-0 bg-black/70 z-[99999] flex items-center justify-center p-4';
                const typeCards = STORE_TYPES.map(t => `<label class="flex items-start gap-3 border-2 rounded-2xl p-3 cursor-pointer transition has-[:checked]:border-navy-700 has-[:checked]:bg-navy-50 border-gray-200">
                    <input type="radio" name="miType" value="${t[0]}" class="mt-1 w-4 h-4 accent-navy-700">
                    <div><p class="font-black text-gray-900 text-sm flex items-center gap-1.5"><i class="fa-solid ${t[3]}"></i>${esc(isAr() ? t[1] : t[2])}</p><p class="text-xs text-gray-500 mt-0.5">${esc(isAr() ? t[4] : t[5])}</p></div></label>`).join('');
                ov.innerHTML = `<div class="bg-white rounded-3xl shadow-2xl w-full p-6" data-style="max-width:34rem;max-height:90vh;overflow-y:auto"><h3 class="text-lg font-black text-gray-900 mb-3">${isAr() ? 'متجر جديد' : 'New store'}</h3>
                  <label class="text-xs font-bold text-gray-600 block mb-1">${isAr() ? 'اسم المتجر' : 'Store name'}</label><input id="miv" maxlength="60" class="form-input w-full mb-4" placeholder="${isAr() ? 'مثال: متجر الأناقة' : ''}">
                  <label class="text-xs font-bold text-gray-600 block mb-2">${isAr() ? 'متجرك هيكون إيه؟ (اختار واحد)' : 'What kind of store? (pick one)'}</label>
                  <div class="space-y-2 mb-4">${typeCards}</div>
                  <div id="miCatsBox" class="hidden"><label class="text-xs font-bold text-gray-600 block mb-2">${isAr() ? 'إيه اللي بيقدّمه متجرك؟ (اختار من 1 لـ 3 أنواع)' : 'What does your store sell? (pick 1–3 types)'}</label>
                  ${catPicker([], 'miCats')}
                  <p class="text-[11px] text-gray-400 mt-2 mb-4">${isAr() ? 'بيساعد العملاء يلاقوا متجرك في البحث، وتقدر تغيّره بعدين من إعدادات المتجر.' : 'Helps customers find your store in search. You can change it later in store settings.'}</p></div>
                  <p class="text-[11px] text-gray-400 mb-4">${isAr() ? 'نوع المتجر بيتحدد دلوقتي ومش بيتغيّر بعدين.' : 'The store type is set now and cannot be changed later.'}</p>
                  <div class="flex gap-3"><button id="mic" class="btn-secondary flex-1 py-2.5">${isAr() ? 'إلغاء' : 'Cancel'}</button><button id="mio" class="btn-primary flex-1 py-2.5">${isAr() ? 'إنشاء' : 'Create'}</button></div></div>`;
                document.body.appendChild(ov);
                const done = (v) => { ov.remove(); resolve(v); };
                const pickedType = () => (ov.querySelector('input[name=miType]:checked') || {}).value || '';
                ov.querySelectorAll('input[name=miType]').forEach(r => { r.onchange = () => { ov.querySelector('#miCatsBox').classList.toggle('hidden', isSvc(pickedType())); }; });
                ov.querySelector('#mic').onclick = () => done(null);
                ov.querySelector('#mio').onclick = () => {
                    const name = ov.querySelector('#miv').value.trim(), storeType = pickedType();
                    if (name.length < 2) { showToast(isAr() ? 'اكتب اسم المتجر' : 'Enter a store name', 'warning'); return; }
                    if (!isType(storeType)) { showToast(isAr() ? 'اختار نوع المتجر الأول' : 'Pick the store type first', 'warning'); return; }
                    const cats = isSvc(storeType) ? ['services'] : pickedCats('miCats');
                    if (!cats.length) { showToast(isAr() ? 'اختار نوع واحد على الأقل لمتجرك' : 'Pick at least one category', 'warning'); return; }
                    done({ name, categories: cats, storeType });
                };
                setTimeout(() => ov.querySelector('#miv').focus(), 50);
            });
        },

        async createStore() {
            const user = AppState.currentUser, D = this._D;
            const taken = new Set(D.stores.map(x => x.id));
            const id = [user.uid, ...[2, 3, 4, 5].map(n => user.uid + '_' + n)].find(x => !taken.has(x));
            if (!id) { showToast(isAr() ? 'وصلت للحد الأقصى: 5 متاجر' : 'Limit reached: 5 stores', 'warning'); return; }
            const res = await this._createStoreModal();
            if (res === null) return;
            const clean = sanitizeInput(res.name, 60);
            const categories = res.categories.filter(isCat).slice(0, MAX_CATS);
            const storeType = isType(res.storeType) ? res.storeType : '';
            if (!storeType) { showToast(isAr() ? 'اختار نوع المتجر الأول' : 'Pick the store type first', 'warning'); return; }
            if (!categories.length) { showToast(isAr() ? 'اختار نوع واحد على الأقل لمتجرك' : 'Pick at least one store type', 'warning'); return; }
            if (clean.length < 2) { showToast(isAr() ? 'اكتب اسم المتجر' : 'Enter a store name', 'warning'); return; }
            if (isDefaultStoreName(clean)) { showToast(isAr() ? 'اختار اسماً مميزاً لمتجرك (مش «متجري»)' : 'Choose a distinctive store name', 'warning'); return; }
            if (window.scanFieldsForProhibited && window.scanFieldsForProhibited([clean])) { showToast(window.prohibitedTextWarning(isAr()), 'error'); return; }
            const leak = window.scanFieldsForContactLeak && window.scanFieldsForContactLeak([clean]);
            if (leak) { showToast(window.contactLeakWarning(isAr()), 'error'); return; }
            showLoading();
            try {
                await window.db.collection(COLLECTIONS.STORES).doc(id).set({ ownerId: user.uid, name: clean, description: '', logo: '', country: 'EG', city: '', categories, storeType, status: 'active', themeColor: '#0f172a', layout: 'grid3', theme: 'classic', createdAt: serverTimestamp(), updatedAt: serverTimestamp() }); this._cacheBust();
                this._D.cur = id; this._D.tab = 'settings';
                await this._reloadDash(); hideLoading(); this._renderDash();
                showToast(isAr() ? '✅ تم إنشاء المتجر — كمّل بياناته وتصميمه' : '✅ Store created', 'success');
            } catch (e) { hideLoading(); showToast(e.message, 'error'); }
        },

        // A store still carrying the placeholder name must be named before it can be activated (also enforced in firestore.rules).
        _renderDash() {
            this._renderDashInner();
            const box = document.getElementById('myStoreContent'), st = this._store();
            if (box && st && isDefaultStoreName(st.name)) box.insertAdjacentHTML('afterbegin', `<div class="mb-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900"><b>${isAr() ? 'سمِّ متجرك' : 'Name your store'}</b> — ${isAr() ? 'متجرك لسه بالاسم الافتراضي «متجري». العملاء بيشوفوا اسم المتجر على كل منتج وخدمة، فاختار له اسماً مميزاً من تبويب «الإعدادات» عشان تقدر تفعّله وتنشر منتجاتك.' : 'Your store still has the placeholder name. Visitors see the store name on every listing — choose a real one in Settings to activate it.'}</div>`);
        },
        _renderDashInner() {
            const box = document.getElementById('myStoreContent'); if (!box) return;
            const D = this._D, st = this._store();
            if (!st) {
                box.innerHTML = `<div class="bg-white rounded-3xl border border-gray-100 shadow-sm p-10 text-center max-w-lg mx-auto">
                  <i class="fa-solid fa-shop text-navy-300 text-6xl mb-4"></i>
                  <h2 class="text-xl font-black text-gray-900 mb-2">${isAr() ? 'ابدأ متجرك الأول' : 'Start your first store'}</h2>
                  <p class="text-sm text-gray-500 mb-5">${isAr() ? 'متجر باسمك وهويتك، يجمع كل منتجاتك، وتقدر تميّزه في أول الصفحة بباقة.' : 'A branded storefront for all your listings.'}</p>
                  <button data-on-click="StoresManager.createStore()" class="btn-primary px-8 py-3">${isAr() ? '＋ إنشاء متجر' : '＋ Create store'}</button></div>`;
                return;
            }
            // Tabs follow the store type: products → «المنتجات»; services → «الخدمات»; affiliate → its link products only; (older untyped stores keep all).
            const ty = typeOf(st);
            const tabs = [['overview', 'fa-chart-pie', isAr() ? 'نظرة عامة' : 'Overview'], ['insights', 'fa-chart-line', isAr() ? 'لوحة البيانات' : 'Insights']];
            if (ty !== 'affiliate') {
                const _ids = new Set(this._storeListings().map(x => x.id)), _P = (window.ORDER_STATUS || {}).PENDING;
                const _newN = D.orders.filter(o => _ids.has(o.serviceId) && o.status === _P).length;
                tabs.push(['orders', 'fa-inbox', (isAr() ? 'طلبات المتجر' : 'Store orders') + (_newN ? ` (${_newN})` : '')]);
            }
            if (ty !== 'affiliate') tabs.push(['products', isSvc(ty) ? 'fa-toolbox' : 'fa-box', isSvc(ty) ? (isAr() ? 'الخدمات' : 'Services') : (isAr() ? 'المنتجات' : 'Products')]);
            if (ty === '' || ty === 'affiliate') tabs.push(['affiliate', 'fa-link', ty === 'affiliate' ? (isAr() ? 'المنتجات' : 'Products') : (isAr() ? 'منتجات التسويق' : 'Marketing products')]);
            tabs.push(['settings', 'fa-gear', isAr() ? 'الإعدادات' : 'Settings'], ['dues', 'fa-wallet', isAr() ? 'المستحقات والعمولة' : 'Dues & commission'], ['design', 'fa-palette', isAr() ? 'التصميم' : 'Design'], ['promo', 'fa-star', isAr() ? 'الظهور في الأول' : 'Promote']);
            if (!tabs.some(t => t[0] === D.tab)) D.tab = 'overview';
            box.innerHTML = `
            <div class="flex flex-wrap items-center gap-3 mb-5">
              <div class="flex items-center gap-3 bg-white border border-gray-100 rounded-2xl px-3 py-2 shadow-sm">
                <img loading="lazy" decoding="async" src="${esc(st.logo || fallbackLogo(st.name))}" class="w-10 h-10 rounded-xl object-cover" data-on-error="this.src='${fallbackLogo(st.name)}'">
                <select data-on-change="StoresManager.setStore(this.value)" class="font-black text-gray-900 bg-transparent outline-none max-w-[14rem]">
                  ${D.stores.map(x => `<option value="${esc(x.id)}" ${x.id === st.id ? 'selected' : ''}>${esc(x.name || x.id)}${x.status === 'paused' ? (isAr() ? ' (موقوف)' : ' (paused)') : ''}</option>`).join('')}
                </select>
              </div>
              <button data-on-click="StoresManager.createStore()" class="px-4 py-2.5 text-sm font-bold border-2 border-dashed border-navy-300 text-navy-700 rounded-2xl hover:bg-navy-50"><i class="fa-solid fa-plus me-1"></i>${isAr() ? 'إضافة متجر تاني' : 'Add another store'} <span class="text-xs text-gray-400">(${D.stores.length}/5)</span></button>
              <button data-on-click="StoresManager.openStore('${esc(st.id)}')" class="ms-auto px-4 py-2.5 text-sm font-bold bg-navy-800 text-white rounded-2xl hover:bg-navy-900"><i class="fa-solid fa-eye me-1"></i>${isAr() ? 'عرض متجري' : 'View store'}</button>
            </div>
            <div class="flex gap-2 overflow-x-auto mb-5 pb-1">${tabs.map(t => `
              <button data-on-click="StoresManager.setTab('${t[0]}')" class="whitespace-nowrap px-4 py-2.5 rounded-xl text-sm font-bold flex items-center gap-2 ${D.tab === t[0] ? 'bg-navy-800 text-white' : 'bg-white border border-gray-100 text-gray-600 hover:bg-gray-50'}"><i class="fa-solid ${t[1]}"></i>${t[2]}</button>`).join('')}</div>
            <div id="storeTabBody"></div>`;
            const body = document.getElementById('storeTabBody');
            ({ overview: this._tabOverview, insights: this._tabInsights, products: this._tabProducts, settings: this._tabSettings, dues: this._tabDues, design: this._tabDesign, promo: this._tabPromo, affiliate: this._tabAffiliate, orders: this._tabOrders }[D.tab] || this._tabOverview).call(this, body, st);
        },

        // «المستحقات والعمولة» — lives next to the store settings (moved out of the account menu). Account-level balance, shown inside the store dashboard.
        _tabDues(body) {
            if (typeof window.renderSellerDuesTab === 'function') window.renderSellerDuesTab(body);
            else body.innerHTML = '<div class="text-sm text-gray-400 p-4">' + (isAr() ? 'جاري التحميل…' : 'Loading…') + '</div>';
        },

        // «طلبات المتجر» — every order that arrived at THIS store (customers' orders), with filters and the details a seller needs.
        // (The buyer-side list lives in «مشترياتي» on the main menu.)
        _tabOrders(body, st) {
            const S = window.ORDER_STATUS || {}, ids = new Map(this._storeListings().map(x => [x.id, x]));
            const all = this._D.orders.filter(o => ids.has(o.serviceId)).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
            const f = this._ordersFilter || 'all';
            const isDone = o => o.status === S.COMPLETED, isLost = o => [S.CANCELLED, S.REFUNDED].includes(o.status);
            const isToday = o => { const m = toMs(o.createdAt), d0 = new Date(); d0.setHours(0, 0, 0, 0); return m >= d0.getTime(); };
            const groups = { all: () => true, today: isToday, new: o => o.status === S.PENDING, open: o => !isDone(o) && !isLost(o) && o.status !== S.PENDING, done: isDone, lost: isLost };
            const label = { all: isAr() ? 'الكل' : 'All', today: isAr() ? 'طلبات اليوم' : "Today's orders", new: isAr() ? 'جديدة' : 'New', open: isAr() ? 'جارية' : 'In progress', done: isAr() ? 'مكتملة' : 'Completed', lost: isAr() ? 'ملغاة / مرتجعة' : 'Cancelled' };
            const list = all.filter(groups[f] || groups.all);
            this._shownOrders = list;     // what is on screen right now → what «طباعة» prints
            const dateOf = (t) => toMs(t) ? new Date(toMs(t)).toLocaleDateString(isAr() ? 'ar-EG' : 'en-GB') : '—';
            const chips = Object.keys(label).map(k => `<button type="button" data-on-click="StoresManager.setOrdersFilter('${k}')" class="px-4 py-2 rounded-xl text-sm font-bold ${f === k ? 'bg-navy-800 text-white' : 'bg-white border border-gray-100 text-gray-600'}">${label[k]} <span class="opacity-70">${all.filter(groups[k]).length}</span></button>`).join('');
            const pay = o => o.paymentMode === 'direct' ? (isAr() ? 'دفع مباشر مع العميل' : 'Direct payment') : (o.paymentStatus === 'paid' || o.escrowHeld ? (isAr() ? 'مدفوع (محجوز بالمنصة)' : 'Paid (held)') : (isAr() ? 'لم يُدفع بعد' : 'Not paid yet'));
            const ship = o => { const i = o.shippingInfo || {}; return (i.fullName || i.phone || i.address) ? `<div class="text-xs text-gray-600 mt-2 bg-gray-50 rounded-lg p-2"><i class="fa-solid fa-truck me-1"></i>${esc([i.fullName, i.phone, i.address].filter(Boolean).join(' — '))}</div>` : ''; };
            body.innerHTML = `
            <div class="flex flex-wrap gap-2 mb-4">${chips}</div>
            ${list.length ? `<div class="flex flex-wrap items-center gap-3 mb-4 bg-white rounded-2xl border border-gray-100 shadow-sm p-3">
              <p class="text-sm font-bold text-gray-700 flex-1 min-w-[140px]">${f === 'today' ? (isAr() ? 'طلبات اليوم' : "Today's orders") : (isAr() ? 'الطلبات المعروضة' : 'Shown orders')}: ${list.length} · ${formatCurrency(list.reduce((t, o) => t + (Number(o.price) || 0) + (Number(o.shippingFee) || 0), 0))}</p>
              <button type="button" data-on-click="StoresManager.printOrdersList()" class="btn-primary px-5 py-2 text-sm"><i class="fa-solid fa-print me-1"></i>${isAr() ? 'طباعة كل الطلبات بالتفاصيل' : 'Print all with details'}</button></div>` : ''}
            ${list.length ? `<div class="space-y-3">${list.map(o => {
                const x = ids.get(o.serviceId) || {}, unit = window.ServicesManager && window.ServicesManager._priceUnitLabel ? window.ServicesManager._priceUnitLabel(x, isAr()) : '';
                return `<div class="bg-white rounded-2xl border ${o.status === S.PENDING ? 'border-amber-300' : 'border-gray-100'} shadow-sm p-4">
                  <div class="flex flex-wrap items-start gap-3 justify-between">
                    <div class="min-w-0"><p class="font-black text-gray-900 truncate">${esc(o.serviceTitle || '—')}</p>
                      <p class="text-sm text-gray-500 mt-0.5"><i class="fa-solid fa-user me-1"></i>${esc(o.buyerName || '—')} · ${dateOf(o.createdAt)} · #${esc(String(o.id).slice(-6))}</p></div>
                    <div class="text-end"><p class="font-black text-gray-900">${formatCurrency(o.price || 0)}${unit ? ` <span class="text-[11px] text-gray-500">/ ${esc(unit)}</span>` : ''}</p><span class="status-badge ${getStatusClass(o.status)} text-[11px]">${getStatusText(o.status)}</span></div>
                  </div>
                  <div class="flex flex-wrap items-center gap-2 mt-2 text-xs text-gray-500"><span class="bg-gray-100 rounded-full px-2.5 py-1">${esc(pay(o))}</span>${o.listingType === 'product' ? `<span class="bg-blue-50 text-blue-700 rounded-full px-2.5 py-1">${isAr() ? 'منتج' : 'Product'}</span>` : `<span class="bg-purple-50 text-purple-700 rounded-full px-2.5 py-1">${isAr() ? 'خدمة' : 'Service'}</span>`}</div>
                  ${o.requestDetails ? `<p class="text-sm text-gray-600 mt-2 line-clamp-2">${esc(o.requestDetails)}</p>` : ''}${ship(o)}
                  ${o.selectedFields && Object.keys(o.selectedFields).length ? `<div class="flex flex-wrap gap-1.5 mt-2">${Object.values(o.selectedFields).map(x => `<span class="bg-gray-100 text-gray-700 text-xs font-bold px-2.5 py-1 rounded-full">${esc(x.label)}: ${esc(x.value)}</span>`).join('')}</div>` : ''}
                  ${o.listingType === 'product' && o.shippingInfo && !o.dropship && o.paymentMode !== 'direct' && o.status === S.PAYMENT_HELD && !o.sellerApprovedAt ? `<p class="text-xs font-black text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2"><i class="fa-solid fa-circle-question me-1"></i>${isAr() ? 'بانتظار موافقتك — افتح الطلب ووافق عليه' : 'Waiting for your approval — open the order and approve it'}</p>` : ''}
                  <div class="mt-3"><button data-on-click="openWorkspace('${esc(o.id)}')" class="btn-primary px-5 py-2 text-sm"><i class="fa-solid fa-comments me-1"></i>${isAr() ? 'فتح الطلب والمحادثة' : 'Open order & chat'}</button>
                    <button type="button" data-on-click="StoresManager.printOne('${esc(o.id)}')" class="btn-secondary px-4 py-2 text-sm ms-2"><i class="fa-solid fa-print me-1"></i>${isAr() ? 'طباعة' : 'Print'}</button>
                    <button type="button" data-on-click="StoresManager.shareOne('${esc(o.id)}')" class="btn-secondary px-4 py-2 text-sm ms-2"><i class="fa-solid fa-share-nodes me-1"></i>${isAr() ? 'مشاركة' : 'Share'}</button></div>
                </div>`;
            }).join('')}</div>` : `<div class="text-center bg-white rounded-2xl border border-dashed border-gray-200 py-14 text-gray-400"><i class="fa-solid fa-inbox text-4xl mb-3"></i><p class="font-bold">${isAr() ? 'لسه مفيش طلبات على المتجر ده' : 'No orders for this store yet'}</p></div>`}`;
        },
        setOrdersFilter(k) { this._ordersFilter = k; this._renderDash(); },
        // print / share — js/order-print.js (one printed report with every order's details; one order; share text)
        printOrdersList() {
            if (!window.OrderPrint) return;
            window.OrderPrint.printMany(this._shownOrders || [], this._ordersFilter === 'today' ? (isAr() ? 'طلبات اليوم' : "Today's orders") : (isAr() ? 'طلبات المتجر' : 'Store orders'));
        },
        printOne(id) { const o = this._D.orders.find(x => x.id === id); if (o && window.OrderPrint) window.OrderPrint.printOrder(o, true); },
        shareOne(id) { const o = this._D.orders.find(x => x.id === id); if (o && window.OrderPrint) window.OrderPrint.share(o, true); },

        // «منتجات التسويق» — external-link products + tracked orders + dues/subscription (js/affiliate.js).
        async _tabAffiliate(body) {
            if (!window.AffiliateUI) { body.innerHTML = '<p class="text-red-500 text-center py-6">affiliate.js not loaded</p>'; return; }
            await window.AffiliateUI.renderMarketerTab(body, this._D.cur);
        },

        // «لوحة البيانات» — one place with everything about THIS store: listings, orders by status, sales, last-14-days chart,
        // rating, top listings, marketing clicks and the commission balance. Only real data we already hold is used
        // (listing/order/dues docs) + the per-listing view counter (js/analytics-track.js → /api/analytics).
        async _tabInsights(body, st) {
            const D = this._D, ar = isAr(), list = this._storeListings(), ids = new Set(list.map(x => x.id));
            const orders = D.orders.filter(o => ids.has(o.serviceId));
            const affs = D.aff.filter(a => (a.storeId || AppState.currentUser.uid) === st.id);
            const prods = list.filter(x => x.listingType === 'product'), svcs = list.length - prods.length;
            const hidden = list.filter(x => x.active === false).length;
            const n = (s) => orders.filter(o => o.status === s).length;
            const OPEN = ['pending', 'accepted', 'payment_held', 'in_progress', 'revision', 'delivered', 'disputed'];
            const open = orders.filter(o => OPEN.includes(o.status)).length, done = orders.filter(o => o.status === 'completed');
            const lost = n('cancelled') + n('refunded'), direct = orders.filter(o => o.paymentMode === 'direct').length;
            const sales = done.reduce((t, o) => t + (Number(o.price) || 0), 0), avgOrder = done.length ? sales / done.length : 0;
            const rev = list.reduce((t, x) => t + (Number(x.reviewCount) || 0), 0);
            const avg = rev ? list.reduce((t, x) => t + (Number(x.rating) || 0) * (Number(x.reviewCount) || 0), 0) / rev : 0;
            const clicks = affs.reduce((t, a) => t + (Number(a.clicks) || 0), 0), aconf = affs.reduce((t, a) => t + (Number(a.confirmedCount) || 0), 0);
            // last 14 days
            const day = 864e5, t0 = new Date(); t0.setHours(0, 0, 0, 0); const start = t0.getTime() - 13 * day;
            const cnt = Array(14).fill(0), amt = Array(14).fill(0), labels = [];
            for (let i = 0; i < 14; i++) labels.push(new Date(start + i * day).toLocaleDateString(ar ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'numeric' }));
            orders.forEach(o => { const k = Math.floor((toMs(o.createdAt) - start) / day); if (k >= 0 && k < 14) { cnt[k]++; if (o.status === 'completed') amt[k] += Number(o.price) || 0; } });
            // top listings by orders
            const per = {}; orders.forEach(o => { per[o.serviceId] = (per[o.serviceId] || 0) + 1; });
            const top = list.map(x => ({ label: x.title || x.id, value: per[x.id] || 0 })).filter(x => x.value > 0).sort((a, b) => b.value - a.value).slice(0, 5);
            const card = (ic, col, v, l, sub) => `<div class="bg-white rounded-2xl border border-gray-100 shadow-sm p-4"><div class="w-10 h-10 rounded-xl ${col} flex items-center justify-center mb-2"><i class="fa-solid ${ic}"></i></div><p class="text-2xl font-black text-gray-900">${v}</p><p class="text-xs text-gray-500">${l}</p>${sub ? `<p class="text-[11px] text-gray-400 mt-0.5">${sub}</p>` : ''}</div>`;
            const box = (title, inner, extra) => `<div class="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 ${extra || ''}"><h3 class="font-black text-gray-900 mb-3">${title}</h3>${inner}</div>`;
            const MC = window.MallCharts, ty = typeOf(st);
            const palette = { teal: '#1B8A8A', gold: '#C9A24B', navy: '#1F3A6B', rose: '#C0504D' };
            body.innerHTML = `
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
              ${card('fa-box', 'bg-blue-50 text-blue-600', list.length + affs.length, ar ? 'إجمالي المعروض' : 'Total listings', `${prods.length} ${ar ? 'منتج' : 'products'} · ${svcs} ${ar ? 'خدمة' : 'services'}${affs.length ? ` · ${affs.length} ${ar ? 'تسويق' : 'link'}` : ''}${hidden ? ` · ${hidden} ${ar ? 'مخفي' : 'hidden'}` : ''}`)}
              ${card('fa-bag-shopping', 'bg-amber-50 text-amber-600', orders.length, ar ? 'إجمالي الطلبات' : 'Total orders', `${open} ${ar ? 'مفتوح' : 'open'} · ${done.length} ${ar ? 'مكتمل' : 'completed'}${lost ? ` · ${lost} ${ar ? 'ملغي/مرتجع' : 'cancelled'}` : ''}`)}
              ${card('fa-sack-dollar', 'bg-green-50 text-green-600', formatCurrency(sales), ar ? 'مبيعات مكتملة' : 'Completed sales', done.length ? `${ar ? 'متوسط الطلب' : 'Avg order'} ${formatCurrency(avgOrder)}` : '')}
              ${card('fa-star', 'bg-yellow-50 text-yellow-500', rev ? avg.toFixed(1) : '—', ar ? 'متوسط التقييم' : 'Average rating', rev ? `${rev} ${ar ? 'تقييم' : 'reviews'}` : (ar ? 'لسه مفيش تقييمات' : 'No reviews yet'))}
            </div>
            <div class="grid lg:grid-cols-3 gap-6 mb-6">
              ${box(ar ? 'آخر 14 يوم' : 'Last 14 days', '<div id="stInsLine"></div>', 'lg:col-span-2')}
              ${box(ar ? 'الطلبات حسب الحالة' : 'Orders by status', '<div id="stInsDonut"></div>')}
            </div>
            <div class="grid lg:grid-cols-2 gap-6 mb-6">
              ${box(ar ? 'أكتر المعروضات طلباً' : 'Top listings by orders', top.length ? '<div id="stInsTop"></div>' : `<p class="text-sm text-gray-400">${ar ? 'لسه مفيش طلبات تتحسب' : 'No orders yet'}</p>`)}
              ${box(ar ? 'عمولة المنصة والتسويق' : 'Platform commission & marketing', `
                <div id="stInsDues" class="text-sm text-gray-400">${ar ? 'بنحمّل رصيد المستحقات…' : 'Loading balance…'}</div>
                ${(ty === 'affiliate' || ty === '' || affs.length) ? `<div class="mt-4 pt-4 border-t border-gray-100 grid grid-cols-2 gap-3 text-center"><div><p class="text-xl font-black text-gray-900">${clicks}</p><p class="text-xs text-gray-500">${ar ? 'إجمالي ضغطات «اشتر»' : 'Total buy clicks'}</p></div><div><p class="text-xl font-black text-gray-900">${aconf}</p><p class="text-xs text-gray-500">${ar ? 'طلبات مؤكدة' : 'Confirmed'}</p></div></div><div id="stInsClicks" class="text-xs text-gray-500 mt-3 text-center"></div>${affs.length ? `<div class="mt-4"><p class="text-xs font-black text-gray-700 mb-2">${ar ? 'عدد الضغطات على كل منتج' : 'Clicks per product'}</p><div class="divide-y divide-gray-50 max-h-64 overflow-y-auto">${affs.slice().sort((a, b) => (Number(b.clicks) || 0) - (Number(a.clicks) || 0)).map(a => `<div class="flex items-center justify-between gap-3 py-2 text-sm"><span class="truncate text-gray-700">${esc(a.title || '')}</span><span class="font-black text-navy-700 whitespace-nowrap"><i class="fa-solid fa-hand-pointer me-1 text-xs"></i>${Number(a.clicks) || 0}</span></div>`).join('')}</div></div>` : ''}` : ''}`)}
            </div>
            ${box(ar ? 'الزوار والعملاء العائدون (كل متاجرك)' : 'Visitors & repeat customers (all your stores)', `<div id="stInsVis" class="text-sm text-gray-400">${ar ? 'بنحمّل بيانات الزوار…' : 'Loading visitors…'}</div>`, 'mb-6')}
            ${direct ? `<p class="text-xs text-gray-400">${ar ? 'من الطلبات دي ' + direct + ' بيع مباشر (العميل دفع لك مباشرة).' : direct + ' of these orders are direct sales.'}</p>` : ''}`;
            if (MC) {
                const lc = MC.line(labels, [{ name: ar ? 'المبيعات' : 'Sales', color: palette.teal, vals: amt, unit: ar ? 'ج.م' : 'EGP' }, { name: ar ? 'الطلبات' : 'Orders', color: palette.gold, vals: cnt }], ar);
                const lh = body.querySelector('#stInsLine'); lh.innerHTML = lc.html; lc.bind(lh);
                const cWait = n('pending') + n('accepted'), cProg = orders.length - done.length - lost - cWait;
                body.querySelector('#stInsDonut').innerHTML = MC.donut([
                    { label: ar ? 'مكتملة' : 'Completed', value: done.length, color: palette.teal }, { label: ar ? 'جارية' : 'In progress', value: Math.max(0, cProg), color: palette.gold },
                    { label: ar ? 'بانتظار' : 'Waiting', value: cWait, color: palette.navy }, { label: ar ? 'ملغاة/مرتجعة' : 'Cancelled/refunded', value: lost, color: palette.rose }], ar ? 'طلب' : 'orders', ar);
                const th = body.querySelector('#stInsTop'); if (th) th.innerHTML = MC.bars(top.map(x => ({ label: x.label, value: x.value, color: palette.teal })));
            }
            // commission balance (only when the dues system answers) + remaining marketing clicks
            const dh = body.querySelector('#stInsDues');
            try {
                const d = await window.secureApiCall('/api/dues', 'myDues', {});
                if (!body.contains(dh)) return;
                dh.className = '';
                const cm = d.commission || {}, rate = x => x ? (x.mode === 'fixed' ? formatCurrency(x.value) + (ar ? ' للطلب' : '/order') : x.value + '%') : '—';
                const rateTxt = (cm.products && cm.services && cm.products.value === cm.services.value && cm.products.mode === cm.services.mode) ? rate(cm.products)
                    : (ar ? 'منتجات ' : 'Products ') + rate(cm.products) + ' · ' + (ar ? 'خدمات ' : 'Services ') + rate(cm.services);
                const row = (l, v, cls) => `<div class="flex items-center justify-between py-2 border-b border-gray-50"><span class="text-sm text-gray-600">${l}</span><span class="text-base font-black ${cls || 'text-gray-900'}">${v}</span></div>`;
                const pct = d.limit ? Math.min(100, Math.round((d.owed || 0) / d.limit * 100)) : 0;
                dh.innerHTML = `${row(ar ? 'إجمالي البيع' : 'Total sales', formatCurrency(d.totalSales || 0))}
                  ${row(ar ? 'نسبة عمولة المنصة على البيع' : 'Platform commission rate', rateTxt)}
                  ${row(ar ? 'إجمالي العمولة المحسوبة' : 'Total commission accrued', formatCurrency(d.totalAccrued || 0))}
                  ${row(ar ? 'اللي اتسدّد للمنصة' : 'Paid to the platform', formatCurrency(d.totalPaid || 0), 'text-green-700')}
                  ${row(ar ? 'المستحق للمنصة دلوقتي' : 'Owed to the platform now', formatCurrency(d.owed || 0), d.blocked ? 'text-red-600' : 'text-gray-900')}
                  <div class="mt-3"><div class="flex justify-between text-[11px] text-gray-500 mb-1"><span>${ar ? 'قربك من حد الإيقاف' : 'Closeness to the limit'}</span><span>${formatCurrency(d.owed || 0)} / ${formatCurrency(d.limit || 0)}</span></div>
                    <div class="h-2 rounded-full bg-gray-100 overflow-hidden"><div class="h-2 rounded-full ${d.blocked ? 'bg-red-500' : (pct >= 80 ? 'bg-amber-500' : 'bg-teal-500')}" data-w="${pct}"></div></div></div>
                  ${d.blocked ? `<div class="mt-3 p-3 rounded-xl bg-red-50 text-red-700 text-xs font-bold">${ar ? '⛔ وصلت للحد الأقصى — المتجر واقف مؤقتاً والطلبات الجديدة محجوزة. سدّد المستحق وارفع إثبات الدفع عشان تتفعّل.' : 'Limit reached — new orders are held until you pay.'}</div>` : ''}
                  ${d.heldCount ? `<p class="text-xs text-red-600 font-bold mt-2">${ar ? d.heldCount + ' طلب محجوب بانتظار السداد' : d.heldCount + ' held orders waiting for payment'}</p>` : ''}
                  <div class="mt-3 p-3 rounded-xl bg-teal-50 text-teal-800 text-xs leading-relaxed">${ar ? '🔒 اطمن: لو المستحق وصل للحد، المتجر بيوقف استقبال الطلبات مؤقتاً، لكن طلبات العملاء <b>محجوزة ومحفوظة ليك مش بتضيع</b>. أول ما تسدّد وتتأكد الإدارة من الدفع، كل الطلبات المحجوزة بتظهرلك.' : 'Relax: when the limit is reached the store pauses, but customer orders are kept and shown once you pay.'}</div>
                  <a href="#dues" class="mt-3 w-full btn-primary py-3 text-sm flex items-center justify-center gap-2"><i class="fa-solid fa-wallet"></i>${ar ? 'ادفع المستحق وارفع إثبات الدفع' : 'Pay now & upload proof'}</a>`;
                dh.querySelectorAll('[data-w]').forEach(e => { e.style.width = e.getAttribute('data-w') + '%'; });
            } catch (e) { if (dh && body.contains(dh)) dh.textContent = ar ? 'رصيد العمولة غير متاح حالياً.' : 'Commission balance unavailable.'; }
            const vh = body.querySelector('#stInsVis');
            try {
                const r = await window.secureApiCall('/api/analytics', 'sellerReport', {});
                if (vh && body.contains(vh)) {
                    const v = r.visitors.split, c = r.customers, k = (val, lab, sub) => `<div class="text-center"><p class="text-xl font-black text-gray-900">${val}</p><p class="text-xs text-gray-500">${lab}</p>${sub ? `<p class="text-[11px] text-gray-400">${sub}</p>` : ''}</div>`;
                    vh.className = '';
                    vh.innerHTML = `<div class="grid grid-cols-2 sm:grid-cols-4 gap-4">${k(v.total, ar ? 'زوار آخر 30 يوم' : 'Visitors, 30 days', `${v.new} ${ar ? 'جديد' : 'new'} · ${v.returning} ${ar ? 'عائد' : 'returning'}`)}${k(c.buyers, ar ? 'عملاء اشتروا' : 'Buyers')}${k((c.repeatRate || 0) + '%', ar ? 'نسبة العملاء العائدين' : 'Repeat rate', `${c.repeatBuyers || 0} ${ar ? 'اشتروا مرتين+' : 'bought 2+ times'}`)}${k(c.avgGapDays == null ? '—' : c.avgGapDays, ar ? 'يوم بين الطلبات' : 'Days between orders')}</div>`;
                    // listing views (counted once per browser per listing per day; owners' own visits are ignored)
                    const vw = r.views || { last30: 0, top: [] }, titleOf = Object.fromEntries(list.map(x => [x.id, x.title || x.id]));
                    const topV = (vw.top || []).filter(t => titleOf[t.id]).slice(0, 5);
                    vh.insertAdjacentHTML('beforeend', `<div class="mt-4 pt-4 border-t border-gray-100"><div class="grid grid-cols-2 gap-4 mb-3">${k(Number(vw.last30 || 0).toLocaleString('en-US'), ar ? 'مشاهدات المعروضات (30 يوم)' : 'Listing views (30 days)')}${k(orders.length && vw.last30 ? (Math.round(orders.length / vw.last30 * 1000) / 10) + '%' : '—', ar ? 'طلبات ÷ مشاهدات' : 'Orders ÷ views')}</div>${topV.length ? `<p class="text-xs font-bold text-gray-600 mb-1">${ar ? 'الأكثر مشاهدة' : 'Most viewed'}</p>${topV.map(t => `<div class="flex justify-between text-xs text-gray-600 py-0.5"><span class="truncate me-2">${escapeHtml(titleOf[t.id])}</span><b>${t.views}</b></div>`).join('')}` : `<p class="text-[11px] text-gray-400">${ar ? 'المشاهدات بتتسجّل من دلوقتي — هتظهر هنا مع أول زوار.' : 'Views are counted from now on — they appear here with the first visitors.'}</p>`}</div>`);
                }
            } catch (e) { if (vh && body.contains(vh)) vh.textContent = ar ? 'بيانات الزوار غير متاحة حالياً.' : 'Visitor data unavailable.'; }
            const ch = body.querySelector('#stInsClicks');
            if (ch) { try { const a = await window.db.collection('marketer_accounts').doc(AppState.currentUser.uid).get(); const x = a.exists ? a.data() : null; if (x && x.clicksLimited && body.contains(ch)) ch.textContent = (ar ? 'نقرات متبقية في الباقة: ' : 'Clicks left in plan: ') + (Number(x.clicksLeft) || 0); } catch (e) { /* not readable → just skip */ } }
        },

        _tabOverview(body, st) {
            const list = this._storeListings(), ids = new Set(list.map(x => x.id));
            const orders = this._D.orders.filter(o => ids.has(o.serviceId));
            const S = window.ORDER_STATUS || {};
            const isLost = o => [S.CANCELLED, S.REFUNDED].includes(o.status), isDone = o => o.status === S.COMPLETED;
            const isOpen = o => !isDone(o) && !isLost(o) && o.status !== S.PENDING;
            const done = orders.filter(isDone), lost = orders.filter(isLost), open = orders.filter(isOpen), pending = orders.filter(o => o.status === S.PENDING);
            const sales = done.reduce((n, o) => n + (Number(o.price) || 0), 0), pipeline = open.reduce((n, o) => n + (Number(o.price) || 0), 0);
            const buyers = new Set(orders.map(o => o.buyerId)), repeat = Array.from(buyers).filter(b => orders.filter(o => o.buyerId === b).length > 1).length;
            const rev = list.reduce((n, x) => n + (Number(x.reviewCount) || 0), 0);
            const avg = rev ? list.reduce((n, x) => n + (Number(x.rating) || 0) * (Number(x.reviewCount) || 0), 0) / rev : 0;
            const views = list.reduce((n, x) => n + (Number(x.views) || 0), 0);
            const f = isFeatured(st);
            const ty = typeOf(st), affs = this._D.aff.filter(a => (a.storeId || AppState.currentUser.uid) === st.id);
            const activeCount = list.filter(x => x.active !== false && x.status !== 'paused').length;
            const itemCount = list.length + (ty === 'affiliate' || ty === '' ? affs.length : 0);
            const itemLabel = isSvc(ty) ? (isAr() ? 'خدمات' : 'Services') : ty === 'products' ? (isAr() ? 'منتجات' : 'Products') : ty === 'affiliate' ? (isAr() ? 'منتجات التسويق' : 'Marketing products') : (isAr() ? 'منتجات وخدمات' : 'Listings');
            const firstLabel = isSvc(ty) ? (isAr() ? 'أضف أول خدمة' : 'Add your first service') : (isAr() ? 'أضف أول منتج' : 'Add your first product');
            const policyTodo = ty === 'affiliate' ? [] : isSvc(ty)
                ? [[!!st.returnPolicy, isAr() ? 'حدد سياسة الإلغاء والتعديل' : 'Add a cancellation policy', 'settings']]
                : [[!!(st.shippingPolicy && st.returnPolicy), isAr() ? 'حدد سياسة الشحن والاسترجاع' : 'Add shipping & return policy', 'settings']];
            const todo = [
                [!!st.logo, isAr() ? 'ارفع شعار المتجر' : 'Upload a logo', 'design'], [!!st.banner, isAr() ? 'أضف صورة غلاف' : 'Add a cover image', 'design'],
                [!!st.tagline, isAr() ? 'اكتب شعارًا مختصرًا' : 'Write a tagline', 'settings'], [(st.description || '').length >= 40, isAr() ? 'اكتب وصفًا للمتجر (40 حرف+)' : 'Write a description', 'settings'],
                ...policyTodo, [itemCount > 0, firstLabel, ty === 'affiliate' ? 'affiliate' : 'products'],
            ];
            const card = (ic, col, v, l) => `<div class="bg-white rounded-2xl border border-gray-100 shadow-sm p-4"><div class="w-10 h-10 rounded-xl ${col} flex items-center justify-center mb-2"><i class="fa-solid ${ic}"></i></div><p class="text-2xl font-black text-gray-900">${v}</p><p class="text-xs text-gray-500">${l}</p></div>`;
            const row = (k, v) => `<div class="flex justify-between gap-3 py-2 border-b border-gray-50 text-sm"><span class="text-gray-500">${k}</span><span class="font-bold text-gray-900 text-end">${v}</span></div>`;
            const dateOf = (t) => toMs(t) ? new Date(toMs(t)).toLocaleDateString(isAr() ? 'ar-EG' : 'en-GB') : '—';
            const roleTy = ty || (list.some(x => x.listingType === 'product') ? 'products' : 'services');

            // per-listing performance
            const perItem = list.map(x => { const os = orders.filter(o => o.serviceId === x.id); return { x, count: os.length, sales: os.filter(isDone).reduce((n, o) => n + (Number(o.price) || 0), 0) }; })
                .sort((a, b) => (b.count - a.count) || (b.sales - a.sales)).slice(0, 6);
            const maxCount = Math.max(1, ...perItem.map(r => r.count));
            const recent = orders.slice().sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt)).slice(0, 8);

            const info = `
            <div class="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 mb-5">
              <div class="flex flex-wrap items-center gap-4 mb-3">
                <img loading="lazy" decoding="async" src="${esc(st.logo || fallbackLogo(st.name))}" class="w-16 h-16 rounded-2xl object-cover border border-gray-100" data-on-error="this.src='${fallbackLogo(st.name)}'">
                <div class="min-w-0 flex-1"><h2 class="text-xl font-black text-gray-900 truncate">${esc(st.name || '—')}</h2>
                  <div class="flex flex-wrap items-center gap-2 mt-1">${roleBadge(roleTy, true)}
                    <span class="text-xs font-bold px-2.5 py-1 rounded-full ${st.status === 'paused' ? 'bg-gray-100 text-gray-600' : 'bg-green-50 text-green-700'}">${st.status === 'paused' ? (isAr() ? 'موقوف' : 'Paused') : (isAr() ? 'نشط' : 'Active')}</span>
                    ${f ? `<span class="text-xs font-bold px-2.5 py-1 rounded-full bg-amber-50 text-amber-700"><i class="fa-solid fa-star"></i> ${isAr() ? 'متجر مميز' : 'Featured'}</span>` : ''}</div></div>
              </div>
              <div class="grid sm:grid-cols-2 gap-x-4" data-style="column-gap:2rem">
                ${row(isAr() ? 'تاريخ الإنشاء' : 'Created', dateOf(st.createdAt))}
                ${row(isAr() ? 'الموقع' : 'Location', esc([countryName(st.country), st.city].filter(Boolean).join(' — ') || '—'))}
                ${row(isAr() ? 'التصنيفات' : 'Categories', esc(catIds(st).map(catLabel).join('، ') || (isSvc(ty) ? (isAr() ? 'خدمات' : 'Services') : '—')))}
                ${row(isAr() ? 'ترتيب العرض' : 'Display order', esc((SORT_MODES.find(m => m[0] === (st.sortMode || 'newest')) || SORT_MODES[0])[isAr() ? 1 : 2]))}
                ${row(isAr() ? 'الإعلانات النشطة' : 'Active listings', activeCount + ' / ' + list.length)}
                ${row(isAr() ? 'الزيارات (مشاهدات الإعلانات)' : 'Listing views', views ? views.toLocaleString('en-US') : '—')}
              </div>
            </div>`;

            const kpis = ty === 'affiliate'
                ? `<div class="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                    ${card('fa-link', 'bg-blue-50 text-blue-600', itemCount, itemLabel)}
                    ${card('fa-arrow-pointer', 'bg-amber-50 text-amber-600', affs.reduce((n, a) => n + (Number(a.clicks) || 0), 0), isAr() ? 'ضغطات على «اشتر»' : 'Buy clicks')}
                    ${card('fa-circle-check', 'bg-green-50 text-green-600', affs.reduce((n, a) => n + (Number(a.confirmedCount) || 0), 0), isAr() ? 'طلبات مؤكدة' : 'Confirmed orders')}
                    ${card('fa-percent', 'bg-purple-50 text-purple-600', (() => { const c = affs.reduce((n, a) => n + (Number(a.clicks) || 0), 0), k = affs.reduce((n, a) => n + (Number(a.confirmedCount) || 0), 0); return c ? (k / c * 100).toFixed(1) + '%' : '—'; })(), isAr() ? 'نسبة التحويل' : 'Conversion')}
                  </div>`
                : `<div class="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
                    ${card('fa-box', 'bg-blue-50 text-blue-600', itemCount, itemLabel)}
                    ${card('fa-inbox', 'bg-indigo-50 text-indigo-600', orders.length, isAr() ? 'إجمالي الطلبات' : 'Total orders')}
                    ${card('fa-bell', 'bg-rose-50 text-rose-600', pending.length, isAr() ? 'طلبات جديدة تنتظر ردك' : 'Awaiting your reply')}
                    ${card('fa-bag-shopping', 'bg-amber-50 text-amber-600', open.length, isAr() ? 'طلبات جارية' : 'Open orders')}
                    ${card('fa-circle-check', 'bg-green-50 text-green-600', done.length, isAr() ? 'طلبات مكتملة' : 'Completed')}
                    ${card('fa-ban', 'bg-gray-100 text-gray-600', lost.length, isAr() ? 'ملغاة / مرتجعة' : 'Cancelled / refunded')}
                    ${card('fa-sack-dollar', 'bg-green-50 text-green-600', formatCurrency(sales), isAr() ? 'مبيعات مكتملة' : 'Completed sales')}
                    ${card('fa-hourglass-half', 'bg-yellow-50 text-yellow-600', formatCurrency(pipeline), isAr() ? 'قيمة الطلبات الجارية' : 'Open orders value')}
                    ${card('fa-receipt', 'bg-teal-50 text-teal-600', done.length ? formatCurrency(sales / done.length) : '—', isAr() ? 'متوسط قيمة الطلب' : 'Average order')}
                    ${card('fa-users', 'bg-sky-50 text-sky-600', buyers.size + (buyers.size ? ` <span class="text-sm text-gray-400">(${repeat} ${isAr() ? 'متكرر' : 'repeat'})</span>` : ''), isAr() ? 'عملاء' : 'Customers')}
                    ${card('fa-star', 'bg-yellow-50 text-yellow-500', rev ? avg.toFixed(1) + ' <span class="text-sm text-gray-400">(' + rev + ')</span>' : '—', isAr() ? 'التقييم' : 'Rating')}
                    ${card('fa-eye', 'bg-slate-50 text-slate-600', views ? views.toLocaleString('en-US') : '—', isAr() ? 'مشاهدات' : 'Views')}
                  </div>`;

            const charts = ty === 'affiliate' ? '' : `
            <div class="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 mb-6">
              <div class="flex flex-wrap items-center justify-between gap-2 mb-3"><h3 class="font-black text-gray-900">${isAr() ? 'أداء المتجر' : 'Store performance'}</h3>
                <div class="flex gap-1" id="stChartTabs">${[1, 7, 30, 90].map((n, i) => `<button type="button" data-n="${n}" class="px-3 py-1 rounded-lg text-xs font-bold ${n === 30 ? 'bg-navy-800 text-white' : 'bg-gray-100 text-gray-600'}">${n === 1 ? (isAr() ? 'اليوم' : 'Today') : n + ' ' + (isAr() ? 'يوم' : 'd')}</button>`).join('')}</div></div>
              <div class="grid lg:grid-cols-3 gap-6"><div class="lg:col-span-2" id="stChartMain"></div><div id="stChartSide"></div></div>
            </div>
            <div class="grid lg:grid-cols-2 gap-6 mb-6">
              <div class="bg-white rounded-2xl border border-gray-100 shadow-sm p-5"><h3 class="font-black text-gray-900 mb-3">${isSvc(ty) ? (isAr() ? 'أكثر الخدمات طلباً' : 'Top services') : (isAr() ? 'أكثر المنتجات طلباً' : 'Top products')}</h3>
                ${perItem.length ? perItem.map(r => `<div class="mb-3"><div class="flex justify-between text-sm mb-1"><span class="font-bold text-gray-800 truncate w-2/3">${esc(r.x.title || '—')}</span><span class="text-gray-500">${r.count} ${isAr() ? 'طلب' : 'orders'} · ${formatCurrency(r.sales)}</span></div><div class="h-2 bg-gray-100 rounded-full overflow-hidden"><div class="h-full bg-turquoise-500 rounded-full" data-w="${Math.round(r.count / maxCount * 100)}"></div></div></div>`).join('') : `<p class="text-sm text-gray-400">${isAr() ? 'لسه مفيش طلبات.' : 'No orders yet.'}</p>`}
              </div>
              <div class="bg-white rounded-2xl border border-gray-100 shadow-sm p-5"><h3 class="font-black text-gray-900 mb-3">${isAr() ? 'آخر الطلبات' : 'Recent orders'}</h3>
                ${recent.length ? `<div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr class="text-gray-400 text-xs text-start"><th class="text-start pb-2">${isAr() ? 'الطلب' : 'Order'}</th><th class="text-start pb-2">${isAr() ? 'العميل' : 'Customer'}</th><th class="text-start pb-2">${isAr() ? 'السعر' : 'Price'}</th><th class="text-start pb-2">${isAr() ? 'الحالة' : 'Status'}</th><th class="text-start pb-2">${isAr() ? 'التاريخ' : 'Date'}</th><th></th></tr></thead><tbody>
                  ${recent.map(o => `<tr class="border-t border-gray-50"><td class="py-2 pe-4 max-w-xs truncate font-bold">${esc(o.serviceTitle || '—')}</td><td class="pe-4 text-gray-600">${esc(o.buyerName || '—')}</td><td class="pe-4 font-bold">${formatCurrency(o.price || 0)}</td><td class="pe-2"><span class="status-badge ${getStatusClass(o.status)} text-[11px]">${getStatusText(o.status)}</span></td><td class="pe-4 text-gray-500 whitespace-nowrap">${dateOf(o.createdAt)}</td><td><button data-on-click="openWorkspace('${esc(o.id)}')" class="text-xs font-bold text-navy-700 underline">${isAr() ? 'فتح' : 'Open'}</button></td></tr>`).join('')}
                </tbody></table></div>` : `<p class="text-sm text-gray-400">${isAr() ? 'لسه مفيش طلبات.' : 'No orders yet.'}</p>`}
              </div>
            </div>`;

            body.innerHTML = `
            ${info}
            ${this.shareBarHtml(st.id, st.name)}
            ${kpis}
            ${charts}
            <div class="grid lg:grid-cols-2 gap-6">
              <div class="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
                <h3 class="font-black text-gray-900 mb-3">${isAr() ? 'خطوات لتحسين متجرك' : 'Improve your store'}</h3>
                <div class="space-y-2">${todo.map(t => `<button data-on-click="StoresManager.setTab('${t[2]}')" class="w-full flex items-center gap-3 text-start text-sm p-2.5 rounded-xl ${t[0] ? 'text-gray-400' : 'bg-amber-50 text-amber-900 font-bold hover:bg-amber-100'}"><i class="fa-solid ${t[0] ? 'fa-circle-check text-green-500' : 'fa-circle-exclamation text-amber-500'}"></i>${t[1]}</button>`).join('')}</div>
              </div>
              <div class="bg-white rounded-2xl border ${f ? 'border-amber-300' : 'border-gray-100'} shadow-sm p-5">
                <h3 class="font-black text-gray-900 mb-2 flex items-center gap-2"><i class="fa-solid fa-star text-amber-500"></i>${isAr() ? 'الظهور في أول الصفحة' : 'Top placement'}</h3>
                ${f ? `<p class="text-sm text-amber-900">${isAr() ? 'متجرك مميز حاليًا — باقة' : 'Featured — package'} <b>${esc(st.planName || '')}</b> ${isAr() ? 'لحد' : 'until'} <b>${new Date(toMs(st.featuredUntil)).toLocaleDateString(isAr() ? 'ar-EG' : 'en-GB')}</b></p>`
                    : `<p class="text-sm text-gray-500 mb-3">${isAr() ? 'متجرك مش ظاهر في الأول. اختار باقة علشان يظهر في أول الصفحة الرئيسية.' : 'Not featured yet.'}</p>`}
                <button data-on-click="StoresManager.setTab('promo')" class="mt-3 btn-primary px-5 py-2.5 text-sm">${isAr() ? 'عرض الباقات' : 'See packages'}</button>
              </div>
            </div>`;
            body.querySelectorAll('[data-w]').forEach(e => { e.style.width = e.getAttribute('data-w') + '%'; });
            if (ty !== 'affiliate') this._drawStoreChart(body, orders, 30, { done: done.length, open: open.length + pending.length, lost: lost.length });
        },

        // Orders/sales line chart for the last n days + a status donut (MallCharts, js/mall-charts.js — pure SVG).
        _drawStoreChart(body, orders, n, counts) {
            const MC = window.MallCharts, main = body.querySelector('#stChartMain'), side = body.querySelector('#stChartSide');
            if (!MC || !main) { if (main) main.innerHTML = ''; return; }
            const S = window.ORDER_STATUS || {}, day = 864e5, end = new Date(); end.setHours(23, 59, 59, 999);
            // n === 1 → "today", drawn per hour; otherwise one point per day
            const hourly = n === 1, step = hourly ? 36e5 : day, buckets = hourly ? 24 : n;
            const start = hourly ? end.getTime() - day + 1 : end.getTime() - n * day + 1, labels = [], sales = [], cnt = [];
            for (let i = 0; i < buckets; i++) { const d = new Date(start + i * step); labels.push(hourly ? d.getHours() + ':00' : d.getDate() + '/' + (d.getMonth() + 1)); sales.push(0); cnt.push(0); }
            orders.forEach(o => { const t = toMs(o.createdAt); if (t < start || t > end.getTime()) return; const k = Math.floor((t - start) / step); if (k < 0 || k >= buckets) return; cnt[k] += 1; if (o.status === S.COMPLETED) sales[k] += Number(o.price) || 0; });
            const lc = MC.line(labels, [{ name: isAr() ? 'المبيعات المكتملة' : 'Completed sales', color: '#14B8A6', vals: sales, unit: isAr() ? 'ج.م' : 'EGP' }, { name: isAr() ? 'عدد الطلبات' : 'Orders', color: '#E0B872', vals: cnt }], isAr());
            main.innerHTML = `<p class="text-sm text-gray-500 mb-2">${n === 1 ? (isAr() ? 'النهارده: ' : 'Today: ') : n + ' ' + (isAr() ? 'يوم: ' : 'days: ')}<b>${cnt.reduce((a, v) => a + v, 0)}</b> ${isAr() ? 'طلب — مبيعات مكتملة ' : 'orders — completed sales '}<b>${formatCurrency(sales.reduce((a, v) => a + v, 0))}</b></p>` + lc.html;
            lc.bind(main);
            if (side && counts) side.innerHTML = MC.donut([{ label: isAr() ? 'مكتملة' : 'Completed', value: counts.done, color: '#14B8A6' }, { label: isAr() ? 'جارية / جديدة' : 'Open / new', value: counts.open, color: '#E0B872' }, { label: isAr() ? 'ملغاة/مرتجعة' : 'Cancelled', value: counts.lost, color: '#e11d48' }], isAr() ? 'طلب' : 'orders', isAr());
            const tabs = body.querySelector('#stChartTabs');
            if (tabs && !tabs.dataset.bound) { tabs.dataset.bound = '1'; tabs.addEventListener('click', e => { const b = e.target.closest('button[data-n]'); if (!b) return; tabs.querySelectorAll('button').forEach(x => { x.className = 'px-3 py-1 rounded-lg text-xs font-bold ' + (x === b ? 'bg-navy-800 text-white' : 'bg-gray-100 text-gray-600'); }); this._drawStoreChart(body, orders, +b.dataset.n, null); }); }
        },

        _tabProducts(body, st) {
            const D = this._D, ty = typeOf(st), mode = st.sortMode || 'newest', list = sortItems(this._storeListings(), mode);   // same order the customers see
            const title = isSvc(ty) ? (isAr() ? `خدمات المتجر (${list.length})` : `Store services (${list.length})`) : ty === 'products' ? (isAr() ? `منتجات المتجر (${list.length})` : `Store products (${list.length})`) : (isAr() ? `منتجات المتجر (${list.length})` : `Store listings (${list.length})`);
            const addProductBtn = `<button data-on-click="StoresManager.addProduct('product')" class="btn-primary px-4 py-2 text-sm"><i class="fa-solid fa-plus me-1"></i>${isAr() ? 'منتج' : 'Product'}</button>`;
            const addServiceBtn = isSvc(ty)
                ? `<button data-on-click="StoresManager.addProduct('service')" class="btn-primary px-4 py-2 text-sm"><i class="fa-solid fa-plus me-1"></i>${isAr() ? 'خدمة' : 'Service'}</button>`
                : `<button data-on-click="StoresManager.addProduct('service')" class="px-4 py-2 text-sm font-bold border-2 border-navy-200 text-navy-700 rounded-xl hover:bg-navy-50">${isAr() ? 'خدمة' : 'Service'}</button>`;
            body.innerHTML = `
            <div class="flex items-center justify-between mb-4"><h3 class="font-black text-gray-900">${title}</h3>
              <div class="flex gap-2">${isSvc(ty) ? '' : addProductBtn}${ty === 'products' ? '' : addServiceBtn}</div></div>
            ${list.length > 1 ? `<div class="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 mb-3 flex flex-wrap items-center gap-3">
              <label class="text-sm font-black text-gray-800"><i class="fa-solid fa-arrow-down-wide-short me-1 text-navy-600"></i>${isAr() ? 'ترتيب ظهور ' + (isSvc(ty) ? 'الخدمات' : 'المنتجات') + ' للعميل:' : 'Display order for customers:'}</label>
              <select data-on-change="StoresManager.setSortMode(this.value)" class="form-input text-sm max-w-xs">${SORT_MODES.map(m => `<option value="${m[0]}" ${m[0] === mode ? 'selected' : ''}>${esc(isAr() ? m[1] : m[2])}</option>`).join('')}</select>
              <p class="text-[11px] text-gray-400 w-full">${isAr() ? '📌 المثبّت بيظهر في الأول دايماً. وفي «الترتيب اليدوي» استخدم الأسهم ↑ ↓ لتحديد مين الأول ومين الأخير.' : 'Pinned items always come first. In manual mode use the arrows to set the order.'}</p></div>` : ''}
            ${list.length ? `<div class="space-y-3">${list.map((x, idx) => {
                const on = x.active !== false && x.status !== 'paused';
                return `<div class="bg-white rounded-2xl border ${x.storePin ? 'border-amber-300' : 'border-gray-100'} shadow-sm p-3 flex items-center gap-3 flex-wrap">
                  <div class="flex flex-col items-center gap-0.5 w-8"><button data-on-click="StoresManager.moveSort('${x.id}',-1)" class="text-gray-400 hover:text-navy-700 text-xs leading-none" title="${isAr() ? 'أعلى' : 'Up'}"><i class="fa-solid fa-chevron-up"></i></button><span class="text-xs font-black text-gray-500">${idx + 1}</span><button data-on-click="StoresManager.moveSort('${x.id}',1)" class="text-gray-400 hover:text-navy-700 text-xs leading-none" title="${isAr() ? 'أسفل' : 'Down'}"><i class="fa-solid fa-chevron-down"></i></button></div>
                  <button data-on-click="StoresManager.togglePin('${x.id}',${!!x.storePin})" class="w-9 h-9 rounded-lg ${x.storePin ? 'bg-amber-100 text-amber-600' : 'bg-gray-50 text-gray-400 hover:bg-amber-50'}" title="${isAr() ? (x.storePin ? 'إلغاء التثبيت' : 'تثبيت في الأول') : 'Pin to top'}"><i class="fa-solid fa-thumbtack text-xs"></i></button>
                  <img loading="lazy" decoding="async" src="${esc((window.getServiceImage && getServiceImage(x)) || '')}" class="w-16 h-16 rounded-xl object-contain bg-gray-50" data-on-error="this.style.visibility='hidden'">
                  <div class="flex-1 min-w-[10rem]"><p class="font-bold text-gray-900 truncate">${esc(x.title || '—')}</p>
                    <p class="text-xs text-gray-500">${formatCurrency(x.price || 0)} ${x.listingType === 'product' ? `· ${Number(x.shippingFee) > 0 ? (isAr() ? 'شحن ' + x.shippingFee + (x.shippingMode === 'cod' ? ' عند الاستلام' : ' أونلاين') : '') : (isAr() ? 'شحن مجاني' : 'free ship')}` : ''} · <span class="${on ? 'text-green-600' : 'text-gray-400'} font-bold">${on ? (isAr() ? 'نشط' : 'active') : (isAr() ? 'موقوف' : 'paused')}</span></p></div>
                  ${D.stores.length > 1 ? `<select data-on-change="StoresManager.moveListing('${x.id}',this.value)" class="text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white" title="${isAr() ? 'نقل لمتجر' : 'Move to store'}">${D.stores.map(m => `<option value="${esc(m.id)}" ${m.id === st.id ? 'selected' : ''}>${esc(m.name || m.id)}</option>`).join('')}</select>` : ''}
                  <button data-on-click="StoresManager.toggleListing('${x.id}',${on})" class="text-xs px-3 py-1.5 rounded-lg font-bold ${on ? 'bg-gray-100 text-gray-700' : 'bg-green-100 text-green-700'}">${on ? (isAr() ? 'إيقاف' : 'Pause') : (isAr() ? 'تفعيل' : 'Activate')}</button>
                  <button aria-label="تعديل" title="تعديل" data-on-click="navigateTo('add-service',{id:'${x.id}'})" class="w-9 h-9 bg-navy-50 text-navy-700 rounded-lg hover:bg-navy-100"><i class="fa-solid fa-pen text-xs"></i></button>
                </div>`; }).join('')}</div>`
              : `<div class="text-center bg-white rounded-2xl border border-dashed border-gray-200 py-14 text-gray-400">${isSvc(ty) ? (isAr() ? 'مفيش خدمات لسه — أضف أول خدمة' : 'No services yet — add your first one') : (isAr() ? 'المتجر فاضي — أضف أول منتج' : 'Empty store — add your first listing')}</div>`}`;
        },
        addProduct(type) { AppState.pendingStoreId = this._D.cur; ServicesManager.openAddServiceForm(type); },
        async toggleListing(id, isOn) {
            try { await window.db.collection(COLLECTIONS.SERVICES).doc(id).update({ active: !isOn, status: isOn ? 'paused' : 'active', updatedAt: serverTimestamp() }); this._cacheBust({ listingId: id }); await this._reloadDash(); this._renderDash(); }
            catch (e) { showToast(e.message, 'error'); }
        },
        // ── display order inside the store ──
        async setSortMode(mode) {
            const st = this._store(); if (!st || !SORT_MODES.some(m => m[0] === mode)) return;
            try { await window.db.collection(COLLECTIONS.STORES).doc(st.id).update({ sortMode: mode, updatedAt: serverTimestamp() }); st.sortMode = mode; this._cacheBust({ storeId: st.id }); this._renderDash(); showToast(isAr() ? '✅ تم تغيير الترتيب' : '✅ Order updated', 'success'); }
            catch (e) { showToast(e.message, 'error'); }
        },
        async togglePin(id, isPinned) {
            try { await window.db.collection(COLLECTIONS.SERVICES).doc(id).update({ storePin: !isPinned, updatedAt: serverTimestamp() }); const x = this._D.listings.find(l => l.id === id); if (x) x.storePin = !isPinned; this._cacheBust({ listingId: id }); this._renderDash(); }
            catch (e) { showToast(e.message, 'error'); }
        },
        // Moves one listing up (-1) / down (+1) and switches the store to manual mode so the order is kept.
        async moveSort(id, dir) {
            const st = this._store(); if (!st) return;
            // work on the CURRENT visible order so the arrows always move what the owner sees
            const cur = sortItems(this._storeListings(), st.sortMode || 'newest'), i = cur.findIndex(x => x.id === id), j = i + dir;
            if (i < 0 || j < 0 || j >= cur.length) return;
            const arr = cur.slice(); const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
            try {
                const batch = window.db.batch();
                arr.forEach((x, k) => { batch.update(window.db.collection(COLLECTIONS.SERVICES).doc(x.id), { sortOrder: (k + 1) * 10, updatedAt: serverTimestamp() }); x.sortOrder = (k + 1) * 10; });
                if ((st.sortMode || 'newest') !== 'manual') batch.update(window.db.collection(COLLECTIONS.STORES).doc(st.id), { sortMode: 'manual', updatedAt: serverTimestamp() });
                await batch.commit(); st.sortMode = 'manual'; this._cacheBust({ storeId: st.id }); this._renderDash();
            } catch (e) { showToast(e.message, 'error'); }
        },
        async moveListing(id, storeId) {
            try { await window.db.collection(COLLECTIONS.SERVICES).doc(id).update({ storeId, updatedAt: serverTimestamp() }); this._cacheBust({ listingId: id, storeId }); showToast(isAr() ? '✅ تم النقل' : '✅ Moved', 'success'); await this._reloadDash(); this._renderDash(); }
            catch (e) { showToast(e.message, 'error'); }
        },

        _tabSettings(body, st) {
            const inp = (id, label, val, max, ph) => `<div><label class="text-xs font-bold text-gray-600 block mb-1">${label}</label><input id="${id}" maxlength="${max}" class="form-input w-full" value="${esc(val || '')}" placeholder="${esc(ph || '')}"></div>`;
            body.innerHTML = `
            <div class="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 max-w-2xl space-y-4">
              ${inp('stName', isAr() ? 'اسم المتجر' : 'Store name', st.name, 60)}
              ${inp('stTagline', isAr() ? 'شعار مختصر' : 'Tagline', st.tagline, 80, isAr() ? 'مثال: أفضل الإلكترونيات بأقل سعر' : '')}
              <div><label class="text-xs font-bold text-gray-600 block mb-1">${isAr() ? 'عن المتجر — تفاصيل تظهر للعملاء في أول صفحة متجرك' : 'About the store — shown to customers at the top of your store page'}</label><textarea id="stDesc" rows="5" maxlength="500" data-on-input="document.getElementById('stDescN').textContent=this.value.length" placeholder="${isAr() ? 'اكتب عن متجرك: إيه اللي بتبيعه، خبرتك، طريقة الشحن والتواصل، وأي حاجة تطمّن العميل' : 'Tell customers about your store: what you sell, your experience, shipping and contact info'}" class="form-input w-full">${esc(st.description || '')}</textarea><p class="text-[11px] text-gray-400 mt-1"><span id="stDescN">${(st.description || '').length}</span> / 500</p></div>
              <div class="grid grid-cols-2 gap-3">
                <div><label class="text-xs font-bold text-gray-600 block mb-1">${isAr() ? 'الدولة' : 'Country'}</label><select id="stCountry" class="form-input w-full">${COUNTRIES.map(c => `<option value="${c[0]}" ${(st.country || 'EG') === c[0] ? 'selected' : ''}>${isAr() ? c[1] : c[2]}</option>`).join('')}</select></div>
                ${inp('stCity', isAr() ? 'المدينة' : 'City', st.city, 40)}
              </div>
              <div><label class="text-xs font-bold text-gray-600 block mb-1">${isAr() ? 'نوع المتجر' : 'Store kind'}</label>
                ${typeOf(st) ? `<p class="text-sm font-black text-navy-800 bg-navy-50 rounded-xl px-3 py-2.5 inline-flex items-center gap-2"><i class="fa-solid ${typeInfo(typeOf(st))[3]}"></i>${esc(typeLabel(typeOf(st)))}</p><p class="text-[11px] text-gray-400 mt-1">${isAr() ? 'نوع المتجر ثابت — لو عايز نوع تاني أنشئ متجر جديد.' : 'The store kind is fixed — create another store for a different kind.'}</p>`
                  : `<select id="stType" class="form-input w-full"><option value="">${isAr() ? '— اختار نوع المتجر (مرة واحدة) —' : '— pick the store kind (once) —'}</option>${STORE_TYPES.map(t => `<option value="${t[0]}">${esc(isAr() ? t[1] : t[2])}</option>`).join('')}</select><p class="text-[11px] text-amber-600 mt-1">${isAr() ? 'متجرك قديم ومفتوح لكل الأنواع. اختيار النوع هيظبط التبويبات وصفحة المتجر على نوع واحد.' : 'Older store: open to all kinds. Picking one tailors tabs and the store page.'}</p>`}</div>
              ${isSvc(typeOf(st)) ? '' : `<div><label class="text-xs font-bold text-gray-600 block mb-2">${isAr() ? 'إيه اللي بتبيعه؟ (من 1 لـ 3 أنواع)' : 'What do you sell? (1–3)'}</label>${catPicker(catIds(st), 'stCats')}</div>`}
              ${(typeOf(st) === 'products' || typeOf(st) === '') ? `<div><label class="text-xs font-bold text-gray-600 block mb-1">${isAr() ? 'سياسة الشحن' : 'Shipping policy'}</label><textarea id="stShipPol" rows="2" maxlength="400" class="form-input w-full" placeholder="${isAr() ? 'مثال: الشحن خلال 2-4 أيام عمل لكل المحافظات' : ''}">${esc(st.shippingPolicy || '')}</textarea></div>` : ''}
              ${typeOf(st) !== 'affiliate' ? `<div><label class="text-xs font-bold text-gray-600 block mb-1">${isSvc(typeOf(st)) ? (isAr() ? 'سياسة الإلغاء والتعديل' : 'Cancellation policy') : (isAr() ? 'سياسة الاسترجاع' : 'Return policy')}</label><textarea id="stRetPol" rows="2" maxlength="400" class="form-input w-full" placeholder="${isSvc(typeOf(st)) ? (isAr() ? 'مثال: تعديلين مجانًا، وإلغاء قبل بدء التنفيذ' : '') : (isAr() ? 'مثال: استرجاع خلال 14 يوم لو المنتج غير مطابق' : '')}">${esc(st.returnPolicy || '')}</textarea></div>` : ''}
              <p class="text-xs text-gray-400"><i class="fa-solid fa-shield-halved me-1"></i>${isAr() ? 'ممنوع كتابة أرقام هاتف أو روابط تواصل — كل التواصل داخل المنصة.' : 'Contact details are not allowed — keep communication on the platform.'}</p>
              <label class="flex items-center gap-2 text-sm"><input type="checkbox" id="stPaused" ${st.status === 'paused' ? 'checked' : ''}> ${isAr() ? 'إيقاف المتجر مؤقتًا (يختفي من الموقع)' : 'Pause store (hidden)'}</label>
              <div class="flex gap-3 pt-2"><button data-on-click="StoresManager.saveStore('settings')" class="btn-primary px-8 py-3">${isAr() ? 'حفظ الإعدادات' : 'Save'}</button>
                <button data-on-click="StoresManager.deleteStore()" class="px-5 py-3 text-sm font-bold text-rose-600 border-2 border-rose-200 rounded-xl hover:bg-rose-50">${isAr() ? 'حذف المتجر' : 'Delete store'}</button></div>
            </div>`;
        },

        _tabDesign(body, st) {
            this._draft = { productAnim: st.productAnim || 'fade', customTheme: st.customTheme || null, themeColor: st.themeColor || '#0f172a', logo: st.logo || '', banner: st.banner || '', layout: st.layout || 'grid3', theme: st.theme || 'classic', colorTouched: !!st.themeColor && st.themeColor !== '#0f172a' };
            body.innerHTML = `
            <div class="st-design-grid grid lg:grid-cols-2 gap-6">
              <div class="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 space-y-5">
                <div><p class="text-sm font-black text-gray-800 mb-2">${isAr() ? 'ثيم المتجر (6 تصميمات)' : 'Store theme (6 designs)'}</p>
                  <div id="stThemePicker" class="grid grid-cols-2 sm:grid-cols-3 gap-3"></div></div>
                <div><p class="text-sm font-black text-gray-800 mb-2">${isAr() ? 'لون المتجر' : 'Brand color'}</p>
                  <div class="flex flex-wrap items-center gap-2">${this.PALETTE.map(c => `<button type="button" data-on-click="StoresManager.draft('themeColor','${c}')" class="w-9 h-9 rounded-full border-4 ${this._draft.themeColor === c ? 'border-gray-400' : 'border-white'} shadow" data-style="background:${c}"></button>`).join('')}
                    <input type="color" id="stColor" value="${this._draft.themeColor}" data-on-change="StoresManager.draft('themeColor',this.value)" class="w-9 h-9 rounded-full cursor-pointer border-0 p-0" title="${isAr() ? 'لون مخصص' : 'Custom'}"></div></div>
                <div><p class="text-sm font-black text-gray-800 mb-2">${isAr() ? 'الشعار' : 'Logo'}</p><input type="file" id="stLogo" accept="image/*" class="text-xs"></div>
                <div><p class="text-sm font-black text-gray-800 mb-2">${isAr() ? 'صورة الغلاف' : 'Cover image'}</p><input type="file" id="stBanner" accept="image/*" class="text-xs mb-1"><button type="button" data-on-click="StoresManager.draft('banner','')" class="text-xs text-rose-600 font-bold">${isAr() ? 'إزالة الغلاف' : 'Remove cover'}</button></div>
                <div><p class="text-sm font-black text-gray-800 mb-2">${isAr() ? 'شكل عرض المنتجات' : 'Product layout'}</p>
                  <div class="flex gap-2">${[['grid3', isAr() ? '3 أعمدة' : '3 columns'], ['grid4', isAr() ? '4 أعمدة' : '4 columns'], ['list', isAr() ? 'قائمة' : 'List']].map(l => `<label class="flex-1 text-center text-sm font-bold p-2.5 border-2 border-gray-100 rounded-xl cursor-pointer has-[:checked]:border-navy-600 has-[:checked]:bg-navy-50"><input type="radio" name="stLayout" value="${l[0]}" class="hidden" ${this._draft.layout === l[0] ? 'checked' : ''} data-on-change="StoresManager.draft('layout','${l[0]}')">${l[1]}</label>`).join('')}</div></div>
                <div><label class="text-sm font-black text-gray-800 mb-2 block">${isAr() ? 'شريط إعلان أعلى المتجر' : 'Announcement bar'}</label><input id="stAnn" data-on-input="StoresManager._paintPreview()" maxlength="120" class="form-input w-full" value="${esc(st.announcement || '')}" placeholder="${isAr() ? 'مثال: خصم 20% على كل المنتجات هذا الأسبوع' : ''}"></div>
                <div id="stExtras"></div>
                <button data-on-click="StoresManager.saveStore('design')" class="btn-primary px-8 py-3">${isAr() ? 'حفظ التصميم' : 'Save design'}</button>
              </div>
              <div class="st-preview-col"><p class="text-sm font-black text-gray-800 mb-2">${isAr() ? 'معاينة مباشرة' : 'Live preview'}</p><div id="stPreview" class="rounded-3xl overflow-hidden border border-gray-100 shadow-sm bg-white"></div></div>
            </div>`;
            const up = (id, key, px, len) => { const el = document.getElementById(id); if (el) el.onchange = async () => { const f = el.files[0]; if (!f) return; try { this.draft(key, await uploadFile(f, 'stores', key + '_' + st.id, { maxPx: px, maxLen: len })); } catch (e) { showToast(e.message, 'error'); } }; };
            up('stLogo', 'logo', 300, 70000); up('stBanner', 'banner', 1200, 200000);
            this._paintPicker();
            this._paintPreview();
            if (window.StoreExtras) StoreExtras.paintEditor(this);
        },
        draft(key, val) {
            this._draft[key] = val;
            if (key === 'themeColor') this._draft.colorTouched = true;
            // picking a theme proposes its signature colour — unless the owner already chose his own
            if (key === 'theme' && window.StoreThemes) {
                const t = StoreThemes.get(val);
                if (t.accent && !this._draft.colorTouched) this._draft.themeColor = t.accent;
            }
            { const c = document.getElementById('stColor'); if (c) c.value = this._draft.themeColor; }
            if (key === 'theme' || key === 'themeColor') this._paintPicker();
            this._paintPreview();
        },
        _paintPicker() {
            const box = document.getElementById('stThemePicker'); if (!box || !window.StoreThemes) return;
            const c = this._draft.themeColor;
            const card = (t) => `
              <button type="button" data-on-click="StoresManager.draft('theme','${t.id}')" class="text-start p-2 rounded-2xl border-2 transition ${this._draft.theme === t.id ? 'border-navy-600 bg-navy-50' : 'border-gray-100 hover:border-gray-300'}">
                ${StoreThemes.thumb(t.id, c)}
                <p class="font-black text-sm text-gray-900 mt-2">${isAr() ? t.ar : t.en}${this._draft.theme === t.id ? ' ✓' : ''}</p>
                <p class="text-[11px] text-gray-500 leading-snug">${isAr() ? t.desc.ar : t.desc.en}</p>
              </button>`;
            const base = StoreThemes.LIST.filter(t => t.group !== 'pro'), pro = StoreThemes.LIST.filter(t => t.group === 'pro');
            box.className = '';
            box.innerHTML = `<p class="text-xs font-black text-gray-500 mb-2">${isAr() ? 'تصميمات أساسية' : 'Essentials'}</p>
              <div class="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-5">${base.map(card).join('')}</div>
              <p class="text-xs font-black text-gray-500 mb-2">${isAr() ? 'تصميمات حسب النشاط (الأنسب لـ…)' : 'By business type (best for…)'}</p>
              <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">${pro.map(card).join('')}</div>`;
        },
        _paintPreview() {
            const el = document.getElementById('stPreview'); if (!el || !window.StoreThemes) return;
            const st = this._store(), d = this._draft;
            const cardsMock = [1, 2, 3, 4].map(() => `<div class="service-card card" data-style="height:92px"></div>`).join('');
            StoreThemes.apply(el, d.theme, d.themeColor);
            el.style.overflow = 'hidden';
            el.innerHTML = StoreThemes.header(d.theme, {
                name: (st && st.name) || '', tagline: st && st.tagline, logo: d.logo, banner: d.banner, color: d.themeColor, featured: false,
                count: this._storeListings().length, rev: 0, avg: 0, loc: st ? [countryName(st.country), st.city].filter(Boolean).join(' — ') : '',
                desc: st && st.description, announcement: document.getElementById('stAnn')?.value || (st && st.announcement) || '',
                shippingPolicy: st && st.shippingPolicy, returnPolicy: st && st.returnPolicy,
                hero: (() => { const x = this._storeListings()[0]; return x ? { id: x.id, title: x.title || '', price: x.price || 0, image: (window.getServiceImage && getServiceImage(x)) || '' } : null; })(),
            }) + `<div data-style="display:grid;grid-template-columns:repeat(${d.layout === 'list' ? 1 : d.layout === 'grid4' ? 4 : 3},1fr);gap:10px;margin-top:18px">${cardsMock}</div>`;
        },

        async saveStore(section) {
            const st = this._store(); if (!st) return;
            const v = (id) => document.getElementById(id)?.value?.trim() || '';
            let patch = {};
            if (section === 'settings') {
                patch = { name: sanitizeInput(v('stName'), 60), tagline: sanitizeInput(v('stTagline'), 80), description: sanitizeInput(v('stDesc'), 500),
                    country: v('stCountry') || 'EG', city: sanitizeInput(v('stCity'), 40),
                    status: document.getElementById('stPaused')?.checked ? 'paused' : 'active' };
                if (document.getElementById('stShipPol')) patch.shippingPolicy = sanitizeInput(v('stShipPol'), 400);   // hidden fields (other store kinds) are left untouched
                if (document.getElementById('stRetPol')) patch.returnPolicy = sanitizeInput(v('stRetPol'), 400);
                const pickT = v('stType'); if (!typeOf(st) && isType(pickT)) patch.storeType = pickT;
                if (patch.name.length < 2) { showToast(isAr() ? 'اكتب اسم المتجر' : 'Enter a store name', 'warning'); return; }
                if (isDefaultStoreName(patch.name) && patch.status === 'active') { showToast(isAr() ? 'سمِّ متجرك باسم مميز قبل تفعيله (الاسم الافتراضي «متجري» لا يُفعَّل)' : 'Give your store a real name before activating it', 'warning'); return; }
                if (document.getElementById('stCats')) {
                    const cats = pickedCats('stCats');
                    if (!cats.length) { showToast(isAr() ? 'اختار نوع واحد على الأقل (من 1 لـ 3)' : 'Pick at least one category (1–3)', 'warning'); return; }
                    patch.categories = cats;
                }
            } else {
                patch = { theme: this._draft.theme, themeColor: this._draft.themeColor, logo: this._draft.logo, banner: this._draft.banner, layout: this._draft.layout, announcement: sanitizeInput(v('stAnn'), 120),
                    productAnim: (window.StoreExtras ? StoreExtras.validAnim(this._draft.productAnim) : 'fade'), customTheme: (window.StoreExtras && StoreExtras.safeCT(this._draft.customTheme)) || null };
            }
            if (window.scanFieldsForProhibited && window.scanFieldsForProhibited(Object.values(patch).filter(x => typeof x === 'string' && !x.startsWith('data:') && x.length < 600))) { showToast(window.prohibitedTextWarning(isAr()), 'error'); return; }
            const leak = window.scanFieldsForContactLeak && window.scanFieldsForContactLeak(Object.values(patch).filter(x => typeof x === 'string' && !x.startsWith('data:') && x.length < 600));
            if (leak) { showToast(window.contactLeakWarning(isAr()), 'error'); return; }
            showLoading();
            try {
                await window.db.collection(COLLECTIONS.STORES).doc(st.id).update({ ...patch, updatedAt: serverTimestamp() }); this._cacheBust({ storeId: st.id });   // storeId → the server also drops its cached copy of /s/<id> (appearance/layout edits used to show only after the 2–5 min edge cache expired)
                await this._reloadDash(); hideLoading(); this._renderDash();
                showToast(isAr() ? '✅ تم الحفظ' : '✅ Saved', 'success');
            } catch (e) { hideLoading(); showToast(e.message, 'error'); }
        },
        async deleteStore() {
            const st = this._store(); if (!st) return;
            const uid = AppState.currentUser.uid;
            const others = this._D.stores.filter(x => x.id !== st.id);
            // EVERY listing of this store, whatever its type (the old code only moved the store's own type and left the rest pointing at a store that no longer exists)
            const moved = this._D.listings.filter(l => (l.storeId || uid) === st.id);
            if (!others.length && moved.length) { showToast(isAr() ? 'ده متجرك الوحيد وفيه منتجات/خدمات. أنشئ متجر تاني الأول علشان تتنقل ليه، أو احذف المنتجات وبعدين احذف المتجر.' : 'This is your only store and it has listings. Create another store first, or delete the listings.', 'warning'); return; }
            const paidNote = isFeatured(st) ? (isAr() ? '\nالمتجر مميز حاليًا بباقة، والتمييز هيضيع مع الحذف.' : '\nThis store is currently featured; the package is lost with it.') : '';
            if (!confirm((isAr() ? `حذف متجر «${st.name}»؟ المنتجات مش هتتحذف، هتتنقل للمتجر الأول.` : `Delete "${st.name}"? Listings are kept.`) + paidNote)) return;
            showLoading();
            try {
                const target = others[0] ? others[0].id : uid;
                // Move listings in atomic batches; abort BEFORE deleting the store if any move fails (never leave listings pointing at a deleted store)
                for (let i = 0; i < moved.length; i += 400) {
                    const b = window.db.batch();
                    moved.slice(i, i + 400).forEach(l => b.update(window.db.collection(COLLECTIONS.SERVICES).doc(l.id), { storeId: target, updatedAt: serverTimestamp() }));
                    await b.commit();
                }
                await window.db.collection(COLLECTIONS.STORES).doc(st.id).delete();
                // Prove it is really gone on the server (a silent no-op delete is exactly what "the store is still there" looks like)
                try { const chk = await window.db.collection(COLLECTIONS.STORES).doc(st.id).get({ source: 'server' }); if (chk.exists) throw new Error('STILL_THERE'); }
                catch (e) { if (e && e.message === 'STILL_THERE') throw new Error(isAr() ? 'المتجر لسه موجود بعد الحذف — جرّب تاني أو بلّغ الدعم' : 'The store still exists after deleting — try again'); }
                // Every cache that could still list it: this browser (session + deleted-set + in-page feed) and the server's edge copy of the home feed
                this._markDeleted(st.id); this._cacheBust();
                if (window.resetHomeFeedCache) window.resetHomeFeedCache();
                this._all = (this._all || []).filter(x => x.id !== st.id);
                api({ action: 'purge', storeId: st.id }).catch(() => {});   // best effort — the page already works without it
                this._D.cur = null; await this._reloadDash(); hideLoading(); this._renderDash();
                showToast(isAr() ? 'تم حذف المتجر' : 'Store deleted', 'success');
            } catch (e) { hideLoading(); showToast(e.message, 'error'); }
        },

        _tabPromo(body, st) {
            const plans = this._D.plans, f = isFeatured(st);
            body.innerHTML = `<div class="bg-white rounded-2xl border border-gray-100 shadow-sm p-6 max-w-2xl">
              <h3 class="font-black text-gray-900 mb-1 flex items-center gap-2"><i class="fa-solid fa-star text-amber-500"></i>${isAr() ? 'تمييز المتجر في أعلى الصفحة' : 'Show at the top'} — ${esc(st.name)}</h3>
              ${f ? `<p class="text-sm bg-amber-50 border border-amber-200 rounded-xl p-3 my-3 text-amber-900">${isAr() ? 'المتجر مميز الآن — الباقة' : 'Featured now —'} <b>${esc(st.planName || '')}</b> ${isAr() ? 'حتى' : 'until'} <b>${new Date(toMs(st.featuredUntil)).toLocaleDateString(isAr() ? 'ar-EG' : 'en-GB')}</b>. ${isAr() ? 'شراء باقة أخرى يمدد المدة.' : 'Buying again extends it.'}</p>`
                  : `<p class="text-xs text-gray-400 my-3">${isAr() ? 'اختار باقة علشان متجرك يظهر بأولوية أعلى في الصفحة الرئيسية وقائمة المتاجر. كل باقة ليها أولوية ومميزات مختلفة.' : 'Pick a package to show your store higher. Each package has a different priority and features.'}</p>`}
              ${st.status === 'paused' ? `<p class="text-sm text-rose-600 font-bold mb-3">${isAr() ? 'المتجر متوقف — فعّله أولاً من الإعدادات' : 'Store is paused — enable it first in settings'}</p>` : ''}
              ${plans.length ? `<div class="space-y-3">${plans.slice().sort((a,b)=>((b.rank||0)-(a.rank||0))||((b.price||0)-(a.price||0))).map((p,i) => {
                  const feats = Array.isArray(p.features) ? p.features.filter(Boolean) : [];
                  const top = i === 0;
                  return `<div class="border-2 ${top ? 'border-amber-300 bg-amber-50/30' : 'border-gray-100'} rounded-2xl p-4 flex items-start justify-between gap-3">
                  <div class="min-w-0">
                    <div class="flex items-center gap-2 flex-wrap">
                      <p class="font-black text-gray-900">${esc(p.nameAr || p.name || '')}</p>
                      <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${top?'bg-amber-100 text-amber-700':'bg-gray-100 text-gray-600'}">${isAr() ? 'أولوية' : 'Priority'} ${p.rank||0}</span>
                      ${top ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">${isAr()?'أعلى أولوية':'Top priority'}</span>` : ''}
                    </div>
                    <p class="text-xs text-gray-500 mt-1">${Number(p.days) || 0} ${isAr() ? 'يوم' : 'days'}${p.description ? ' • ' + esc(p.description) : ''}</p>
                    ${feats.length ? `<ul class="mt-2 text-xs text-gray-700 space-y-1">${feats.map(f=>`<li class="flex items-start gap-1.5"><i class="fa-solid fa-check text-emerald-500 mt-0.5"></i><span>${esc(f)}</span></li>`).join('')}</ul>` : ''}
                  </div>
                  <button data-on-click="StoresManager.buyPlan('${esc(p.id)}')" class="btn-primary px-4 py-2 text-sm whitespace-nowrap">${Number(p.price) > 0 ? formatCurrency(p.price) : (isAr() ? 'مجاني' : 'Free')}</button>
                </div>`; }).join('')}</div>`
                : `<p class="text-sm text-gray-400 text-center py-6">${isAr() ? 'لا توجد باقات متاحة حالياً' : 'No packages available yet'}</p>`}</div>`;
        },

        async buyPlan(planId) {
            showLoading(isAr() ? 'جاري تجهيز الدفع...' : 'Preparing payment...');
            try {
                const out = await api({ action: 'buyPlan', planId, storeId: this._D.cur });
                hideLoading();
                if (out.redirectUrl) { window.location.href = out.redirectUrl; return; }
                showToast(isAr() ? '✅ تم تفعيل الباقة' : '✅ Package activated', 'success');
                await this._reloadDash(); this._renderDash();
            } catch (e) { hideLoading(); showToast(e.message, 'error'); }
        },
    };

    // ── Admin tab: packages + stores ────────────────────────────────────────
    const StoresAdmin = {
        async render(container) {
            const [ps, ss] = await Promise.all([
                window.db.collection(COLLECTIONS.STORE_PLANS).get(),
                window.db.collection(COLLECTIONS.STORES).limit(200).get(),
            ]);
            const plans = ps.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => ((b.rank || 0) - (a.rank || 0)) || ((b.price || 0) - (a.price || 0)));
            const stores = ss.docs.map(d => ({ id: d.id, ...d.data() })).sort(sortStores);
            container.innerHTML = `
            <h3 class="font-black text-gray-900 mb-1 flex items-center gap-2"><i class="fa-solid fa-star text-amber-500"></i>${isAr() ? 'باقات ظهور المتاجر' : 'Featured-store packages'}</h3>
            <p class="text-xs text-gray-400 mb-4">${isAr() ? 'الترتيب (Rank) الأعلى بيظهر الأول. السعر 0 = باقة مجانية.' : 'Higher rank shows first. Price 0 = free package.'}</p>
                        <div class="grid sm:grid-cols-5 gap-2 mb-4 p-4 bg-gray-50 rounded-2xl">
              <input id="spName" class="form-input sm:col-span-2" placeholder="${isAr() ? 'اسم الباقة (مثال: ذهبية)' : 'Package name'}">
              <input id="spPrice" type="number" min="0" class="form-input" placeholder="${isAr() ? 'السعر ج.م' : 'Price'}">
              <input id="spDays" type="number" min="1" class="form-input" placeholder="${isAr() ? 'المدة بالأيام' : 'Days'}">
              <input id="spRank" type="number" class="form-input" placeholder="${isAr() ? 'الأولوية (رقم أعلى = أولوية أكبر)' : 'Priority (higher = top)'}">
              <input id="spDesc" class="form-input sm:col-span-5" placeholder="${isAr() ? 'وصف قصير (اختياري)' : 'Short description'}">
              <textarea id="spFeatures" rows="3" class="form-input sm:col-span-5" placeholder="${isAr() ? 'مميزات الباقة (كل ميزة في سطر) — مثال: ظهور أعلى في الصفحة الرئيسية' : 'Package features (one per line)'}"></textarea>
              <button data-on-click="StoresAdmin.addPlan()" class="btn-primary py-2 text-sm sm:col-span-5">${isAr() ? 'إضافة باقة' : 'Add package'}</button>
            </div>
            <div class="space-y-2 mb-8">${plans.length ? plans.map(p => `
              <div class="flex items-center gap-3 p-3 bg-white border border-gray-100 rounded-xl">
                <div class="flex-1 min-w-0"><p class="font-bold text-gray-900">${esc(p.nameAr || '')} <span class="text-xs text-gray-400">· rank ${p.rank || 0}</span></p>
                                    <p class="text-xs text-gray-500">${formatCurrency(p.price || 0)} · ${p.days || 0} ${isAr() ? 'يوم' : 'days'} · ${isAr() ? 'أولوية' : 'Priority'}: ${p.rank || 0} ${p.description ? '· ' + esc(p.description) : ''}</p>
                  ${Array.isArray(p.features) && p.features.length ? `<ul class="mt-1 text-[11px] text-gray-600 list-disc ${isAr()?'pr-4':'pl-4'}">${p.features.map(f=>`<li>${esc(f)}</li>`).join('')}</ul>` : ''}</div>
                <label class="text-xs flex items-center gap-1"><input type="checkbox" ${p.enabled !== false ? 'checked' : ''} data-on-change="StoresAdmin.togglePlan('${p.id}',this.checked)"> ${isAr() ? 'مفعّلة' : 'enabled'}</label>
                <button aria-label="حذف" title="حذف" data-on-click="StoresAdmin.delPlan('${p.id}')" class="w-8 h-8 bg-rose-50 text-rose-600 rounded-lg hover:bg-rose-600 hover:text-white"><i class="fa-solid fa-trash-can text-xs"></i></button>
              </div>`).join('') : `<p class="text-sm text-gray-400 text-center py-4">${isAr() ? 'لسه مفيش باقات' : 'No packages yet'}</p>`}</div>
            <h3 class="font-black text-gray-900 mb-3">${isAr() ? `المتاجر (${stores.length})` : `Stores (${stores.length})`}</h3>
            <div class="space-y-2">${stores.map(s => `
              <div class="flex flex-wrap items-center gap-3 p-3 bg-gray-50 rounded-xl">
                <img loading="lazy" decoding="async" src="${esc(s.logo || fallbackLogo(s.name))}" class="w-10 h-10 rounded-xl object-cover" data-on-error="this.src='${fallbackLogo(s.name)}'">
                <div class="flex-1 min-w-0"><p class="font-bold text-gray-900 truncate">${esc(s.name || '—')} ${s.status === 'paused' ? '<span class="text-xs text-gray-400">(موقوف)</span>' : ''}</p>
                  <p class="text-xs ${isFeatured(s) ? 'text-amber-700 font-bold' : 'text-gray-400'}">${isFeatured(s) ? `⭐ ${esc(s.planName || '')} → ${new Date(toMs(s.featuredUntil)).toLocaleDateString(isAr() ? 'ar-EG' : 'en-GB')}` : (isAr() ? 'غير مميز' : 'not featured')} · ${esc(countryName(s.country))}</p></div>
                <select id="sg_${s.id}" class="text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white"><option value="">${isAr() ? 'اختر باقة' : 'Package'}</option>${plans.map(p => `<option value="${p.id}">${esc(p.nameAr || '')} (${p.days}d)</option>`).join('')}</select>
                <button data-on-click="StoresAdmin.grant('${s.id}')" class="text-xs px-3 py-1.5 bg-amber-500 text-white rounded-lg font-bold">${isAr() ? 'منح' : 'Grant'}</button>
                ${isFeatured(s) ? `<button data-on-click="StoresAdmin.stop('${s.id}')" class="text-xs px-3 py-1.5 bg-rose-100 text-rose-700 rounded-lg font-bold">${isAr() ? 'إيقاف التمييز' : 'Stop'}</button>` : ''}
              </div>`).join('') || `<p class="text-sm text-gray-400 text-center py-4">${isAr() ? 'مفيش متاجر' : 'No stores'}</p>`}</div>`;
            this._container = container;
        },
        _reload() { if (this._container) this.render(this._container); },
        async addPlan() {
            const nameAr = (document.getElementById('spName')?.value || '').trim(), days = parseInt(document.getElementById('spDays')?.value, 10);
            const price = Math.max(0, parseFloat(document.getElementById('spPrice')?.value) || 0), rank = parseInt(document.getElementById('spRank')?.value, 10) || 0;
            if (!nameAr || !(days > 0)) { showToast(isAr() ? 'اكتب الاسم والمدة' : 'Name and days required', 'warning'); return; }
            try {
                const features = (document.getElementById('spFeatures')?.value || '').split('\n').map(s=>s.trim()).filter(Boolean).slice(0,12);
                await window.db.collection(COLLECTIONS.STORE_PLANS).add({ nameAr, price, days, rank, description: (document.getElementById('spDesc')?.value || '').trim(), features, enabled: true, createdAt: serverTimestamp() });
                showToast('✅', 'success'); this._reload();
            } catch (e) { showToast(e.message, 'error'); }
        },
        async togglePlan(id, v) { try { await window.db.collection(COLLECTIONS.STORE_PLANS).doc(id).update({ enabled: !!v }); } catch (e) { showToast(e.message, 'error'); } },
        async delPlan(id) { if (!confirm(isAr() ? 'حذف الباقة؟' : 'Delete package?')) return; try { await window.db.collection(COLLECTIONS.STORE_PLANS).doc(id).delete(); this._reload(); } catch (e) { showToast(e.message, 'error'); } },
        async grant(storeId) {
            const planId = document.getElementById('sg_' + storeId)?.value;
            if (!planId) { showToast(isAr() ? 'اختر باقة' : 'Pick a package', 'warning'); return; }
            showLoading(); try { await api({ action: 'adminGrant', storeId, planId }); hideLoading(); showToast('✅', 'success'); this._reload(); } catch (e) { hideLoading(); showToast(e.message, 'error'); }
        },
        async stop(storeId) {
            if (!confirm(isAr() ? 'إيقاف التمييز فورًا؟' : 'Stop featuring now?')) return;
            showLoading(); try { await api({ action: 'adminStop', storeId }); hideLoading(); showToast('✅', 'success'); this._reload(); } catch (e) { hideLoading(); showToast(e.message, 'error'); }
        },
    };

    window.StoresManager = StoresManager;
    window.StoresAdmin = StoresAdmin;
    window.initStoresPage = () => StoresManager.initStoresPage();
    window.initMyStorePage = () => StoresManager.initMyStorePage();
    console.log('✅ Stores loaded');
})();
