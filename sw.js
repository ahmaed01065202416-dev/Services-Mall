/**
 * SERVICE WORKER — Mall Services PWA v3.36
 * آمن: لا يعترض أي مورد خارجي ولا مسارات /api/.
 *
 * History (kept so nobody re-introduces these bugs):
 *  - v3.6: compare against self.location.origin (a 'pages.dev' substring match disabled caching on our own domain);
 *          navigations + static files are NETWORK-first so a redeploy reaches returning visitors at once.
 *
 * v3.36 — "no connection problems" hardening:
 *  1. Install no longer depends on cache.addAll (all-or-nothing: ONE missing file left the cache empty and offline
 *     support silently dead). Each file is cached on its own; failures are logged and skipped.
 *  2. Network timeout (lie-fi): a slow/hanging connection no longer freezes the page forever — after a few seconds we
 *     serve the cached copy (if any). With nothing cached we keep waiting for the network instead of failing.
 *  3. Friendly /offline.html for pages that are not cached (instead of a bare "Offline" text); the app shell
 *     (/ or /index.html) still opens offline from cache.
 *  4. Redirected responses are never served for navigations (Safari rejects them: "response has redirections"); the
 *     precached /index.html is stored "cleaned".
 *  5. Navigation Preload: the network request starts in parallel with SW start-up (faster first paint).
 *  6. Runtime cache is capped (it used to grow without limit); Range requests (audio/video) are not touched.
 *  7. A 5xx from the origin falls back to the cached copy when we have one (stale-if-error).
 */
const LOCAL_CACHE = 'mall-local-0ed784ff'; // set by scripts/stamp-assets.mjs — do not edit by hand
const ASSET_CACHE = 'mall-assets-v1';     // content-stamped JS/CSS (…?v=<hash>): the URL changes when the file changes, so entries never go stale and survive releases
const ASSET_MAX = 300;

const LOCAL_ASSETS = [
  '/index.html',
  '/offline.html',
  '/css/offline.css?v=ec3ff70f',
  '/css/p/mobile-shell.css?v=419f5696',
  '/js/offline.js?v=1905d6e9',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-192.png',
  '/icons/icon-maskable-512.png',
  '/icons/logo-mark-128.webp',
  '/icons/icon.svg',
  '/css/bundle-base.css?v=aec9c24c',
  '/css/bundle-mall.css?v=d5e8dfa6',
  '/css/tailwind.css?v=fd463e08',
  '/css/mall-theme.css?v=e4d3a96c',
  '/css/mall-home.css?v=54717c32',
  '/css/mall-extra.css?v=9f192bd9',
  '/css/mall-home-b.css?v=0d862e7b',
  '/css/mall-home-sections.css?v=6e41becf',
  '/css/mall-design-mint.css?v=8b977434',
  '/js/mall-home.js?v=3b1a8438',
  '/js/design-v4.js?v=44e496ec',
  '/js/mall-home-b.js?v=a6b22140',
  '/js/design.js?v=cf832a1b',
  '/js/mall-charts.js?v=5da1884d',
  '/js/store-extras.js?v=61470034',
  '/js/site-anim.js?v=3c97abd7',
  '/js/theme.js?v=164ab01c',
  '/js/csp-shim.js?v=819ec7fd',
  '/css/csp.css?v=b7f9219a',
  '/css/dues.css?v=fdaec2ef',
  '/css/design-v4.css?v=cf695dca',
];

const NAV_TIMEOUT_MS = 5000;     // page request: after this we prefer a cached copy
const ASSET_TIMEOUT_MS = 6000;   // JS/CSS/images
const RUNTIME_MAX = 150;         // files cached at runtime on top of LOCAL_ASSETS

/** A response that was produced by following a redirect cannot be used to answer a navigation (Safari). */
async function clean(res) {
  if (!res || !res.redirected) return res;
  const body = await res.blob();
  return new Response(body, { status: 200, statusText: 'OK', headers: res.headers });
}

async function precache(cache, url) {
  try {
    const res = await fetch(new Request(url, { cache: 'reload' }));
    if (!res || !res.ok) throw new Error('HTTP ' + (res && res.status));
    await cache.put(url, await clean(res));
  } catch (err) {
    console.warn('[SW] precache skipped:', url, err && err.message);
  }
}

// ── Install ──────────────────────────────────────────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(LOCAL_CACHE).then(cache => Promise.all(LOCAL_ASSETS.map(u => precache(cache, u))))
  );
  self.skipWaiting();
});

// ── Activate ──────────────────────────────────────────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== LOCAL_CACHE && k !== ASSET_CACHE).map(k => caches.delete(k)));
    try { if (self.registration && self.registration.navigationPreload) await self.registration.navigationPreload.enable(); } catch (_) {}
    await self.clients.claim();
  })());
});

