/**
 * ============================================================================
 * CONSTANTS.JS — Mall Services Platform
 * Global constants, helpers, and utilities
 * ============================================================================
 */
(function () {
'use strict';
// Guard: prevent double-execution if script is loaded twice
if (window.__CONSTANTS_LOADED__) return;
window.__CONSTANTS_LOADED__ = true;

// ── Firestore Collection Names ────────────────────────────────────────────────
const COLLECTIONS = {
    USERS:         'users',
    SERVICES:      'services',
    ORDERS:        'orders',
    REVIEWS:       'reviews',
    NOTIFICATIONS: 'notifications',
    MESSAGES:      'messages',
    CONVERSATIONS: 'conversations',
    WALLET:        'wallets',
    TRANSACTIONS:  'transactions',
    PAYMENTS:      'payments',
    REPORTS:       'reports',
    SUPPORT_TICKETS: 'support_tickets',
    CATEGORIES:    'categories',
    CATEGORY_REQUESTS: 'category_requests', // ⚠️ ADDED: seller-suggested new categories awaiting admin review
    ESCROW:        'escrow',
    DISPUTES:      'disputes',
    WITHDRAWALS:   'withdrawals',
    COUPONS:       'coupons',
    SUBSCRIPTIONS: 'subscriptions',
    DELIVERIES:    'deliveries',
    RETURNS:       'returns', // ⚠️ ADDED: product-return requests (buyer → seller → admin refund)
    STORES:        'stores',              // one store per seller (doc id = seller uid)
    STORE_PLANS:   'store_plans',         // admin-defined paid packages for top-of-page placement
    STORE_SUBS:    'store_subscriptions', // a seller's purchase of a package (server-written)
    TRUST:         'trust',               // per-user dispute record (server-written, read-only for clients)
};

// ── Platform Config (defaults — overridden by Firestore settings/platform) ────
const PLATFORM = {
    // ── Old escrow system ("حجز الفلوس": merchant registration + online payment held by the platform) ──
    // OFF by default. Admin switches it on in the admin panel → settings/platform.LEGACY_ESCROW_ENABLED
    LEGACY_ESCROW_ENABLED: false,
    escrow_enabled: false,     // THE escrow switch (admin only, default OFF) — LEGACY_ESCROW_ENABLED is kept in sync for older code
    USER_MENU_DASHBOARD: false, // show "لوحة التحكم" in the user menu to normal users (admin switch, default OFF; admins always see it)
    // ── Commission ─────────────────────────────────────────────────────
    FEE_TYPE:         'percent',   // 'percent' | 'fixed' | 'both'
    FEE_PERCENT:      5,           // percentage (used when type=percent or both)
    FEE_FIXED:        0,           // fixed amount in EGP (used when type=fixed or both)
    FEE_MIN:          0,           // minimum commission amount (0 = no minimum)
    FEE_MAX:          0,           // maximum commission amount (0 = no maximum)
    // Who pays the commission — each side switchable from the admin panel, each with an optional own percentage
    // (null = use the main fee settings above). Mirrors getPlatformConfig() in functions/api/payment.js.
    FEE_BUYER_ENABLED:  true,     // fee added on top of the price at checkout
    FEE_SELLER_ENABLED: true,     // commission deducted from the seller's payout
    BUYER_FEE_PERCENT:  null,
    SELLER_FEE_PERCENT: null,
    // ── Commission Tiers (optional) ───────────────────────────────────
    // If enabled, overrides FEE_PERCENT/FEE_FIXED based on order amount
    TIERS_ENABLED:    false,
    TIERS:            [], // [{minAmount:0, maxAmount:500, feePercent:7, feeFixed:0}, ...]
    // ── Withdrawal ────────────────────────────────────────────────────
    MIN_WITHDRAWAL:   100,
    MAX_WITHDRAWAL:   50000,
    WITHDRAWAL_NOTE:  '',
    // Gateway/transfer cost deducted at withdrawal time (e.g. Kashier's payout
    // fee) — separate from the platform commission (already deducted from the
    // wallet balance when the order was completed). Shown to the seller as a
    // net-amount preview before they submit the request. Default 0 until the
    // real payout provider fee is known — update via admin settings.
    WITHDRAWAL_FEE_PERCENT: 0,
    // Payout cadence shown to sellers so they know when to expect money —
    // wording only, does not restrict when a withdrawal request can be made.
    PAYOUT_SCHEDULE_NOTE: 'الأرباح بتتحول كل 15 يوم من تاريخ آخر سحب (ممكن يوم أو يومين فرق حسب المعالجة).',
    // ── Product Returns ─────────────────────────────────────────────────
    RETURNS_ENABLED:     true, // master on/off switch for the whole feature
    RETURN_WINDOW_DAYS:  14,   // days after delivery a buyer may request a return
    // ── «عدم استلام» + strict dispute rules (enforced server-side in functions/api/disputes.js) ──
    NONRECEIPT_ENABLED:    true,
    RETURN_SHIPPING_FEE:   0,   // EGP deducted from the refund when the BUYER is at fault — SET THIS in admin → الإعدادات
    SELLER_RESPONSE_HOURS: 48,  // time the seller has to answer a dispute
    SELLER_MAX_FAULTS:     3,   // disputes ruled against a seller before his listings are paused automatically
    BUYER_MAX_FAULTS:      3,   // at-fault reports before a buyer can no longer open reports
    SHIPPED_LATE_DAYS:     7,   // days after "shipped" before a buyer may report a missing shipment
    STORES_ENABLED:        true,
    // ── Platform Info ─────────────────────────────────────────────────
    CURRENCY:         'ج.م',
    CURRENCY_CODE:    'EGP',
    NAME:             'مول الخدمات',
    NAME_EN:          'Mall Services',
    SUPPORT_EMAIL:    'support@mall-services.com',
    VERSION:          '3.0.0',
    // ── Maintenance ───────────────────────────────────────────────────
    MAINTENANCE:      false,
    MAINTENANCE_MSG:  '',
    // ── Site design (admin → «تصميم الموقع»): 'navy' | 'mint' ──────────
    SITE_DESIGN:      'navy',
    // Home sections the admin switched on/off («تصميم الموقع» ← أقسام الصفحة الرئيسية). Missing key = default.
    HOME_SECTIONS:    {},
};

// ── Load live settings from Firestore and merge into PLATFORM ─────────────────
// Called once at app start (before DOMContentLoaded).
// All existing code uses PLATFORM.FEE_PERCENT etc. and will automatically
// get the live values after this resolves.
// Public homepage data comes from /api/home-feed (see functions/api/home-feed.js). It returns the same data the
// browser could already read from Firestore, minus the multi-MB base64 photos, and — because it is a plain HTTPS
// request — it avoids opening Firestore's long-lived streaming connection on a first visit. Resolves to the parsed
// JSON ({success:true, ...}) or null on ANY failure, so callers always fall back to the old direct-Firestore path.
// stores + services + products are fetched together (ONE Function invocation instead of three; every invocation counts
// against the free daily quota). `platform` stays separate: tiny and needed first. Any problem → the old per-section request.
// GET with ONE careful retry (exponential backoff + random jitter, so many phones do not retry in the same instant):
// only for a network error, 429 or 503 — answers that usually succeed a moment later. A timeout is NOT retried (every caller already
// has a fallback, and waiting twice would only make the visitor wait longer). Never use it for a POST (a retried write could run twice).
async function fetchRetry(url, init, opt) {
    const o = Object.assign({ ms: 8000, retries: 1, base: 350 }, opt || {});
    for (let attempt = 0; ; attempt++) {
        const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), o.ms);
        try {
            const r = await fetch(url, Object.assign({}, init || {}, { signal: ctl.signal }));
            clearTimeout(to);
            if ((r.status !== 429 && r.status !== 503) || attempt >= o.retries) return r;
        } catch (e) {
            clearTimeout(to);
            if (attempt >= o.retries || (e && e.name === 'AbortError')) throw e;
        }
        const wait = o.base * Math.pow(2, attempt);
        await new Promise(function (res) { setTimeout(res, wait / 2 + Math.random() * (wait / 2)); });
    }
}
window.fetchRetry = fetchRetry;
let _bundleP = null;
function _fetchBundle() {
    if (_bundleP) return _bundleP;
    const p = _bundleP = (async () => {
        try {
            const r = await fetchRetry('/api/home-feed?section=bundle');
            const j = await r.json();
            return j && j.success && j.sections ? j.sections : null;
        } catch (e) { return null; }
    })();
    p.then(r => { if (r === null && _bundleP === p) _bundleP = null; });
    setTimeout(() => { if (_bundleP === p) _bundleP = null; }, 60000);   // later navigations ask again
    return p;
}
async function _fetchHomeFeedRaw(section) {
    if (section === 'stores' || section === 'services' || section === 'products') {
        const b = await _fetchBundle();
        // An EMPTY list is never trusted on its own: a cached/failed empty answer used to hide every listing ("لا توجد خدمات").
        // Treat it as "unknown" so the caller asks Firestore directly (the rules allow public reads of active listings).
        if (b && b[section] && !(Array.isArray(b[section].items) && b[section].items.length === 0)) return { success: true, ...b[section] };
    }
    try {
        const r = await fetchRetry('/api/home-feed?section=' + encodeURIComponent(section));
        const j = await r.json();
        if (j && j.success && Array.isArray(j.items) && j.items.length === 0 && section !== 'platform') return null;   // empty ≠ proven empty: ask Firestore directly
        return j && j.success ? j : null;
    } catch (e) { return null; }
}
// ONE request per section is shared by every caller that asks within 4 s (and by concurrent callers while it is in flight).
// `section=platform` used to be requested 3 times on every first visit (index.html boot, the auth-state handler and
// dropship.js), each one a slow Function → Firestore round-trip. A failed request (null) is never remembered.
const _feedMemo = {};
function fetchHomeFeed(section) {
    const m = _feedMemo[section];
    if (m && Date.now() - m.t < 4000) return m.p;
    const entry = _feedMemo[section] = { t: Date.now(), p: _fetchHomeFeedRaw(section) };
    entry.p.then(r => { if (r === null && _feedMemo[section] === entry) delete _feedMemo[section]; });
    return entry.p;
}
window.fetchHomeFeed = fetchHomeFeed;
/** Forget every in-page copy of the home feed (used after a delete so the next read is fresh). */
window.resetHomeFeedCache = function () { for (const k in _feedMemo) delete _feedMemo[k]; _bundleP = null; };
/** Call right after a listing / store was created, edited, paused or deleted: forgets this page's copies AND asks the server to drop
 *  its cached copies (home feed, listing pages, the item's page) so the change shows on the next load, not after 3-4 refreshes.
 *  Best effort: a failure here never breaks the save that already succeeded. */
