/* ============================================================================
 * js/analytics-track.js — platform visit counter (replaces Google Analytics)
 * ----------------------------------------------------------------------------
 * Sends to /api/analytics at most: one "visit" per browser session, one "store" per merchant per session, and the
 * account link (the same call with the login token) once the person is signed in. Stored on the server: a random
 * browser id, the days it visited, the campaign name from the landing URL (utm_campaign) if any and — after login — the account uid.
 * No IP, no user-agent (see /privacy/).
 * Nothing here can break the site: every failure is swallowed.
 * ========================================================================== */
(function () {
    'use strict';
    var ENDPOINT = '/api/analytics';

    function vid() {
        try {
            var v = localStorage.getItem('ms_vid');
            if (v && /^[A-Za-z0-9_-]{16,64}$/.test(v)) return v;
            v = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2));
            localStorage.setItem('ms_vid', v);
            return v;
        } catch (_) { return null; }
    }
    function seen(key) {
        try { if (sessionStorage.getItem(key)) return true; sessionStorage.setItem(key, '1'); return false; } catch (_) { return false; }
    }
    // campaign name from the landing URL (?utm_campaign=...): lets the platform see which campaign brought visitors / accounts. Nothing else is read.
    function campaign() {
        try {
            var q = new URLSearchParams(location.search), ok = /^[a-z0-9_-]{1,40}$/, c = String(q.get('utm_campaign') || '').toLowerCase();
            if (!ok.test(c)) return undefined;
            var s = String(q.get('utm_source') || '').toLowerCase(), m = String(q.get('utm_medium') || '').toLowerCase();
            return { c: c, s: ok.test(s) ? s : '', m: ok.test(m) ? m : '' };
        } catch (_) { return undefined; }
    }
    async function send(kind, sellerId, serviceId) {
        var id = vid(); if (!id) return;
        var headers = { 'Content-Type': 'application/json' };
        try { if (window.auth && window.auth.currentUser) headers.Authorization = 'Bearer ' + await window.auth.currentUser.getIdToken(); } catch (_) {}
        try { await fetch(ENDPOINT, { method: 'POST', headers: headers, body: JSON.stringify({ action: 'track', vid: id, kind: kind, sellerId: sellerId || undefined, serviceId: serviceId || undefined, src: campaign() }), keepalive: true }); } catch (_) {}
    }

    function visit() { if (!seen('ms_s_visit')) send('visit'); }
    function store(sellerId) {
        if (!sellerId || !/^[A-Za-z0-9_-]{1,128}$/.test(sellerId)) return;
        var me = window.auth && window.auth.currentUser; if (me && me.uid === sellerId) return;     // owners looking at their own store don't count
        if (!seen('ms_s_store_' + sellerId)) send('store', sellerId);
    }

    // one view of ONE listing per browser per day (the server adds it to the listing's counter; owners looking at their own listing don't count)
    function listing(serviceId, sellerId) {
        if (!serviceId || !/^[A-Za-z0-9_-]{1,128}$/.test(serviceId)) return;
        var me = window.auth && window.auth.currentUser; if (me && sellerId && me.uid === sellerId) return;
        var today = new Date().toISOString().slice(0, 10), key = 'ms_lv_' + serviceId;
        try { if (localStorage.getItem(key) === today) return; localStorage.setItem(key, today); } catch (_) { if (seen('ms_s_lv_' + serviceId)) return; }
        send('listing', undefined, serviceId);
    }

    // link the browser to the account as soon as the person is signed in (once per session & account)
    function watchLogin() {
        if (!window.auth || !window.auth.onAuthStateChanged) return false;
        window.auth.onAuthStateChanged(function (u) { if (u && !seen('ms_s_id_' + u.uid)) setTimeout(function () { send('visit'); }, 800); });
        return true;
    }

    function wrap(obj, name, after) {
        if (!obj || typeof obj[name] !== 'function' || obj[name].__tracked) return;
        var orig = obj[name];
        var w = function () {
            var args = arguments, r = orig.apply(this, args);
            try { Promise.resolve(r).then(function () { after.apply(null, args); }).catch(function () {}); } catch (_) {}
            return r;
        };
        w.__tracked = true; obj[name] = w;
    }
    function hook() {
        // a merchant store page → the store's owner
        wrap(window.StoresManager, 'openStore', function (storeId) {
            if (!window.db || !storeId) return;
            window.db.collection('stores').doc(storeId).get().then(function (s) { store((s.exists && s.data().ownerId) || storeId); }).catch(function () {});
        });
        // a product / service page → its seller
        wrap(window.ServicesManager, 'openServiceDetail', function (serviceId) {
            var s = window.AppState && AppState.currentService;
            if (s && s.id === serviceId && s.sellerId) { store(s.sellerId); listing(serviceId, s.sellerId); }
        });
    }

    // ── real-user speed numbers (LCP, TTFB, INP, CLS): ONE anonymous beacon per page view for about 1 in 5 visitors ──
    // No id, no URL, no user-agent is sent — the server only adds +1 to a histogram bucket (see functions/_shared/perf.js).
    function vitals() {
        try {
            if (!('PerformanceObserver' in window) || Math.random() > 0.2) return;
            var m = {}, sent = false, cls = 0, inp = 0;
            var nav = performance.getEntriesByType('navigation')[0];
            if (nav && nav.responseStart > 0) m.ttfb = Math.round(nav.responseStart);
            var obs = function (type, fn, opt) {
                try { var o = new PerformanceObserver(function (l) { l.getEntries().forEach(fn); }); o.observe(Object.assign({ type: type, buffered: true }, opt || {})); } catch (_) {}
            };
            obs('largest-contentful-paint', function (e) { m.lcp = Math.round(e.startTime); });
            obs('layout-shift', function (e) { if (!e.hadRecentInput) cls += e.value; });
            obs('event', function (e) { if (e.interactionId && e.duration > inp) inp = e.duration; }, { durationThreshold: 40 });
            var flush = function () {
                if (sent) return; sent = true;
                m.cls = Math.round(cls * 1000); if (inp) m.inp = Math.round(inp);
                if (m.lcp == null && m.ttfb == null) return;
                var body = JSON.stringify({ action: 'perf', dev: window.matchMedia('(max-width: 767px)').matches ? 'm' : 'd', m: m });
                try {
                    if (navigator.sendBeacon) navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }));
                    else fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true }).catch(function () {});
                } catch (_) {}
            };
            document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(); });
            window.addEventListener('pagehide', flush);
        } catch (_) { /* measuring must never break the site */ }
    }

    function start() {
        visit();
        vitals();
        var tries = 0, t = setInterval(function () { tries++; if (watchLogin() || tries > 40) clearInterval(t); }, 500);
        var tries2 = 0, t2 = setInterval(function () { tries2++; hook(); if ((window.StoresManager && window.StoresManager.openStore.__tracked && window.ServicesManager && window.ServicesManager.openServiceDetail.__tracked) || tries2 > 40) clearInterval(t2); }, 500);
    }
    if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
    window.MallTrack = { visit: visit, store: store, listing: listing };
})();
