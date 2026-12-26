/* Mall Services — start the app scripts AFTER the first paint (js/boot-defer.js).
   index.html lists the ~50 app scripts as <script type="text/mall-defer" src="…">: the browser neither fetches nor runs those on its own.
   This file injects them, in EXACTLY the same order, once the largest visible content (the hero) has painted — so the largest content no longer waits for
   ~2 MB of JavaScript to be parsed and executed (PageSpeed mobile: LCP / Speed Index).
   Everything that used to be guaranteed by `defer` is kept:
     • order: async=false keeps the insertion order, downloads still run in parallel;
     • DOMContentLoaded / load listeners that the app scripts register are queued and fired ONCE, in registration order, after the last script ran
       (exactly when `defer` + DOMContentLoaded would have run them).
   Never leave the app unloaded: a hidden tab, the first tap/scroll/key (starts it at once) or a 2.5 s timer is the last resort.
   Kill switch: set START_AFTER_FIRST_PAINT to false → the scripts start immediately (the old behaviour). */
(function () {
  'use strict';
  var START_AFTER_FIRST_PAINT = true;
  if (window.__mallBootStarted) return;
  var list = [].slice.call(document.querySelectorAll('script[type="text/mall-defer"][src]'));
  if (!list.length) return;
  window.__mallBootStarted = false;

  var queue = [], patched = [];
  var late = function (type) { return (type === 'DOMContentLoaded' && document.readyState !== 'loading') || (type === 'load' && document.readyState === 'complete'); };
  function patch(target) {
    var real = target.addEventListener;
    target.addEventListener = function (type, fn, opts) {
      if (fn && late(type)) { queue.push({ target: target, type: type, fn: fn }); return; }   // would never fire any more → fire it with the others
      return real.apply(this, arguments);
    };
    patched.push(target);
  }
  function flush() {
    patched.forEach(function (t) { try { delete t.addEventListener; } catch (e) {} });   // back to the browser's own addEventListener
    queue.splice(0).forEach(function (q) {
      try { var ev = new Event(q.type); if (typeof q.fn === 'function') q.fn.call(q.target, ev); else if (q.fn && q.fn.handleEvent) q.fn.handleEvent(ev); }
      catch (e) { console.error('[boot-defer] ' + q.type + ' listener failed:', e); }
    });
    try { window.dispatchEvent(new Event('mall:scripts-ready')); } catch (e) {}
  }

  var started = false;
  function go() {
    if (started) return; started = true; window.__mallBootStarted = true;
    ['pointerdown', 'keydown', 'touchstart', 'scroll'].forEach(function (t) { window.removeEventListener(t, go, true); });
    patch(document); patch(window);
    var left = list.length;
    var settle = function () { if (--left === 0) flush(); };
    list.forEach(function (old) {
      var s = document.createElement('script');
      s.src = old.getAttribute('src'); s.async = false;
      var fp = old.getAttribute('fetchpriority'); if (fp) s.setAttribute('fetchpriority', fp);
      s.onload = settle; s.onerror = function () { console.error('[boot-defer] failed to load ' + s.src); settle(); };
      document.head.appendChild(s);
    });
  }

  if (!START_AFTER_FIRST_PAINT) return go();
  ['pointerdown', 'keydown', 'touchstart', 'scroll'].forEach(function (t) { window.addEventListener(t, go, { capture: true, passive: true }); });
  // Start once the page's largest content has PAINTED and no larger candidate showed up for 250 ms (the hero text paints a few hundred ms after the
  // first paint — starting earlier would put ~2 MB of script work in front of it). Without the Performance API: two animation frames.
  var quiet = 0, po = null;
  try {
    po = new PerformanceObserver(function (l) { if (l.getEntries().length) { clearTimeout(quiet); quiet = setTimeout(go, 250); } });
    po.observe({ type: 'largest-contentful-paint', buffered: true });
  } catch (e) { if (window.requestAnimationFrame) requestAnimationFrame(function () { requestAnimationFrame(function () { setTimeout(go, 0); }); }); }
  setTimeout(go, 2500);   // hidden tab / nothing ever painted: never leave the app unloaded
})();