window.freshenAfterWrite = function (o) {
    try {
        window.resetHomeFeedCache();
        if (window.ServicesManager && typeof window.ServicesManager.invalidate === 'function') window.ServicesManager.invalidate();
        const u = window.auth && window.auth.currentUser;
        if (!u) return;
        const b = o || {};
        u.getIdToken().then(function (t) {
            return fetch('/api/stores', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + t },
                body: JSON.stringify({ action: 'purgeFeed', listingId: b.listingId || '', storeId: b.storeId || '', category: b.category || '' }) });
        }).catch(function () {});
    } catch (_) { /* optional */ }
};

/** Keeps the flag, the legacy key and the html class (which hides client-rendered escrow bits) in sync. */
function applyEscrowState(on) {
    on = on === true;
    PLATFORM.escrow_enabled = on; PLATFORM.LEGACY_ESCROW_ENABLED = on; window.ESCROW_ENABLED = on;
    document.documentElement.classList.toggle('trust-off', !on);
}
window.applyEscrowState = applyEscrowState;

function applyPlatformSettings(data) {
    Object.keys(data).forEach(k => { if (k in PLATFORM) PLATFORM[k] = data[k]; });
    if (data.SITE_DESIGN && window.MallDesign) window.MallDesign.sync(data.SITE_DESIGN);
    if (data.HOME_SECTIONS && window.MallDesign) window.MallDesign.syncSections(data.HOME_SECTIONS);
    // Remember the maintenance flag so the NEXT visit knows, before the settings arrive, whether the loading screen has
    // to stay up until the maintenance gate can be decided (see the auth-state handler in index.html).
    // One escrow switch: escrow_enabled (falls back to the old key only while the new one was never saved)
    applyEscrowState(typeof data.escrow_enabled === 'boolean' ? data.escrow_enabled : data.LEGACY_ESCROW_ENABLED === true);
    try { localStorage.setItem('mall_maint', PLATFORM.MAINTENANCE ? '1' : '0'); } catch (_) {}
    console.log('[Settings] Platform config loaded | type:', PLATFORM.FEE_TYPE, '| %:', PLATFORM.FEE_PERCENT, '| fixed:', PLATFORM.FEE_FIXED);
}

async function loadPlatformSettings() {
    try {
        const feed = await fetchHomeFeed('platform');
        if (feed && feed.item) { applyPlatformSettings(feed.item); return; }
        if (!window.db) return;
        const snap = await window.db.collection('settings').doc('platform').get();
        if (snap.exists) {
            applyPlatformSettings(snap.data());
        } else {
            // First run — write the defaults so the admin panel can display them
            await window.db.collection('settings').doc('platform').set(PLATFORM);
            console.log('[Settings] Default platform config written to Firestore');
        }
    } catch (e) {
        // Non-fatal — fall back to hardcoded defaults
        console.warn('[Settings] Could not load platform config:', e.message);
    }
}
window.loadPlatformSettings = loadPlatformSettings;

// ── Supported Currencies ──────────────────────────────────────────────────────
const CURRENCIES = {
    EGP: { symbol: 'ج.م', name: 'جنيه مصري',        nameEn: 'Egyptian Pound',   rate: 1       },
    USD: { symbol: '$',    name: 'دولار أمريكي',      nameEn: 'US Dollar',         rate: 0.0204  },
    EUR: { symbol: '€',    name: 'يورو',              nameEn: 'Euro',              rate: 0.0188  },
    GBP: { symbol: '£',    name: 'جنيه إسترليني',    nameEn: 'British Pound',     rate: 0.016   },
    SAR: { symbol: 'ر.س', name: 'ريال سعودي',        nameEn: 'Saudi Riyal',       rate: 0.0766  },
    AED: { symbol: 'د.إ', name: 'درهم إماراتي',      nameEn: 'UAE Dirham',        rate: 0.0748  },
};

// ── Order Statuses ────────────────────────────────────────────────────────────
const ORDER_STATUS = {
    PENDING:        'pending',
    ACCEPTED:       'accepted',   // seller approved a custom request — awaiting buyer payment
    PAYMENT_HELD:   'payment_held',
    IN_PROGRESS:    'in_progress',
    DELIVERED:      'delivered',
    REVISION:       'revision',
    COMPLETED:      'completed',
    DISPUTED:       'disputed',
    CANCELLED:      'cancelled',
    REFUNDED:       'refunded',
};

// ── Product Return Requests ────────────────────────────────────────────────────
// ⚠️ ADDED: "returns" feature — buyer requests to return a physical PRODUCT
// order (listingType === 'product'). Kept as its own collection instead of new
// fields on `orders`, because firestore.rules' orders-update rule already
// blocks a buyer/seller from writing to an order while its status stays
// 'delivered' unchanged (see firestore.rules match /orders — the branch that
// requires resource.data.status to be in ['payment_held','in_progress',
// 'revision'] whenever the new status is 'delivered'). A separate collection
// needs no changes to that guard at all. See js/returns.js.
// Its on/off switch and window length live in PLATFORM (RETURNS_ENABLED,
// RETURN_WINDOW_DAYS above), editable from the admin Settings tab — NOT
// hardcoded here, so admins control this without a code change.
const RETURN_STATUS = {
    PENDING:  'pending',   // buyer submitted, awaiting seller's decision
    APPROVED: 'approved',  // seller approved — escalated to the existing admin dispute/refund flow
    REJECTED: 'rejected',  // seller declined the return
};

// ── Payment Methods ───────────────────────────────────────────────────────────
// Fawaterak only — all other gateways (Paymob, Fawry, mobile wallets, Stripe,
// PayPal, bank transfer, in-app wallet payment) were removed on purpose.
const PAYMENT_METHODS = {
    FAWATERAK: 'fawaterak',
};

// ── Escrow auto-dispute window ──────────────────────────────────────────────
// If a buyer never clicks "confirm receipt" after a real DELIVERED order, the
// payment used to be stuck in escrow forever (no seller-side dispute button,
// no timeout). After this many days of silence the server opens a DISPUTE for
// admin review — it does NOT auto-pay the seller, since a delivery (e.g. a
// physical product) can still legitimately be in transit past the deadline.
// See functions/api/payment.js (autoFlagStaleDeliveries) + cron-worker.
// Keep this in sync with AUTO_DISPUTE_DAYS in functions/api/payment.js.
const AUTO_DISPUTE_DAYS = 7;

// Visible build stamp (footer + console) — lets you verify which version is actually live.
window.BUILD_ID = '2026-10-05-v9';

