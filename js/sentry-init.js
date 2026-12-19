/* sentry-init.js — error monitoring (Sentry free tier). Loads after /vendor/js/sentry.min.js (self-hosted bundle).
 * Errors only: no tracing, no session replay, no PII. Safe no-op if the bundle is missing or blocked. */
(function () {
  'use strict';
  try {
    if (!window.Sentry || window.__sentryInit) return;
    var h = location.hostname;
    if (h === 'localhost' || h === '127.0.0.1') return;
    window.__sentryInit = true;
    var scrub = function (s) {
      return typeof s === 'string'
        ? s.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]').replace(/\+?\d[\d\s-]{8,}\d/g, '[phone]')
        : s;
    };
    window.Sentry.init({
      dsn: 'https://b54d6c52d869f4dec764bf0bde91f89a@o4512627316228096.ingest.de.sentry.io/4512627320881232',
      environment: h === 'mall-services.pages.dev' ? 'production' : 'preview',
      sendDefaultPii: false,
      sampleRate: 1.0,
      maxBreadcrumbs: 30,
      ignoreErrors: [
        'ResizeObserver loop limit exceeded',
        'ResizeObserver loop completed with undelivered notifications.',
        'Non-Error promise rejection captured',
        /^Script error\.?$/,
        /extension\//i, /^chrome-extension:/, /^moz-extension:/
      ],
      denyUrls: [/extensions\//i, /^chrome:\/\//i, /^chrome-extension:\/\//i, /^moz-extension:\/\//i,
                 /googletagmanager\.com/i, /google-analytics\.com/i],
      beforeSend: function (ev) {
        try {
          if (ev.message) ev.message = scrub(ev.message);
          (ev.exception && ev.exception.values || []).forEach(function (v) { v.value = scrub(v.value); });
          if (ev.request && ev.request.url) ev.request.url = ev.request.url.split('?')[0];
          delete ev.user;
        } catch (e) {}
        return ev;
      }
    });
    // anonymous user id only (Firebase uid) — set once auth is ready
    var t = 0, iv = setInterval(function () {
      var u = window.AppState && window.AppState.currentUser;
      if (u && u.uid) { window.Sentry.setUser({ id: u.uid }); clearInterval(iv); }
      else if (++t > 40) clearInterval(iv);
    }, 1500);
  } catch (e) {}
})();
