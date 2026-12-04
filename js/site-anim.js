/* Mall Services — site-wide reveal animation (products, stores, sections, admin / seller panels).
   Config: settings/siteAnim = { enabled, anim, scopes:{products,stores,sections,admin} } (public read, admin write).
   It reuses the CSS of the per-store animations ([data-sx] on the grid + .sx-in on each revealed child).
   A grid that already has its own data-sx (a store's chosen animation) is never touched: the store wins.
   Safety: every failure path REVEALS the content instead of leaving it hidden (no observer support, JS error,
   reduced motion, element never intersecting while visible). */
(function () {
  'use strict';
  var KEY = 'mall_siteAnim_v1';
  var IDS = ['none', 'fade', 'zoom', 'flip', 'slide', 'wave', 'blur', 'spin', 'bounce', 'tilt', 'shine'];
  var SEL = {
    products: '#servicesGrid,#digitalProductsGrid,#homeProductsGrid,#storeProductsGrid,#storeAffGrid,#afList,#dsGrid',
    stores: '#homeStoresGrid,#storesGrid',
    sections: '#home-blog-grid,#ordersList,#myServicesList',
    admin: '#adminTabContent,#adminStatsRow,#sdTabContent'
  };
  var DEFAULT = { enabled: true, anim: 'fade', scopes: { products: true, stores: true, sections: true, admin: true } };
  var cfg = norm(read());
  var reduce = false;
  try { reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

  function norm(c) {
    c = c || {};
    var s = c.scopes || {}, o = { enabled: c.enabled !== false, anim: IDS.indexOf(c.anim) > -1 ? c.anim : DEFAULT.anim, scopes: {} };
    Object.keys(SEL).forEach(function (k) { o.scopes[k] = s[k] !== false; });
    return o;
  }
  function read() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
  function keep(c) { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) {} }
  // no animation at all when the device asks for reduced motion or can't observe visibility → content is simply shown
  function active() { return cfg.enabled && cfg.anim !== 'none' && !reduce && 'IntersectionObserver' in window; }
  function selector() {
    if (!active()) return '';
    return Object.keys(SEL).filter(function (k) { return cfg.scopes[k]; }).map(function (k) { return SEL[k]; }).join(',');
  }

  function showAll(el) { Array.prototype.forEach.call(el.children, function (c) { c.classList.add('sx-in'); }); }
  function stop(el) {
    if (el.__sxIO) { try { el.__sxIO.disconnect(); } catch (e) {} el.__sxIO = null; }
    if (el.__sxMO) { try { el.__sxMO.disconnect(); } catch (e) {} el.__sxMO = null; }
  }
  function release(el) {            // back to "no animation": remove our attribute and make sure nothing stays hidden
    stop(el); el.__sxSite = false;
    el.removeAttribute('data-sx-site');
    if (el.getAttribute('data-sx') && !el.__sxOther) el.removeAttribute('data-sx');
    showAll(el);
  }
  function reveal(el) {
    try {
      stop(el);
      var kids = Array.prototype.slice.call(el.children);
      kids.forEach(function (c, i) { c.style.setProperty('--i', i % 12); c.classList.remove('sx-in'); });
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('sx-in'); io.unobserve(e.target); } });
      }, { threshold: 0.08, rootMargin: '0px 0px -4% 0px' });
      el.__sxIO = io;
      kids.forEach(function (c) { io.observe(c); });
      // fallback: anything already on screen after a moment is shown even if the observer never fired
      [1800, 6000].forEach(function (ms) { setTimeout(function () { sweep(el); }, ms); });
      var mo = new MutationObserver(function () { mo.disconnect(); el.__sxMO = null; if (el.__sxSite) { reveal(el); } });
      el.__sxMO = mo; mo.observe(el, { childList: true });
    } catch (err) { showAll(el); }
  }
  function sweep(el) {
    try {
      var vh = window.innerHeight || 800;
      Array.prototype.forEach.call(el.children, function (c) {
        if (c.classList.contains('sx-in')) return;
        var r = c.getBoundingClientRect();
        if ((r.width || r.height) && r.bottom > 0 && r.top < vh) c.classList.add('sx-in');
      });
    } catch (e) {}
  }
  function prep(el) {
    if (el.__sxSite) return;                                   // already ours (scan() keeps it in sync)
    if (el.hasAttribute('data-sx')) return;                    // the grid has its own animation (a store's choice wins)
    el.__sxSite = true; el.__sxVal = cfg.anim;
    el.setAttribute('data-sx-site', '1');
    el.setAttribute('data-sx', cfg.anim);
    reveal(el);
  }
  function scan() {
    var s = selector(), have = document.querySelectorAll('[data-sx-site]');
    // anything we animated before but which is no longer wanted (feature off, scope off or other animation) → reset
    Array.prototype.forEach.call(have, function (el) {
      if (el.getAttribute('data-sx') !== el.__sxVal) { el.__sxOther = true; release(el); el.__sxOther = false; }   // a store set its own animation → it wins
      else if (!s || !el.matches(s)) release(el);
      else if (el.__sxVal !== cfg.anim) { el.__sxVal = cfg.anim; el.setAttribute('data-sx', cfg.anim); reveal(el); }
    });
    if (!s) return;
    Array.prototype.forEach.call(document.querySelectorAll(s), prep);
  }
  var timer = 0;
  function later() { clearTimeout(timer); timer = setTimeout(scan, 120); }

  function load() {
    var tries = 0;
    (function wait() {
      if (window.db && window.db.collection) {
        window.db.collection('settings').doc('siteAnim').get().then(function (d) {
          if (d && d.exists) { cfg = norm(d.data()); keep(cfg); scan(); }
        }).catch(function () {});
      } else if (tries++ < 75) setTimeout(wait, 200);
    })();
  }

  function start() {
    scan(); load();
    try { new MutationObserver(later).observe(document.body, { childList: true, subtree: true }); } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  window.SiteAnim = {
    IDS: IDS, SCOPES: Object.keys(SEL), DEFAULT: DEFAULT,
    get: function () { return JSON.parse(JSON.stringify(cfg)); },
    // live apply (admin picker "preview"/after save): optionally persist the local copy
    set: function (c, persist) { cfg = norm(c); if (persist) keep(cfg); scan(); }
  };
})();