/** Network first, but never wait forever: after `ms` prefer the cache; with no cache keep waiting for the network. */
async function networkFirst(netPromise, ms, getCached) {
  netPromise.catch(() => {});                                   // we handle the failure below
  const timeout = new Promise(resolve => setTimeout(() => resolve(null), ms));
  let res;
  try { res = await Promise.race([netPromise, timeout]); }
  catch (_) { return { res: null, cached: await getCached(), failed: true }; }
  if (res === null) {                                           // slow network
    const cached = await getCached();
    if (cached) return { res: null, cached, failed: false };
    try { return { res: await netPromise, cached: null, failed: false }; }
    catch (_) { return { res: null, cached: null, failed: true }; }
  }
  if (res.status >= 500) {                                      // stale-if-error
    const cached = await getCached();
    if (cached) return { res: null, cached, failed: false };
  }
  return { res, cached: null, failed: false };
}

async function trimRuntime(cache) {
  const keys = await cache.keys();
  const pre = new Set(LOCAL_ASSETS.map(u => new URL(u, self.location.origin).href));
  const runtime = keys.filter(k => !pre.has(k.url));
  for (const k of runtime.slice(0, Math.max(0, runtime.length - RUNTIME_MAX))) await cache.delete(k);
}

async function handleNavigation(event) {
  const req = event.request;
  const url = new URL(req.url);
  const cache = await caches.open(LOCAL_CACHE);
  const net = (async () => {
    const pre = event.preloadResponse ? await event.preloadResponse : undefined;
    return pre || fetch(req);
  })();
  const getCached = async () => (await clean(await cache.match(req))) || null;

  const r = await networkFirst(net, NAV_TIMEOUT_MS, getCached);
  if (r.res) {
    if (r.res.status === 200 && !r.res.redirected && r.res.type === 'basic') {
      const copy = r.res.clone();
      event.waitUntil(cache.put(req, copy).then(() => trimRuntime(cache)).catch(() => {}));
    }
    return r.res;
  }
  if (r.cached) return r.cached;
  // offline and this exact page was never cached
  if (url.pathname === '/' || url.pathname === '/index.html') {
    const shell = await clean(await cache.match('/index.html'));
    if (shell) return shell;                                    // the app shell opens offline
  }
  const off = await clean(await cache.match('/offline.html'));
  return off || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

/** JS/CSS whose URL carries an 8-hex content hash (stamped by scripts/stamp-assets.mjs). */
function isStamped(url) {
  return /^\/(?:js|css)\/.+\.(?:js|css)$/.test(url.pathname) && /^[0-9a-f]{8}$/.test(url.searchParams.get('v') || '');
}

async function trimAssets(cache) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - ASSET_MAX))) await cache.delete(k);   // oldest first
}

/** Cache first: the cached copy of a stamped URL is by definition the right one. Only a miss touches the network. */
async function handleStamped(event) {
  const req = event.request;
  const hit = await caches.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res && res.status === 200 && res.type === 'basic') {
      event.waitUntil(caches.open(ASSET_CACHE).then(async c => { await c.put(req, res.clone()); await trimAssets(c); }).catch(() => {}));
    }
    return res;
  } catch (_) {
    const older = await caches.match(req, { ignoreSearch: true });      // offline: an older copy of the same file beats nothing
    return older || new Response('Resource unavailable offline', { status: 503, statusText: 'Service Unavailable', headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

async function handleAsset(event) {
  const req = event.request;
  const cache = await caches.open(LOCAL_CACHE);
  const getCached = async () => (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true })) || null;
  const r = await networkFirst(fetch(req), ASSET_TIMEOUT_MS, getCached);
  if (r.res) {
    if (r.res.status === 200 && r.res.type === 'basic') {
      event.waitUntil(cache.put(req, r.res.clone()).then(() => trimRuntime(cache)).catch(() => {}));
    }
    return r.res;
  }
  return r.cached || new Response('Resource unavailable offline', {
    status: 503, statusText: 'Service Unavailable', headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

// ── Fetch ──────────────────────────────────────────────────────────────────────
self.addEventListener('fetch', (event) => {
  const req = event.request;

  if (req.method !== 'GET') return;                              // never touch POST/PUT/…
  if (!req.url.startsWith('http')) return;
  if (req.headers && req.headers.has && req.headers.has('range')) return;   // audio/video partial content

  let url;
  try { url = new URL(req.url); } catch (_) { return; }
  if (url.origin !== self.location.origin) return;               // Firebase, Google, Cloudinary… untouched
  if (url.pathname.startsWith('/api/')) return;                  // server functions are never cached

  if (req.mode === 'navigate') { event.respondWith(handleNavigation(event)); return; }
  if (isStamped(url)) { event.respondWith(handleStamped(event)); return; }
  event.respondWith(handleAsset(event));
});


// ── Web Push (functions/api/push.js → the browser's push service → here) ─────────────────────────────────────
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (_) { d = { body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(d.title || 'مول الخدمات', {
    body: d.body || '', icon: '/icons/icon-192.png', badge: '/icons/icon-192.png',
    tag: d.tag || undefined, lang: 'ar', dir: 'rtl', data: { url: d.url || '/' },
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) { if (w.url.startsWith(self.location.origin) && 'focus' in w) { try { if ('navigate' in w) await w.navigate(url); } catch (_) {} return w.focus(); } }
    return self.clients.openWindow(url);
  })());
});
