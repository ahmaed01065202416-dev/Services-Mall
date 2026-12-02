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
                .then(function (s) { if (s) return window.secureApiCall(API, 'subscribe', { subscription: s.toJSON(), ua: navigator.userAgent }); });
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

    function boot() {
        var nb = document.getElementById('notifBtn'); if (nb) nb.addEventListener('click', function () { setTimeout(renderBar, 50); });
        var tries = 0, t = setInterval(function () { tries++; if (window.auth && window.auth.currentUser) { sync(); renderBar(); clearInterval(t); } else if (tries > 60) clearInterval(t); }, 1500);
    }
    window.PushClient = { enable: enable, disable: disable, sync: sync, supported: supported };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
