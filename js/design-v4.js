/* Mall Services - home design v4 (landing iframe). */
(function () {
  'use strict';
  function frame() { return document.getElementById('v4LandingFrame'); }
  function resize(h) {
    var f = frame(); if (!f) return;
    var n = Number(h);
    if (n && isFinite(n)) f.style.height = Math.max(600, n) + 'px';
  }
  window.addEventListener('message', function (e) {
    var d = e && e.data;
    if (!d || d.type !== 'v4-height') return;
    resize(d.height);
  });
  // fallback: adjust after load
  document.addEventListener('DOMContentLoaded', function () {
    var f = frame(); if (!f) return;
    f.addEventListener('load', function () {
      try {
        var doc = f.contentDocument;
        if (doc && doc.body) resize(doc.body.scrollHeight);
      } catch (_) {}
    });
  });
})();