// ── Global AppState ───────────────────────────────────────────────────────────
window.AppState = window.AppState || {
    currentUser:          null,
    currentPage:          'home',
    cart:                 [],
    orders:               [],
    notifications:        [],
    wallet:               { balance: 0, currency: 'EGP' },
    currentService:       null,
    currentPaymentService: null,
    currentOrder:         null,
    language:             localStorage.getItem('ms_lang') || 'ar',
    currency:             localStorage.getItem('ms_currency') || 'EGP',
    theme:                localStorage.getItem('ms_theme') || 'light',
};

// Restore cart from storage
try {
    const saved = localStorage.getItem('ms_cart');
    if (saved) AppState.cart = JSON.parse(saved) || [];
} catch(_) { AppState.cart = []; }

// ── Firebase Helpers ──────────────────────────────────────────────────────────
function serverTimestamp() {
    if (window.firebase?.firestore?.FieldValue) {
        return window.firebase.firestore.FieldValue.serverTimestamp();
    }
    return new Date();
}

function increment(value) {
    if (window.firebase?.firestore?.FieldValue) {
        return window.firebase.firestore.FieldValue.increment(value);
    }
    return value;
}

// ── Storage Helpers ───────────────────────────────────────────────────────────
function saveToStorage() {
    try {
        localStorage.setItem('ms_cart', JSON.stringify(AppState.cart || []));
        localStorage.setItem('ms_lang', AppState.language || 'ar');
        localStorage.setItem('ms_currency', AppState.currency || 'EGP');
    } catch(e) { console.warn('Storage save failed:', e); }
}

async function _uploadFileRaw(file, folder, filename, opts = {}) {
    // ── Non-image files (PDF, ZIP, DOCX, video...) ────────────────────────
    // ⚠️ FIXED: this function used to force EVERY file — images and non-images
    // alike — through `new Image()` to compress it as a JPEG. For any file
    // that isn't a real image, the browser can't decode it as one, so
    // `img.onerror` fired immediately with "Failed to load image" and the
    // upload was rejected outright. That's exactly what broke sending PDFs/
    // ZIPs/docs in chat (and product digital-delivery files, and delivery
    // attachments) — never actually about images specifically.
    // There's no object-storage bucket wired up here (see the note below —
    // files are embedded as base64 straight into Firestore/RTDB on purpose,
    // to avoid Firebase Storage CORS issues), so a real hard cap is needed
    // for non-images since they can't be compressed the way photos are.
    //
    // ⚠️ FIXED (2nd bug): the cap here used to be 8MB, which LOOKS safely
    // under Firebase Realtime Database's documented 10MB max string-value
    // size (https://firebase.google.com/docs/database/usage/limits) — but
    // base64 encoding inflates a file's byte size by ~33% (4 chars for every
    // 3 raw bytes). An 8MB file becomes a ~10.9MB base64 string, which is
    // OVER the 10MB RTDB limit — the client-side check passed, then the
    // actual chats/{orderId}/messages push() to Firebase silently failed
    // with a write error. This is exactly what broke "upload a file in the
    // buyer/seller chat" for anything close to the old limit. 6MB raw file
    // → ~8MB base64 stays safely under the 10MB ceiling with margin to
    // spare for the surrounding JSON (senderId/type/createdAt/etc).
    const isImage = !!(file.type && file.type.startsWith('image/'));
    if (!isImage) {
        const NON_IMAGE_LIMIT = 6 * 1024 * 1024; // 6MB raw → ~8MB base64, safely under Firebase RTDB's 10MB string limit
        if (file.size > NON_IMAGE_LIMIT) {
            throw new Error(AppState.language === 'en'
                ? 'File too large — non-image files are limited to 6MB for now'
                : 'الملف كبير جدًا — الحد الأقصى للملفات غير الصور حاليًا 6 ميجا');
        }
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error(AppState.language === 'en' ? 'Failed to read file' : 'تعذرت قراءة الملف'));
            reader.onload  = (e) => resolve(e.target.result);
            reader.readAsDataURL(file);
        });
    }

    // ── Canvas Compression (images only) — bypasses Firebase Storage CORS
    // entirely. Resizes image to max 900px, converts to JPEG @0.78 quality
    // → base64 data URL, stored directly in Firestore/RTDB. ─────────────
    return new Promise((resolve, reject) => {
        const MAX_PX = opts.maxPx || 900;
        const QUALITY = opts.quality || 0.78;
        // WebP is ~25-35% smaller than JPEG at the same look (smaller Firestore documents, faster lists). Browsers that cannot
        // encode WebP silently return PNG from toDataURL, so we probe once and fall back to JPEG there.
        const FMT = window.__IMG_FMT || (window.__IMG_FMT = (function () {
            try { return document.createElement('canvas').toDataURL('image/webp').indexOf('data:image/webp') === 0 ? 'image/webp' : 'image/jpeg'; }
            catch (_) { return 'image/jpeg'; }
        })());
        const MAX_LEN = opts.maxLen || 0;   // optional hard budget (chars of the data URL) — used when several photos share one Firestore doc
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.onload = (e) => {
            const img = new Image();
            img.onerror = () => reject(new Error('Failed to load image'));
            img.onload = () => {
                // Calculate dimensions
                let { width, height } = img;
                if (width > MAX_PX || height > MAX_PX) {
                    if (width >= height) { height = Math.round(height * MAX_PX / width); width = MAX_PX; }
                    else                 { width  = Math.round(width  * MAX_PX / height); height = MAX_PX; }
                }
                const canvas = document.createElement('canvas');
                canvas.width  = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);
                let dataUrl = canvas.toDataURL(FMT, QUALITY);
                if (MAX_LEN) {
                    // Several photos live inside ONE Firestore document (hard limit 1 MiB), so each one gets a
                    // budget: lower quality first, then shrink the pixels, until it fits.
                    let q = QUALITY, w = width, h = height, guard = 0;
                    while (dataUrl.length > MAX_LEN && guard++ < 14) {
                        if (q > 0.46) q = Math.max(0.4, q - 0.1);
                        else { w = Math.round(w * 0.85); h = Math.round(h * 0.85); }
                        canvas.width = w; canvas.height = h;
                        ctx.drawImage(img, 0, 0, w, h);
                        dataUrl = canvas.toDataURL(FMT, q);
                    }
                    if (dataUrl.length > MAX_LEN) { reject(new Error(AppState.language === 'en' ? 'Image is too detailed to fit — choose a smaller photo' : 'الصورة كبيرة جداً — اختار صورة أصغر')); return; }
                    resolve(dataUrl);
                    return;
                }
                // Guard: Firestore doc limit ~900KB for image field
                if (dataUrl.length > 900_000) {
                    // Re-compress at lower quality
                    resolve(canvas.toDataURL(FMT, 0.5));
                } else {
                    resolve(dataUrl);
                }
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    });
}

// ── Content-policy gate (see /content-policy) ───────────────────────────────────────────────────────
// Every IMAGE goes through /api/moderate-image (a small copy of it) before it is accepted. Nudity / sexual content, sexualised
// minors, gore, hate symbols and illegal goods are refused with a clear message. Fail-open: if the check cannot run (offline,
// provider outage, not logged in) the upload proceeds — honest sellers are never blocked by an outage.
async function _moderateDataUrl(dataUrl, source) {
    try {
        if (!window.auth || !window.auth.currentUser) return;
        const small = await new Promise((resolve) => {
            const img = new Image();
            img.onerror = () => resolve(null);
            img.onload = () => {
                const MAX = 448, k = Math.min(1, MAX / Math.max(img.width, img.height));
                const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
                c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
                resolve(c.toDataURL('image/jpeg', 0.6));
            };
            img.src = dataUrl;
        });
        if (!small) return;
        const token = await window.auth.currentUser.getIdToken();
        const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 14000);
        const resp = await fetch('/api/moderate-image', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token }, body: JSON.stringify({ image: small, source: source || 'upload' }), signal: ctl.signal }).finally(() => clearTimeout(timer));
        const data = await resp.json().catch(() => ({}));
        if (data && data.success && data.allowed === false) {
            throw Object.assign(new Error(data.message || (AppState.language === 'en' ? 'This image violates the content policy' : 'الصورة مخالفة لسياسة المحتوى')), { policyBlock: true });
        }
    } catch (e) { if (e && e.policyBlock) throw e; /* any other failure: fail-open */ }
}

