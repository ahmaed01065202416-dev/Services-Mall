/**
 * js/push.js — device notifications (Web Push) for the installed app / any browser.
 * Server: /api/push (functions/api/push.js). Delivery is by the browser's push service, handled in sw.js ('push' event).
 * UI: a small bar at the top of the notifications dropdown (#pushBar). No inline handlers (strict CSP).
 */
(function () {
    'use strict';
    var API = '/api/push';
    var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
    var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    function supported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
    function toast(m, t) { if (window.showToast) window.showToast(m, t || 'info'); }
    function key64(s) { var p = '='.repeat((4 - (s.length % 4)) % 4), b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')), o = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) o[i] = b.charCodeAt(i); return o; }

    var cfgKey = null;
    function publicKey() {
        if (cfgKey !== null) return Promise.resolve(cfgKey);
        return fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'config' }) })
            .then(function (r) { return r.json(); }).then(function (j) { cfgKey = j.publicKey || ''; return cfgKey; }).catch(function () { return ''; });
    }
    function registration() { return navigator.serviceWorker.ready; }

    // Subscribe this device and tell the server. Must be called from a user tap the first time (permission prompt).
    function enable() {
        try { localStorage.removeItem('pushOff'); } catch (e) {}
        if (!supported()) return Promise.reject(new Error('الجهاز أو المتصفح ده مش بيدعم الإشعارات'));
        if (isIOS && !standalone) return Promise.reject(new Error('على الآيفون: ثبّت الموقع على الشاشة الرئيسية الأول (مشاركة ← إضافة إلى الشاشة الرئيسية) وبعدين فعّل الإشعارات'));
        return publicKey().then(function (k) {
            if (!k) throw new Error('الإشعارات لسه مش مفعّلة من الإدارة');
            return Notification.requestPermission().then(function (perm) {
                if (perm !== 'granted') throw new Error('لازم تسمح بالإشعارات من إعدادات المتصفح');
                return registration();
            }).then(function (reg) {
                return reg.pushManager.getSubscription().then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key64(k) }); });
            });
        }).then(function (sub) { return window.secureApiCall(API, 'subscribe', { subscription: sub.toJSON(), ua: navigator.userAgent }); });
    }
    function disable() {
        return registration().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (s) {
            if (!s) return;
            var ep = s.endpoint;
            try { localStorage.setItem('pushOff', '1'); } catch (e) {}      // explicit opt-out: never auto-enable again
            return s.unsubscribe().then(function () { return window.secureApiCall(API, 'unsubscribe', { endpoint: ep }); });
        });
    }
    // Quiet re-registration (permission already granted): keeps the server's copy fresh after login / browser changes.
    var synced = false;
    function sync() {
        if (synced || !supported() || Notification.permission !== 'granted' || !(window.auth && window.auth.currentUser)) return;
        synced = true;
        publicKey().then(function (k) {
            if (!k) return;
            return registration().then(function (reg) { return reg.pushManager.getSubscription(); })
                .then(function (s) {
                    if (s) return window.secureApiCall(API, 'subscribe', { subscription: s.toJSON(), ua: navigator.userAgent });
                    var off = false; try { off = localStorage.getItem('pushOff') === '1'; } catch (e) {}
                    if (!off) return enable();                              // default = ON: permission is already granted, so subscribe quietly
                });
        }).catch(function () { synced = false; });
    }

    // ── the bar inside the notifications dropdown ───────────────────────────────────────────────────────
    function renderBar() {
        var bar = document.getElementById('pushBar'); if (!bar) return;
        if (!supported() || !(window.auth && window.auth.currentUser)) { bar.hidden = true; return; }
        var perm = Notification.permission;
        bar.hidden = false; bar.textContent = '';
        function btn(label, cls, fn) { var b = document.createElement('button'); b.type = 'button'; b.className = 'push-btn ' + cls; b.textContent = label; b.addEventListener('click', fn); bar.appendChild(b); return b; }
        function note(t) { var p = document.createElement('p'); p.className = 'push-note'; p.textContent = t; bar.appendChild(p); }
        if (perm === 'denied') { note('الإشعارات متقفلة من إعدادات المتصفح. افتح إعدادات الموقع واسمح بها.'); return; }
        if (perm === 'granted') {
            registration().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (s) {
                if (!s) { btn('🔔 فعّل إشعارات الجهاز', 'on', doEnable); return; }
                note('✅ إشعارات الجهاز مفعّلة');
                btn('جرّب إشعار', 'off', function () { window.secureApiCall(API, 'test', {}).then(function (r) { toast(r.sent ? 'تم إرسال إشعار تجريبي' : 'مفيش جهاز مسجّل', r.sent ? 'success' : 'warning'); }).catch(function (e) { toast(e.message, 'error'); }); });
                btn('إيقاف', 'off', function () { disable().then(renderBar).catch(function (e) { toast(e.message, 'error'); }); });
            });
            return;
        }
        if (isIOS && !standalone) { note('للإشعارات على الآيفون: ثبّت الموقع على الشاشة الرئيسية (مشاركة ← إضافة إلى الشاشة الرئيسية).'); return; }
        btn('🔔 فعّل إشعارات الجهاز', 'on', doEnable);
        function doEnable() { enable().then(function () { toast('تم تفعيل إشعارات الجهاز', 'success'); renderBar(); }).catch(function (e) { toast(e.message || 'تعذّر التفعيل', 'error'); renderBar(); }); }
    }

    // ── instant delivery: when this browser writes a notification for someone else, ask the server to push it now ──
    var kickT = 0;
    function kick() {
        if (kickT) return;
        kickT = setTimeout(function () { kickT = 0; try { window.secureApiCall(API, 'kick', {}).catch(function () {}); } catch (e) {} }, 400);
    }
    function hookDb() {
        var db = window.db;
        if (!db || db.__pushHooked || typeof db.collection !== 'function') return;
        db.__pushHooked = true;
        var orig = db.collection.bind(db);
        db.collection = function (name) {
            var c = orig(name);
            if (name === 'notifications' && c && typeof c.add === 'function') {
                var add = c.add.bind(c);
                c.add = function () { return add.apply(null, arguments).then(function (r) { kick(); return r; }); };
            }
            return c;
        };
    }

    // ── notifications ON by default ────────────────────────────────────────────────────────────────────
    // Browsers refuse a permission prompt without a user gesture, so the earliest possible moment is the person's FIRST tap
    // after signing in. We ask exactly once per session (and never again if they said no or switched notifications off).
    function autoEnableOnFirstTap() {
        try {
            if (!supported() || Notification.permission !== 'default') return;
            if (isIOS && !standalone) return;
            if (localStorage.getItem('pushOff') === '1' || sessionStorage.getItem('pushAutoAsked') === '1') return;
            var done = false;
            var go = function () {
                if (done) return; done = true;
                document.removeEventListener('pointerdown', go, true); document.removeEventListener('keydown', go, true);
                try { sessionStorage.setItem('pushAutoAsked', '1'); } catch (e) {}
                enable().then(function () { toast('تم تفعيل إشعارات الجهاز', 'success'); renderBar(); }).catch(function () { renderBar(); });
            };
            document.addEventListener('pointerdown', go, true); document.addEventListener('keydown', go, true);
        } catch (e) {}
    }

    function boot() {
        hookDb();
        var nb = document.getElementById('notifBtn'); if (nb) nb.addEventListener('click', function () { setTimeout(renderBar, 50); });
        var tries = 0, t = setInterval(function () { tries++; if (window.auth && window.auth.currentUser) { hookDb(); sync(); renderBar(); autoEnableOnFirstTap(); clearInterval(t); } else if (tries > 60) clearInterval(t); }, 1500);
    }
    window.PushClient = { enable: enable, disable: disable, sync: sync, supported: supported, kick: kick };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