// ── Upload guard: every file that enters the site (chat, delivery, products, ads, proofs) passes here ──────────
// Not an antivirus (that needs a scanning service) but it stops the usual ways of smuggling something nasty in:
// executables / scripts by extension OR by real content, fake extensions (an .exe renamed to .jpg/.pdf), HTML/SVG
// (script carriers), macro-enabled Office files, PDFs that auto-run code, and ZIPs that contain any of those.
const _BAD_EXT = new Set(['exe','msi','bat','cmd','com','scr','pif','cpl','dll','sys','drv','vbs','vbe','js','jse','mjs','wsf','wsh','ps1','psm1','psd1','reg','lnk','hta','jar','jnlp','apk','ipa','app','dmg','pkg','deb','rpm','sh','bash','zsh','command','php','php3','php4','php5','phtml','asp','aspx','jsp','cgi','pl','py','rb','html','htm','xhtml','shtml','svg','svgz','xml','xsl','xslt','swf','docm','xlsm','pptm','dotm','xltm','potm','ppam','xlam','iso','img','vhd','vhdx','appx','msix','gadget','scf','url','inf','chm','application','msc','msp','mst','ws','wsc','crx','xpi']);
function _safeUploadError(msg) { return Object.assign(new Error(msg), { unsafeFile: true }); }
async function _assertSafeUpload(file) {
    if (!file) return;
    const ar = AppState.language !== 'en';
    const bad = () => _safeUploadError(ar ? 'الملف ده مش مسموح بيه لأسباب أمان (ممكن يكون برنامج أو سكريبت أو يحتوي على كود ضار). ارفع صور أو PDF أو ZIP أو مستندات عادية بس.' : 'This file type is not allowed for security reasons.');
    const name = String(file.name || '').toLowerCase();
    const parts = name.split('.').slice(1);                       // every extension segment, so "invoice.exe.pdf" is caught too
    if (parts.some(x => _BAD_EXT.has(x.trim()))) throw bad();
    const mime = String(file.type || '').toLowerCase();
    if (/(html|xml|javascript|ecmascript|x-sh|x-msdownload|x-msdos-program|x-dosexec|x-executable|java-archive|svg)/.test(mime)) throw bad();

    let head;
    try { head = new Uint8Array(await file.slice(0, 4096).arrayBuffer()); } catch (_) { return; }
    const at = (i, str) => { for (let k = 0; k < str.length; k++) if (head[i + k] !== str.charCodeAt(k)) return false; return true; };
    const hex = (...b) => b.every((v, i) => head[i] === v);
    // real executables / scripts, whatever the name says
    if (at(0, 'MZ') || at(0, '\x7fELF') || at(0, '#!') || hex(0xCA, 0xFE, 0xBA, 0xBE) || hex(0xFE, 0xED, 0xFA) || hex(0xCF, 0xFA, 0xED, 0xFE) || at(0, 'MSCF') || at(0, '\xD0\xCF\x11\xE0') && /\.(msi|msp|mst)$/.test(name)) throw bad();
    const txt = new TextDecoder('utf-8', { fatal: false }).decode(head.slice(0, 2048)).toLowerCase();
    if (/<\s*(script|html|iframe|object|embed|svg|\?php|!doctype\s+html)/.test(txt) || /^\s*(@echo off|powershell|<\?xml)/.test(txt)) throw bad();

    const isImg = mime.startsWith('image/') || /\.(jpe?g|png|gif|webp)$/.test(name);
    if (isImg) {   // an "image" must really be one
        const ok = hex(0xFF, 0xD8, 0xFF) || hex(0x89, 0x50, 0x4E, 0x47) || at(0, 'GIF8') || (at(0, 'RIFF') && at(8, 'WEBP'));
        if (!ok) throw bad();
        return;
    }
    if (/\.pdf$/.test(name) || mime === 'application/pdf') {
        if (!at(0, '%PDF')) throw bad();
        try {   // PDFs that run code / launch programs
            const body = new TextDecoder('latin1').decode(new Uint8Array(await file.slice(0, Math.min(file.size, 3 * 1024 * 1024)).arrayBuffer()));
            if (/\/(Launch|JavaScript|JS)\s*[\/(<\[]/.test(body) || /\/OpenAction[^>]{0,200}\/(JavaScript|Launch)/.test(body)) throw bad();
        } catch (e) { if (e && e.unsafeFile) throw e; }
        return;
    }
    if (/\.(zip|docx|xlsx|pptx|odt|ods)$/.test(name) || at(0, 'PK\x03\x04')) {
        // look at the file names stored inside the archive (central directory = at the end of the file)
        try {
            const tailLen = Math.min(file.size, 1024 * 1024);
            const tail = new Uint8Array(await file.slice(file.size - tailLen).arrayBuffer());
            const dec = new TextDecoder('latin1').decode(tail).toLowerCase();
            const entries = dec.match(/[\w@%\-. \/\\()\u0080-\u00ff]{1,200}\.(exe|msi|bat|cmd|com|scr|dll|vbs|vbe|js|jse|ps1|lnk|hta|jar|apk|sh|php|html?|svg|docm|xlsm|pptm|iso|wsf|reg|cpl)\b/g);
            if (entries && entries.length) throw bad();
            if (dec.includes('vbaproject.bin')) throw bad();     // Office macros
        } catch (e) { if (e && e.unsafeFile) throw e; }
    }
}

async function uploadFile(file, folder, filename, opts = {}) {
    await _assertSafeUpload(file);
    const out = await _uploadFileRaw(file, folder, filename, opts);
    const isImage = !!(file && file.type && file.type.startsWith('image/'));
    if (isImage && !opts.skipModeration && typeof out === 'string' && out.startsWith('data:image/')) await _moderateDataUrl(out, folder);
    return out;
}

// ── Formatting Helpers ────────────────────────────────────────────────────────
function generateId(prefix = '') {
    return `${prefix}${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

function formatDateAr(timestamp) {
    if (!timestamp) return '—';
    let date;
    if (timestamp?.toDate) date = timestamp.toDate();
    else if (timestamp?.seconds) date = new Date(timestamp.seconds * 1000);
    else date = new Date(timestamp);
    if (isNaN(date.getTime())) return '—';
    const locale = AppState.language === 'en' ? 'en-US' : 'ar-EG';
    return date.toLocaleDateString(locale, { year:'numeric', month:'long', day:'numeric' });
}

function formatTimeAgo(timestamp) {
    if (!timestamp) return '';
    let date;
    if (timestamp?.toDate) date = timestamp.toDate();
    else if (timestamp?.seconds) date = new Date(timestamp.seconds * 1000);
    else date = new Date(timestamp);
    const diff = Date.now() - date.getTime();
    const min = Math.floor(diff / 60000);
    const hr  = Math.floor(diff / 3600000);
    const day = Math.floor(diff / 86400000);
    const isAr = AppState.language !== 'en';
    if (min < 1)   return isAr ? 'الآن' : 'Just now';
    if (min < 60)  return isAr ? `منذ ${min} دقيقة` : `${min}m ago`;
    if (hr  < 24)  return isAr ? `منذ ${hr} ساعة`   : `${hr}h ago`;
    return isAr ? `منذ ${day} يوم` : `${day}d ago`;
}

// ── Public seller identity = the STORE (name + logo + link), never the account owner's name/photo ─────────────────────────────
// Server payloads already carry storeName/storeLogo. For listings read straight from Firestore (fallback paths) the store document is
// fetched here (stores are public) and the card is filled in AFTER render — the owner's name is never drawn, not even for a moment.
const DEFAULT_STORE_NAMES = ['متجري', 'متجرى', 'متجر', 'متجر جديد', 'my store', 'mystore', 'my shop', 'store', 'new store', 'shop'];
function isDefaultStoreName(n) {
    const v = String(n == null ? '' : n).replace(/[\u064B-\u065F\u0640]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
    return !v || DEFAULT_STORE_NAMES.indexOf(v) >= 0;
}
window.isDefaultStoreName = isDefaultStoreName;
const StoreIdentity = (function () {
    const cache = {};   // storeId -> {name, logo} | null (store missing)
    const idOf = (s) => String((s && (s.storeId || s.sellerId)) || '');
    const httpsLogo = (u) => (typeof u === 'string' && /^https:\/\//i.test(u)) ? u : '';
    async function prime(ids) {
        const need = Array.from(new Set(ids.filter(Boolean))).filter((id) => !(id in cache)).slice(0, 40);
        if (!need.length || !window.db) return;
        await Promise.all(need.map((id) => window.db.collection('stores').doc(id).get().then((d) => {
            cache[id] = d.exists ? { name: String(d.data().name || ''), logo: httpsLogo(d.data().logo) } : null;
        }).catch(() => {})));
    }
    function get(id) { return cache[id] || null; }
    /** name/logo to draw for a listing right now ('' until known — never the owner's name) */
    function nameOf(s) { if (s && s.storeName !== undefined) return s.storeName || ''; const c = get(idOf(s)); return c ? c.name : ''; }
    function logoOf(s) { if (s && s.storeName !== undefined) return httpsLogo(s.storeLogo); const c = get(idOf(s)); return c ? c.logo : ''; }
    let timer = null;
    function hydrate() {
        const els = Array.from(document.querySelectorAll('a[data-store-id]:not([data-sn-done])'));
        if (!els.length) return;
        prime(els.map((e) => e.getAttribute('data-store-id'))).then(() => els.forEach((a) => {
            const c = get(a.getAttribute('data-store-id')); if (!c) return;
            const nm = a.querySelector('[data-store-name]'); if (nm) nm.textContent = c.name;
            const av = a.querySelector('[data-store-avatar]');
            if (av && c.logo) { const im = document.createElement('img'); im.src = c.logo; im.alt = ''; im.className = av.className.replace(/bg-\S+|text-\S+|flex\b|items-center|justify-center/g, ''); im.setAttribute('data-store-avatar', ''); im.loading = 'lazy'; av.replaceWith(im); }
            else if (av && (!av.firstChild || !String(av.firstChild.nodeValue || '').trim())) av.textContent = (c.name.trim().charAt(0) || '•');
            a.setAttribute('data-sn-done', '1');
        }));
    }
    function start() {
        if (!document.body || window.__snObs) return; window.__snObs = true;
        new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(hydrate, 120); }).observe(document.body, { childList: true, subtree: true });
        hydrate();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
    return { prime, get, nameOf, logoOf, idOf, hydrate };
})();
window.StoreIdentity = StoreIdentity;
/** Store badge: real link to the store page + store logo (or the store's first letter) + store name. */
function storeBadgeHtml(s, size) {
    const id = StoreIdentity.idOf(s), name = StoreIdentity.nameOf(s), logo = StoreIdentity.logoOf(s);
    const sz = size === 'lg' ? 'w-12 h-12 rounded-xl text-lg' : 'w-7 h-7 rounded-full text-xs';
    const letter = (name || '').trim().charAt(0);
    const av = logo ? `<img data-store-avatar src="${escapeHtml(logo)}" alt="" loading="lazy" class="${sz} object-cover flex-shrink-0">`
        : `<span data-store-avatar class="${sz} bg-navy-600 text-white flex items-center justify-center font-black flex-shrink-0">${escapeHtml(letter)}</span>`;
    const href = id ? '/s/' + encodeURIComponent(id) : '#';
    return `<a href="${href}" data-store-id="${escapeHtml(id)}" ${name ? 'data-sn-done="1"' : ''} data-on-click="event.stopPropagation()" title="${(window.AppState && AppState.language === 'en') ? 'Visit store' : 'زيارة المتجر'}" class="flex items-center gap-2 min-w-0 ${size === 'lg' ? 'gap-3' : ''}">${av}<span data-store-name class="${size === 'lg' ? 'font-black text-gray-900' : 'text-xs text-gray-600 font-semibold truncate'}">${escapeHtml(name)}</span></a>`;
}
window.storeBadgeHtml = storeBadgeHtml;
function storeNameForOrder(s) { return StoreIdentity.nameOf(s); }
window.storeNameForOrder = storeNameForOrder;

// Price shown on cards/pages: the real price when there is one, otherwise an honest "ask for the price" (never "0 ج.م").
function priceText(s) {
    return Number(s && s.price) > 0 ? formatCurrency(s.price) : ((window.AppState && AppState.language === 'en') ? 'Ask for price' : 'اسأل عن السعر');
}
function priceAttr(s) { return Number(s && s.price) > 0 ? ' data-price-egp="' + Number(s.price) + '"' : ''; }
window.priceText = priceText; window.priceAttr = priceAttr;

function formatCurrency(amount, currencyCode) {
    const code = currencyCode || AppState.currency || 'EGP';
    const cur  = CURRENCIES[code] || CURRENCIES.EGP;
    const val  = (parseFloat(amount) || 0) * cur.rate;
    // ⚠️ FIXED (found in audit): 'ar-EG' renders Eastern Arabic-Indic digits
    // (٠١٢٣...), which visually scramble/reverse when mixed with RTL text,
    // dashes, and a currency symbol right next to them (classic bidi
    // rendering bug — this is what produced "٥٣٠,.." in a screenshot
    // instead of a readable "1,050.00"). The '-u-nu-latn' extension keeps
    // Arabic month/plural formatting rules but forces plain 0-9 digits,
    // which is how Egyptian apps normally show money anyway.
    const locale = AppState.language === 'en' ? 'en-US' : 'ar-EG-u-nu-latn';
    try {
        return new Intl.NumberFormat(locale, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        }).format(val) + ' ' + cur.symbol;
    } catch(_) {
        return val.toFixed(2) + ' ' + cur.symbol;
    }
}

function convertCurrency(amountEGP) {
    const code = AppState.currency || 'EGP';
    const cur  = CURRENCIES[code] || CURRENCIES.EGP;
    return parseFloat(amountEGP) * cur.rate;
}

// ── UI Helpers ────────────────────────────────────────────────────────────────
function updateCartCount() {
    const count = (AppState.cart || []).length;
    document.querySelectorAll('[data-cart-count]').forEach(el => {
        el.textContent = count;
        el.classList.toggle('hidden', count === 0);
    });
}

function getStatusText(status) {
    const isAr = AppState.language !== 'en';
    const map = {
        pending:        isAr ? 'في الانتظار'    : 'Pending',
        accepted:       isAr ? 'بانتظار الدفع'  : 'Awaiting Payment',
        payment_held:   window.ESCROW_ENABLED === true ? (isAr ? 'الدفع محجوز' : 'Payment Held') : (isAr ? 'قيد المتابعة' : 'In progress'),
        in_progress:    isAr ? 'جاري التنفيذ'   : 'In Progress',
        delivered:      isAr ? 'تم التسليم'     : 'Delivered',
        revision:       isAr ? 'طلب مراجعة'     : 'Revision',
        completed:      isAr ? 'مكتمل'          : 'Completed',
        disputed:       isAr ? 'نزاع'           : 'Disputed',
        cancelled:      isAr ? 'ملغي'           : 'Cancelled',
        refunded:       isAr ? 'مسترد'          : 'Refunded',
    };
    return map[status] || status || '—';
}

function getStatusClass(status) {
    const map = {
        pending:        'status-pending',
        accepted:       'status-pending',
        payment_held:   'status-pending',
        in_progress:    'status-in-progress',
        delivered:      'status-delivered',
        revision:       'status-review',
        completed:      'status-completed',
        disputed:       'status-cancelled',
        cancelled:      'status-cancelled',
        refunded:       'status-review',
    };
    return map[status] || 'status-pending';
}

// ── Modal Helpers ─────────────────────────────────────────────────────────────
function openModal(id) {
    const m = document.getElementById(id);
    if (m) {
        m.classList.add('active');
        document.body.style.overflow = 'hidden';
    }
}

function closeModal(id) {
    const m = document.getElementById(id);
    if (m) {
        m.classList.remove('active');
        document.body.style.overflow = '';
    }
}

// ── Toast Notifications ───────────────────────────────────────────────────────
function showToast(message, type = 'info', duration = 4000) {
    const existing = document.getElementById('globalToast');
    if (existing) existing.remove();

    const icons = { success: 'fa-circle-check', error: 'fa-circle-xmark', warning: 'fa-triangle-exclamation', info: 'fa-circle-info' };
    const toast = document.createElement('div');
    toast.id = 'globalToast';
    toast.className = `toast ${type} show`;
    toast.innerHTML = `<i class="fa-solid ${icons[type] || icons.info}"></i><span>${escapeHtml(message)}</span>`;
    document.body.appendChild(toast);

    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 400);
    }, duration);
}

// ── Loading Overlay ───────────────────────────────────────────────────────────
function showLoading(msg = AppState.language === 'en' ? 'Loading...' : 'جاري التحميل...') {
    // safety net: a forgotten hideLoading() (an awaited call that never settles) must never freeze the page
    clearTimeout(window.__loaderTimer);
    window.__loaderTimer = setTimeout(() => { try { hideLoading(); } catch (_) {} }, 25000);
    let loader = document.getElementById('globalLoader');
    if (!loader) {
        loader = document.createElement('div');
        loader.id = 'globalLoader';
        loader.className = 'fixed inset-0 bg-black/50 z-[100000] flex items-center justify-center';
        loader.innerHTML = `
            <div class="bg-white rounded-3xl p-8 flex flex-col items-center gap-4 shadow-2xl">
                <div class="w-14 h-14 rounded-full border-4 border-navy-200 border-t-navy-600 animate-spin"></div>
                <p id="loaderMsg" class="text-gray-700 font-semibold text-lg">${escapeHtml(msg)}</p>
            </div>`;
        document.body.appendChild(loader);
    } else {
        const p = loader.querySelector('#loaderMsg');
        if (p) p.textContent = msg;
        loader.classList.remove('hidden');
    }
}

function hideLoading() {
    clearTimeout(window.__loaderTimer);
    const loader = document.getElementById('globalLoader');
    if (loader) loader.classList.add('hidden');
}

// ── Secure API Helper ─────────────────────────────────────────────────────────
async function secureApiCall(endpoint, action, data = {}) {
    const user = window.auth?.currentUser;
    if (!user) throw new Error(AppState.language === 'en' ? 'Please login first' : 'يرجى تسجيل الدخول أولاً');
    const idToken = await user.getIdToken();
    // a stalled connection used to leave the screen waiting forever (the user had to refresh) — give up after 25s
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 25000) : null;
    let resp;
    try {
        resp = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${idToken}` },
            body: JSON.stringify({ action, ...data }),
            signal: ctl ? ctl.signal : undefined,
        });
    } catch (e) {
        if (e && e.name === 'AbortError') throw new Error(AppState.language === 'en' ? 'The connection is slow — please try again' : 'الاتصال بطيء — حاول تاني');
        throw e;
    } finally { if (timer) clearTimeout(timer); }
    if (resp.status === 401) throw new Error('Session expired');
    if (resp.status === 429) throw new Error('Rate limit exceeded');
    if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || `Server error: ${resp.status}`);
    }
    return resp.json();
}

// ── Input Sanitizer ───────────────────────────────────────────────────────────
function sanitizeInput(value, maxLength = 1000) {
    if (typeof value !== 'string') return value;
    return value
        .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
        .replace(/<[^>]*>/g, '')
        .trim()
        .slice(0, maxLength);
}

// ── HTML Escape (use this around ANY user-supplied text before putting it
//    inside innerHTML — service titles/descriptions, review text, reviewer /
//    buyer / seller names, dispute reasons, etc. Prevents stored XSS.) ────────
// ── Service/product image priority ───────────────────────────────────────
// 1) the seller's own cover image  2) the first gallery image the seller
// uploaded  3) '' (callers then fall back to the default placeholder image).
// ── URL safety (stored-XSS guard) ────────────────────────────────────────────
// Image/file URLs come from other users (listing images, chat attachments, dispute/return photos).
// They are interpolated into src="..."/href="..." inside innerHTML templates, so a value like
//   x" onerror="fetch(...)   or   javascript:...   would execute in the VIEWER's browser (incl. admin).
// safeUrl() returns the URL ONLY when it has a safe shape (https URL, relative path, blob:, or a base64 image
// data URL) and contains no quote/space/angle-bracket/backslash; otherwise ''. Always wrap user URLs with it.
function safeUrl(u) {
    const s = String(u == null ? '' : u).trim();
    if (!s || s.length > 2000000) return '';
    if (/^https:\/\/[^\s"'<>\\]+$/i.test(s)) return s;
    if (/^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s)) return s;
    if (/^blob:https?:\/\/[^\s"'<>\\]+$/i.test(s)) return s;
    if (/^\/(?!\/)[^\s"'<>\\]*$/.test(s)) return s;
    return '';
}
window.safeUrl = safeUrl;

// This app stores uploaded files as base64 data URLs (see uploadFile): PDFs, ZIPs, DOCX, media... are legitimate `data:` links.
// safeFileUrl() accepts those ONLY for a whitelist of passive mime types (never text/html, svg, xml, javascript) and
// otherwise falls back to safeUrl(). Use it for download links; keep safeUrl() for <img src>.
const _FILE_MIME_OK = /^(?:image\/(?:jpeg|png|webp|gif)|application\/(?:pdf|zip|x-zip-compressed|octet-stream|msword|json|x-rar-compressed|vnd\.rar|x-7z-compressed|vnd\.[A-Za-z0-9.+-]+)|text\/(?:plain|csv)|audio\/[A-Za-z0-9.+-]+|video\/[A-Za-z0-9.+-]+)$/i;
function safeFileUrl(u) {
    const s = String(u == null ? '' : u).trim();
    if (!s || s.length > 14000000) return '';
    const m = /^data:([A-Za-z0-9.+\/-]{1,100});base64,[A-Za-z0-9+\/=]+$/.exec(s);
    if (m) return _FILE_MIME_OK.test(m[1]) ? s : '';
    return safeUrl(s);
}
window.safeFileUrl = safeFileUrl;

// encodeURIComponent() leaves  ' ( ) ! * ~  untouched, which is enough to break out of a JS string inside an
// inline handler such as onerror="this.src='...${name}...'" (e.g. a store named  '-alert(1)-' ). encName() encodes them too.
// Public display name for anything other people can read (reviews…). Never exposes an e-mail address: a missing name falls
// back to a neutral label, and an e-mail used as a name is masked (ab***).
window.publicPersonName = function (n, fallback) {
    n = String(n == null ? '' : n).trim();
    if (!n) return fallback || 'مشتري';
    if (n.indexOf('@') !== -1) { const local = n.split('@')[0]; return (local.slice(0, 2) || 'م') + '***'; }
    return n.slice(0, 60);
};
window.encName = function (v) {
    return encodeURIComponent(String(v == null ? '' : v)).replace(/['()!*~]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
};
// Ids that are placed inside inline handlers (onclick="...('${id}')") must be plain tokens.
window.safeId = function (v) { return String(v == null ? '' : v).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 128); };

function getServiceImage(s) {
    if (!s) return '';
    if (s.image) return safeUrl(s.image);
    if (Array.isArray(s.images) && s.images.length && s.images[0]) return safeUrl(s.images[0]);
    return '';
}
window.getServiceImage = getServiceImage;

function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// ── Off-platform contact/payment leak scanner ─────────────────────────────────
// ⚠️ ADDED: this used to live ONLY inside the order chat (order-workspace.js),
// which meant a seller/buyer could still dodge escrow entirely by putting a
// phone number, WhatsApp/Telegram handle, or "pay me directly" text right
// inside a service LISTING (title/description/order rules/delivery notes) or
// inside a REQUEST brief — none of which ever passed through the chat filter.
// Shared here so every free-text field the seller or buyer publishes/sends
// (listing fields, custom-service requests, product order notes, chat) runs
// through the exact same rule set instead of three different copies drifting
// out of sync. Client-side heuristic only — a deterrent + admin signal, not a
// hard security boundary.
const CONTACT_LEAK_PATTERNS = [
    { re: /(\+?\d[\s.-]?){9,}/g,                              kind: 'phone' },
    { re: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,   kind: 'email' },
    { re: /(واتساب|whatsapp|واتس\s*اب|تيليجرام|telegram|انستقرام|instagram|سناب\s*شات|snapchat|تيك\s*توك|tiktok)/gi, kind: 'external_contact' },
    { re: /(انستاباي|instapay|فودافون\s*كاش|vodafone\s*cash|تحويل\s*بنكي|رقم\s*المحفظة|برا\s*المنصة|خارج\s*المنصة|بره\s*الموقع|من\s*غير\s*الموقع|كاش\s*مباشر|ادفعلي\s*كاش)/gi, kind: 'external_payment' },
];
function scanForContactLeak(text) {
    if (!text) return null;
    for (const p of CONTACT_LEAK_PATTERNS) {
        p.re.lastIndex = 0;
        if (p.re.test(text)) return p.kind;
    }
    return null;
}
// Scans several fields of a single record (e.g. a listing about to be
// published, or a request about to be submitted) in one go. Returns the kind
// of the FIRST leak found, or null if all fields are clean.
function scanFieldsForContactLeak(fields) {
    for (const text of fields) {
        const kind = scanForContactLeak(text);
        if (kind) return kind;
    }
    return null;
}
async function flagSuspiciousContent(context, text, kind) {
    try {
        await window.db.collection('fraud_flags').add({
            ...context,
            kind,
            textSample: String(text || '').slice(0, 200),
            createdAt: serverTimestamp(),
        });
    } catch (_) { /* non-critical, never block the UI on this */ }
}
function contactLeakWarning(isAr) {
    return isAr
        ? '🚫 مينفعش تحط رقم تليفون أو إيميل أو تتفقوا على تواصل/دفع برا المنصة — ده بيلغي ضمان الاسترجاع بتاعك ومنعنا نشره'
        : "🚫 Phone numbers, emails, or arranging off-platform contact/payment aren't allowed — this voids your protection and we can't publish it";
}

// ── Content policy: prohibited text (see /content-policy) ───────────────────────────────────────────
// Same idea as the contact-leak scan: a client-side first line of defence on listings / store profiles / requests.
// Sexual or nudity wording, illegal drugs and weapons for sale, and hate speech are refused before publishing.
// (Arabic words are matched only when NOT glued to other Arabic letters, so ordinary words that merely contain them pass.)
const _AR_B = '(?<![\\u0600-\\u06FF])', _AR_E = '(?![\\u0600-\\u06FF])';
const PROHIBITED_TEXT_PATTERNS = [
    { re: new RegExp(_AR_B + '(سكس|اباحي|اباحيه|إباحي|إباحية|اباحية|دعارة|دعاره|عاهرة|عاهره|شرموطة|شرموطه|نيك|عاري|عارية|عاريه|عراة|افلام\\s*جنس\\w*|صور\\s*عارية|مقاطع\\s*جنس\\w*)' + _AR_E, 'i'), kind: 'sexual' },
    { re: /\b(porn\w*|xxx|nude|nudes|naked|erotic|hentai|sex\s*(video|chat|cam|tape)s?|escort\s*service)\b/i, kind: 'sexual' },
    { re: new RegExp(_AR_B + '(حشيش|هيروين|كوكايين|ترامادول|استروكس|بانجو|مخدرات\\s*للبيع|بيع\\s*مخدرات)' + _AR_E, 'i'), kind: 'drugs' },
    { re: /\b(cocaine|heroin|marijuana\s*for\s*sale|buy\s*weed)\b/i, kind: 'drugs' },
    { re: new RegExp(_AR_B + '(بندقية|بندقيه|رشاش|مسدس\\s*خرطوش|سلاح\\s*ناري|بيع\\s*اسلحة|بيع\\s*أسلحة)' + _AR_E, 'i'), kind: 'weapons' },
    { re: new RegExp(_AR_B + '(الموت\\s*ل\\w+|اقتل\\w*\\s+ال\\w+)' + _AR_E, 'i'), kind: 'hate' },
];
function scanForProhibitedText(text) {
    if (!text) return null;
    const t = String(text);
    for (const p of PROHIBITED_TEXT_PATTERNS) if (p.re.test(t)) return p.kind;
    return null;
}
function scanFieldsForProhibited(fields) {
    for (const text of fields) { const kind = scanForProhibitedText(text); if (kind) return kind; }
    return null;
}
function prohibitedTextWarning(isAr) {
    return isAr
        ? '🚫 المحتوى ده مخالف لسياسة المحتوى والآداب العامة (عري / محتوى جنسي / مخدرات / أسلحة / كراهية). عدّل النص وجرّب تاني. التفاصيل في صفحة «سياسة المحتوى».'
        : '🚫 This text violates the content policy (nudity / sexual content / drugs / weapons / hate). Please edit it and try again.';
}

// ── Image Preview ─────────────────────────────────────────────────────────────
function previewImage(input, previewId = 'serviceImagePreview') {
    const file = input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
        const preview = document.getElementById(previewId);
        if (preview) {
            preview.src = e.target.result;
            preview.classList.remove('hidden');
            preview.classList.add('show');
        }
        const zone = document.getElementById('uploadZoneText');
        if (zone) zone.classList.add('hidden');
    };
    reader.readAsDataURL(file);
}

// ── Cart Operations ───────────────────────────────────────────────────────────
function addToCart(service) {
    if (!service) return;
    const existing = (AppState.cart || []).find(i => i.id === service.id);
    if (existing) {   // already there → one more piece (the cart page lets the buyer pick any quantity)
        existing.quantity = Math.min(CART_MAX_QTY, (Number(existing.quantity) || 1) + 1);
        saveToStorage(); updateCartCount();
        if (typeof renderCart === 'function') renderCart();
        showToast(AppState.language === 'en' ? 'Quantity increased in your cart' : 'زوّدنا الكمية في السلة', 'success');
        return;
    }
    AppState.cart = AppState.cart || [];
    AppState.cart.push({ ...service, quantity: 1, addedAt: new Date().toISOString() });
    saveToStorage();
    updateCartCount();
    showToast(AppState.language === 'en' ? 'Added to cart!' : 'تمت الإضافة للسلة!', 'success');
}

const CART_MAX_QTY = 20;   // the server caps every line again (1..99, and the listing's stock)
function setCartQty(serviceId, qty) {
    const it = (AppState.cart || []).find(i => String(i.id) === String(serviceId));
    if (!it) return;
    it.quantity = Math.max(1, Math.min(CART_MAX_QTY, Math.floor(Number(qty)) || 1));
    saveToStorage(); updateCartCount();
    if (typeof renderCart === 'function') renderCart();
}
function changeCartQty(serviceId, delta) {
    const it = (AppState.cart || []).find(i => String(i.id) === String(serviceId));
    if (it) setCartQty(serviceId, (Number(it.quantity) || 1) + Number(delta || 0));
}

function removeFromCart(serviceId) {
    AppState.cart = (AppState.cart || []).filter(i => i.id !== serviceId);
    saveToStorage();
    updateCartCount();
    if (typeof renderCart === 'function') renderCart();
    showToast(AppState.language === 'en' ? 'Removed from cart' : 'تم الحذف من السلة', 'info');
}

function clearCart() {
    AppState.cart = [];
    saveToStorage();
    updateCartCount();
}

// ── Calculate platform fee ───────────────────────────────────────────────────
// Same rules as calcFee()/sideFee() in functions/api/payment.js (the server is what actually charges):
// tiers → type (fixed / percent / both) → FEE_MIN → FEE_MAX, per side, side can be off or have its own %.
function _baseFee(amount) {
    if (PLATFORM.TIERS_ENABLED && PLATFORM.TIERS && PLATFORM.TIERS.length) {
        const tier = PLATFORM.TIERS.find(t => amount >= (t.minAmount||0) && amount <= (t.maxAmount != null && t.maxAmount !== 0 ? t.maxAmount : Infinity));
        if (tier) {
            const pct   = Number(((tier.feePercent||0) * amount / 100).toFixed(2));
            const fixed = Number((tier.feeFixed||0).toFixed(2));
            return Number((pct + fixed).toFixed(2));
        }
    }
    const type = PLATFORM.FEE_TYPE || 'percent';
    let fee;
    if (type === 'fixed')        fee = Number(PLATFORM.FEE_FIXED || 0);
    else if (type === 'percent') fee = (PLATFORM.FEE_PERCENT || 0) * amount / 100;
    else                         fee = (PLATFORM.FEE_PERCENT || 0) * amount / 100 + Number(PLATFORM.FEE_FIXED || 0);
    if (PLATFORM.FEE_MIN) fee = Math.max(fee, PLATFORM.FEE_MIN);
    if (PLATFORM.FEE_MAX && PLATFORM.FEE_MAX > 0) fee = Math.min(fee, PLATFORM.FEE_MAX);
    return Number(fee.toFixed(2));
}
function _sideFee(amount, side) {
    const on  = side === 'buyer' ? PLATFORM.FEE_BUYER_ENABLED : PLATFORM.FEE_SELLER_ENABLED;
    if (on === false) return 0;
    const raw = side === 'buyer' ? PLATFORM.BUYER_FEE_PERCENT : PLATFORM.SELLER_FEE_PERCENT;
    if (raw !== null && raw !== undefined && raw !== '' && Number.isFinite(Number(raw)) && Number(raw) >= 0) return Number((Number(raw) * amount / 100).toFixed(2));
    return _baseFee(amount);
}
function calcBuyerFee(amount)  { return _sideFee(amount, 'buyer'); }    // added on top of the price at checkout
function calcSellerFee(amount) { return _sideFee(amount, 'seller'); }   // deducted from the seller's payout
function calcPlatformFee(amount) { return calcBuyerFee(amount); }       // kept for existing callers: the checkout fee

function getCartTotals() {
    const cart = AppState.cart || [];
    const subtotal = cart.reduce((s, i) => s + (parseFloat(i.price) || 0) * Math.max(1, Number(i.quantity) || 1), 0);
    const fees     = calcPlatformFee(subtotal);
    const total    = Number((subtotal + fees).toFixed(2));
    return { subtotal, fees, total, count: cart.length };
}

// ── Navigation ────────────────────────────────────────────────────────────────
function navigateTo(page, data = null) {
    // The old control panel belongs to the escrow system: when it is switched off, only admins and people who still
    // have an open escrow order get in; everybody else lands on their store's control panel.
    if (page === 'dashboard' && PLATFORM.LEGACY_ESCROW_ENABLED !== true && AppState.currentUser
        && AppState.currentUser.role !== 'admin' && !AppState.legacyAccess) {
        page = 'my-store';
    }
    // The wallet belongs to the escrow system: hidden with it. Admins, and people who still have an open escrow order, keep access.
    if (page === 'wallet' && PLATFORM.escrow_enabled !== true && AppState.currentUser
        && AppState.currentUser.role !== 'admin' && !AppState.legacyAccess) {
        page = 'home';
    }
    AppState.currentPage = page;
    if (data) AppState.pageData = data;

    document.documentElement.classList.remove('deep-link');
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    const target = document.getElementById(`page-${page}`);
    if (target) {
        target.classList.add('active');
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    // Update nav highlights
    document.querySelectorAll('[data-nav]').forEach(el => {
        el.classList.toggle('active', el.dataset.nav === page);
    });
    document.querySelectorAll('[data-mobile-nav]').forEach(el => {
        el.classList.toggle('text-secondary', el.dataset.mobileNav === page);
        el.classList.toggle('text-textsecondary', el.dataset.mobileNav !== page);
    });

    // Page-specific init
    const pageKey = page.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    const fnName  = `init${pageKey.charAt(0).toUpperCase()}${pageKey.slice(1)}Page`;
    if (typeof window[fnName] === 'function') {
        window[fnName]();
    }

    if (page === 'admin' && window.__legacySwitchRender) window.__legacySwitchRender();
    history.pushState({ page }, '', `#${page}`);
}


// ── Fee label for display ─────────────────────────────────────────────────────
window._feeLabel = function() {
    if (PLATFORM.FEE_BUYER_ENABLED === false) return formatCurrency(0);
    const own = PLATFORM.BUYER_FEE_PERCENT;
    if (own !== null && own !== undefined && own !== '' && Number.isFinite(Number(own))) return Number(own) + '%';
    const type = PLATFORM.FEE_TYPE || 'percent';
    if (type === 'fixed')   return formatCurrency(PLATFORM.FEE_FIXED || 0);
    if (type === 'percent') return (PLATFORM.FEE_PERCENT || 0) + '%';
    return (PLATFORM.FEE_PERCENT || 0) + '% + ' + formatCurrency(PLATFORM.FEE_FIXED || 0);
};
// ── Expose to Global Scope ───────────────────────────────────────────────────
Object.assign(window, {
    COLLECTIONS, PLATFORM, CURRENCIES, ORDER_STATUS, PAYMENT_METHODS, AUTO_DISPUTE_DAYS,
    RETURN_STATUS,
    serverTimestamp, increment, saveToStorage, uploadFile,
    generateId, formatDateAr, formatTimeAgo, formatCurrency, convertCurrency,
    updateCartCount, getStatusText, getStatusClass,
    openModal, closeModal, showToast, showLoading, hideLoading,
    secureApiCall, sanitizeInput, escapeHtml, previewImage,
    scanForContactLeak, scanFieldsForContactLeak, flagSuspiciousContent, contactLeakWarning,
    scanForProhibitedText, scanFieldsForProhibited, prohibitedTextWarning,
    calcPlatformFee, calcBuyerFee, calcSellerFee, addToCart, removeFromCart, clearCart, getCartTotals,
    setCartQty, changeCartQty, CART_MAX_QTY,   // store cart quantities (constants.js is one big IIFE: only what is listed here is reachable from data-on-click / other files)
    navigateTo,
});

// "لوحة التحكم" in the user menu → the control panel of the store that is currently open (my-store)
window.openControlPanel = function () {
    if (!AppState.currentUser) { navigateTo('login'); return; }
    navigateTo('my-store');
};

// Who may still see the old escrow dashboard while the system is OFF: admins, and users with an escrow order still open.
(function legacyAccessWatcher() {
    var done = false, tries = 0;
    function apply() {
        // Hidden for everybody (admin included) unless the admin switched it on, or the user still has an open escrow order.
        var ok = PLATFORM.LEGACY_ESCROW_ENABLED === true || !!AppState.legacyAccess;
        var b = document.getElementById('legacyDashBtn'); if (b) b.classList.toggle('hidden', !ok);
        // User-menu entries: "لوحة التحكم" follows its own admin switch; "المحفظة" follows the escrow switch. Admins always see both.
        var isAdmin = !!(AppState.currentUser && AppState.currentUser.role === 'admin');
        var d = document.getElementById('menuDashBtn'); if (d) d.classList.toggle('hidden', !(isAdmin || PLATFORM.USER_MENU_DASHBOARD === true));
        var w = document.getElementById('menuWalletBtn'); if (w) w.classList.toggle('hidden', !(isAdmin || ok));
        renderSwitch();
    }
    function renderSwitch() {
        var on = PLATFORM.LEGACY_ESCROW_ENABLED === true;
        var s = document.getElementById('legacySwitchState'); if (s) s.textContent = on ? 'ظاهرة للمستخدمين' : 'مخفية';
        var t = document.getElementById('legacySwitchBtn'); if (t) t.textContent = on ? 'إخفاء لوحة البيع الحر' : 'إظهار لوحة البيع الحر';
    }
    // Admin on/off switch (lives in the "الإدارة" page, so hiding the menu item never locks the admin out).
    window.LegacyPanelSwitch = {
        toggle: async function () {
            var u = AppState.currentUser;
            if (!u || u.role !== 'admin' || !window.db) return;
            var next = PLATFORM.LEGACY_ESCROW_ENABLED !== true;
            var t = document.getElementById('legacySwitchBtn'); if (t) t.disabled = true;
            try {
                await window.db.collection('settings').doc('platform').set({ escrow_enabled: next, LEGACY_ESCROW_ENABLED: next }, { merge: true });
                applyEscrowState(next);
                apply();
                showToast(next ? 'تم إظهار لوحة البيع الحر' : 'تم إخفاء لوحة البيع الحر', 'success');
            } catch (e) { showToast('تعذّر الحفظ، حاول تاني', 'error'); }
            if (t) t.disabled = false;
        }
    };
    window.__legacySwitchRender = renderSwitch;
    async function check() {
        var u = AppState.currentUser; if (!u || !window.db || done) return;
        done = true;
        try {
            var open = function (o) { return o && o.escrowHeld === true && o.escrowReleased !== true && ['completed', 'refunded', 'cancelled', 'rejected'].indexOf(o.status) < 0; };
            var qs = await Promise.all([
                window.db.collection('orders').where('buyerId', '==', u.uid).limit(60).get(),
                window.db.collection('orders').where('sellerId', '==', u.uid).limit(60).get(),
            ]);
            AppState.legacyAccess = qs.some(function (q) { return q.docs.some(function (d) { return open(d.data()); }); });
        } catch (e) { AppState.legacyAccess = false; }
        apply();
    }
    var t = setInterval(function () { tries++; if (tries > 120) clearInterval(t); apply(); if (AppState.currentUser) { check(); } }, 1500);
})();

console.log('✅ Constants v3.0 loaded');
})();


// ── Realtime-DB writes must never hold a screen hostage ───────────────────────
// `await rtdb.ref(..).push(..)` only resolves after the SERVER acknowledges; on a weak connection that can take
// very long (the page looks frozen behind the loader). The data is already visible locally and is delivered
// when the connection allows, so after 4s we let the awaiting code continue.
(function patchRtdbPush() {
    var tries = 0;
    (function wait() {
        try {
            if (!window.rtdb || typeof window.rtdb.ref !== 'function') { if (++tries < 40) setTimeout(wait, 500); return; }
            var proto = Object.getPrototypeOf(window.rtdb.ref('__probe__'));
            if (!proto || proto.__fastPush || typeof proto.push !== 'function') return;
            var orig = proto.push;
            proto.push = function () {
                var r = orig.apply(this, arguments);
                if (r && typeof r.then === 'function') {
                    var t0 = r.then.bind(r);
                    r.then = function (ok, fail) {
                        return new Promise(function (res, rej) {
                            var done = false, to = setTimeout(function () { if (!done) { done = true; res(ok ? ok(undefined) : undefined); } }, 4000);
                            t0(function (v) { if (!done) { done = true; clearTimeout(to); res(ok ? ok(v) : v); } }, function (e) { if (!done) { done = true; clearTimeout(to); fail ? res(fail(e)) : rej(e); } });
                        });
                    };
                }
                return r;
            };
            proto.__fastPush = true;
        } catch (e) { /* optional optimisation */ }
    })();
})();
