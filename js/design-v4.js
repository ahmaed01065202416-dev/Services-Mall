/* Mall Services — home design "v4" (كريمي سينمائي). Scoped under #mallDesignV4; css/design-v4.css.
   GSAP + ScrollTrigger only (same local copies as mall-home.js; no Lenis: native scroll keeps the SPA's modals/pages intact).
   Boots lazily the first time the container is actually on screen (it is display:none unless <html data-design="v4">),
   so visitors on another design never run any of this. Links use data-go (same convention as mall-home.js). */
(function () {
  'use strict';
  var V = window.MallHomeV4 = { _done: false };
  var ROOT = '#mallDesignV4 ';
  function q(s) { return ROOT + s; }
  function $(id) { return document.getElementById('v4-' + id); }

  V._boot = function () {
    // Phones get the STATIC layout (the same one used for «reduce motion»): no GSAP intro, no pinned scroll story. PageSpeed (mobile, 4x CPU throttle)
    // showed ~5 s of main-thread style/layout work from 23–30 non-composited animations and LCP / Speed Index waiting for that intro.
    // To bring the animation back on phones, delete the second matchMedia below.
    var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || matchMedia('(max-width: 700px)').matches;
    var hasGSAP = typeof gsap !== 'undefined' && typeof ScrollTrigger !== 'undefined';
    if (hasGSAP) gsap.registerPlugin(ScrollTrigger);

    // CSP: inline style="" is blocked, so dynamic markup uses data-style and we apply it through the CSSOM
    function styled(box) { box.querySelectorAll('[data-style]').forEach(function (el) { el.style.cssText = el.getAttribute('data-style'); }); }

    var IC = {
      sellStore: '<path d="M12 24h40v28H12z M10 24l4-12h36l4 12 M24 52V36h16v16"/>',
      digitalProducts: '<path d="M32 8l20 10v24L32 52 12 42V18z M12 18l20 10 20-10 M32 28v24"/>',
      buyInstant: '<path d="M10 14h8l6 24h22l6-18H21 M26 46a3 3 0 1 0 0 .1 M44 46a3 3 0 1 0 0 .1"/>',
      affiliate: '<path d="M22 32a8 8 0 1 1-8-8h6M42 32a8 8 0 1 0 8-8h-6M22 32h20M32 22v20"/>',
      services: '<path d="M12 48l3-10L41 12l8 8L23 46z M35 18l8 8"/>'
    };
    var CATS = [
      ['sellStore', 'افتح متجرك الإلكتروني', 'إنشاء متجر وبيع منتجاتك وخدماتك من لوحة واحدة', '#B8935A', '#0C1830', 'register'],
      ['digitalProducts', 'بيع وشراء المنتجات الرقمية', 'قوالب SaaS و UI · قوالب سوشيال ميديا وملفات 3D', '#0F7A6C', '#F4EEE1', 'products'],
      ['buyInstant', 'تسّوق من متاجر موثّقة', 'منتجات جاهزة للشراء المباشر من متاجر البائعين', '#148576', '#F4EEE1', 'stores'],
      ['affiliate', 'التسويق بالعمولة', 'روّج للمنتجات والخدمات واكسب عمولة', '#B8935A', '#0C1830', 'products'],
      ['services', 'الخدمات الرقمية', 'برمجة وتصميم وتسويق وSEO لدعم متجرك ومنتجاتك', '#8A6A3A', '#F4EEE1', 'services']
    ];
    var C = '#FBF8F2', G = '#B8935A', T = '#14B8A6', N = '#0C1830', M = '#34D399';
    var FT = 'font-family="Readex Pro, sans-serif" font-size="11" font-weight="700"';
    var SC = {
      step1: '<g class="anim-pulse"><circle cx="105" cy="92" r="46" fill="none" stroke="' + C + '" stroke-width="9"/><circle cx="105" cy="92" r="33" fill="rgba(251,248,242,.08)"/><path d="M138 125l38 38" stroke="' + G + '" stroke-width="13" stroke-linecap="round"/></g>' +
        '<g class="anim-float"><rect x="26" y="28" width="84" height="24" rx="12" fill="' + G + '"/><text x="68" y="44" text-anchor="middle" ' + FT + ' fill="' + N + '">متاجر ومنتجات</text></g>' +
        '<g class="anim-float-delay"><rect x="138" y="34" width="76" height="24" rx="12" fill="' + T + '"/><text x="176" y="50" text-anchor="middle" ' + FT + ' fill="' + C + '">خدمات وعمولة</text></g>' +
        '<path class="anim-dash" d="M45 178h150" stroke="' + G + '" stroke-width="3" stroke-linecap="round"/>',
      step2: '<g class="anim-float"><path d="M120 42l52 26v58l-52 26-52-26V68z" fill="' + C + '"/><path d="M120 42l52 26-52 26-52-26z" fill="' + G + '"/><path d="M120 94v58" stroke="' + N + '" stroke-width="3" opacity=".35"/></g>' +
        '<g class="anim-float-delay"><rect x="34" y="56" width="54" height="36" rx="7" fill="' + T + '"/><path d="M46 74h30M61 65v18" stroke="' + C + '" stroke-width="3.5" stroke-linecap="round"/></g>' +
        '<g class="anim-pulse"><circle cx="176" cy="52" r="22" fill="' + G + '"/><path d="M176 39l4 9 10 1-7 7 2 10-9-5-9 5 2-10-7-7 10-1z" fill="' + N + '"/></g>' +
        '<path class="anim-dash" d="M52 182h136" stroke="' + M + '" stroke-width="3" stroke-linecap="round"/>',
      step3: '<g class="anim-float"><rect x="44" y="42" width="152" height="102" rx="12" fill="' + N + '" stroke="' + M + '" stroke-width="2.5"/><circle cx="62" cy="58" r="4.5" fill="' + G + '"/><circle cx="76" cy="58" r="4.5" fill="' + M + '"/><circle cx="90" cy="58" r="4.5" fill="' + C + '"/>' +
        '<path d="M96 92L74 110l22 18M144 92l22 18-22 18" fill="none" stroke="' + G + '" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M128 84l-16 52" stroke="' + C + '" stroke-width="5" stroke-linecap="round"/></g>' +
        '<g class="anim-float-delay"><rect x="142" y="24" width="66" height="30" rx="10" fill="' + T + '"/><text x="175" y="43" text-anchor="middle" ' + FT + ' fill="' + C + '">تسليم رقمي</text></g>' +
        '<path class="anim-dash" d="M48 180h144" stroke="' + G + '" stroke-width="3" stroke-linecap="round"/>',
      step4: '<g class="anim-pulse"><circle cx="120" cy="96" r="52" fill="' + T + '"/><path d="M92 98l20 20 36-42" fill="none" stroke="' + C + '" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/></g>' +
        '<g class="anim-float"><rect x="32" y="34" width="60" height="28" rx="8" fill="' + G + '"/><text x="62" y="52" text-anchor="middle" ' + FT + ' fill="' + N + '">متجرك</text></g>' +
        '<g class="anim-float-delay"><rect x="148" y="132" width="62" height="28" rx="8" fill="' + C + '"/><text x="179" y="150" text-anchor="middle" ' + FT + ' fill="' + N + '">طلباتك</text></g>' +
        '<path class="anim-dash" d="M52 182h136" stroke="' + G + '" stroke-width="3" stroke-linecap="round"/>'
    };
    function sc(k) { return '<svg viewBox="0 0 240 205" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' + SC[k] + '</svg>'; }
    var GR = ['#0F7A6C,#0A5248', '#B8935A,#7A5C2E', '#1D325C,#0F7A6C', '#8A6A3A,#0F7A6C'];
    var frame = $('frame');
    frame.innerHTML = ['step1', 'step2', 'step3', 'step4'].map(function (k, i) {
      return '<div class="fr" data-style="background:linear-gradient(155deg,' + GR[i] + ')">' + sc(k) + '</div>';
    }).join('');
    styled(frame);

    var AR = '٠١٢٣٤٥٦٧٨٩';
    function ar(n) { return String(n).replace(/\d/g, function (d) { return AR[d]; }); }
    var rows = $('rows');
    rows.innerHTML = CATS.map(function (c, i) {
      return '<a class="rl" href="#" data-go="' + c[5] + '" data-i="' + i + '"><span class="n k">' + ar('0' + (i + 1)) + '</span>' +
        '<span class="plate cat-plate" data-style="background:' + c[3] + ';color:' + c[4] + '"><svg viewBox="0 0 64 64">' + IC[c[0]] + '</svg></span>' +
        '<h3 class="k">' + c[1] + '</h3><span class="d">' + c[2] + '</span></a>';
    }).join('');
    styled(rows);

    var tk = ['تجارة إلكترونية في مصر', 'افتح متجرك الإلكتروني', 'بيع وشراء المنتجات الرقمية', 'قوالب SaaS و UI', 'سكريبتات برمجية', 'إضافات متاجر', 'التسويق بالعمولة', 'تسليم رقمي', 'خدمات رقمية'], h = '';
    for (var r = 0; r < 6; r++) tk.forEach(function (t) { h += '<span>' + t + '</span><b>◆</b>'; });
    $('tk').innerHTML = h;

    function split(el, mode) {
      var ws = el.textContent.trim().split(/\s+/);
      el.innerHTML = ws.map(function (w) {
        return mode === 't' ? '<span class="t">' + w + '</span> ' : '<span class="w"><i' + (w === 'متجرك' ? ' class="u"' : '') + '>' + w + '</i></span> ';
      }).join('');
      return el.querySelectorAll(mode === 't' ? '.t' : '.w>i');
    }
    var hw = split($('h1')), sw = split($('stm'), 't');

    if (!hasGSAP || reduce) {
      $('story').classList.add('static');
      document.querySelectorAll(q('.t')).forEach(function (el) { el.style.opacity = '1'; });
      document.querySelectorAll(q('.arches path')).forEach(function (el) { el.style.strokeDashoffset = '0'; });
      $('clip').style.clipPath = 'inset(0% 0% 0% 0% round 0px 0px 0px 0px)';
      $('dh2').style.opacity = '1'; $('dsub').style.opacity = '1';
      return;
    }

    gsap.set(hw, { yPercent: 115 }); gsap.set('#v4-hlogo', { opacity: 0, y: 30 });
    var tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
    tl.to(q('.arches path'), { strokeDashoffset: 0, duration: 1.6, stagger: .18, ease: 'power2.inOut' })
      .to('#v4-hlogo', { opacity: 1, y: 0, duration: .9 }, '-=.6')
      .to(hw, { yPercent: 0, duration: 1, stagger: .08 }, 0.2)
      .from([q('.pills'), '#v4-acts', q('.hero .kick')], { y: 20, opacity: 0, duration: .8, stagger: .1 }, '-=.7')
      // the lead paragraph is the page's LCP element on phones: it only slides (transform), it is never hidden — so it counts as painted at first paint, not after gsap boots
      .from(q('.hero .lead'), { y: 20, duration: .8 }, '<');
    gsap.to('#v4-arches', { yPercent: -8, ease: 'none', scrollTrigger: { trigger: q('.hero'), start: 'top top', end: 'bottom top', scrub: true } });

    var mob = innerWidth <= 700;
    gsap.fromTo('#v4-clip', { clipPath: mob ? 'inset(18% 14% 0% 14% round 999px 999px 0px 0px)' : 'inset(16% 36% 0% 36% round 999px 999px 0px 0px)' },
      { clipPath: 'inset(0% 0% 0% 0% round 0px 0px 0px 0px)', ease: 'none', scrollTrigger: { trigger: '#v4-door', start: 'top top', end: '+=110%', pin: true, scrub: .6 } });
    gsap.to(['#v4-dh2', '#v4-dsub'], { opacity: 1, stagger: .1, ease: 'none', scrollTrigger: { trigger: '#v4-door', start: 'top -45%', end: 'top -85%', scrub: true } });
    gsap.to(q('.dh'), { opacity: 0, scrollTrigger: { trigger: '#v4-door', start: 'top top', end: '+=20%', scrub: true } });

    var l = gsap.fromTo('#v4-tk', { xPercent: -16.666 }, { xPercent: 0, duration: 40, ease: 'none', repeat: -1 });
    ScrollTrigger.create({ trigger: q('.tick'), start: 'top bottom', end: 'bottom top', onUpdate: function (s) { l.timeScale(1 + Math.abs(s.getVelocity()) / 260); gsap.to(l, { timeScale: 1, duration: .9, overwrite: true, delay: .05 }); } });

    gsap.from(q('.rl'), { y: 40, opacity: 0, duration: .8, stagger: .08, ease: 'power3.out', scrollTrigger: { trigger: '#v4-rows', start: 'top 85%' } });

    var cur = 0, FR = document.querySelectorAll(q('.fr')), CHS = document.querySelectorAll(q('.ch')), totalSteps = CHS.length;
    CHS.forEach(function (el, idx) {
      if (idx === 0) { el.classList.add('is-active'); gsap.set(el, { opacity: 1, visibility: 'visible', y: 0 }); }
      else { el.classList.remove('is-active'); gsap.set(el, { opacity: 0, visibility: 'hidden', y: 0 }); }
    });
    function go(n) {
      if (n === cur) return;
      var prev = cur, d = n > prev ? 1 : -1; cur = n;
      gsap.killTweensOf([FR[prev], FR[n], CHS[prev], CHS[n]]);
      CHS.forEach(function (el, idx) { if (idx !== prev && idx !== n) { el.classList.remove('is-active'); gsap.set(el, { opacity: 0, visibility: 'hidden' }); } });
      gsap.to(FR[prev], { clipPath: d > 0 ? 'inset(0% 0% 100% 0%)' : 'inset(100% 0% 0% 0%)', duration: .75, ease: 'power3.inOut' });
      gsap.fromTo(FR[n], { clipPath: d > 0 ? 'inset(100% 0% 0% 0%)' : 'inset(0% 0% 100% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: .75, ease: 'power3.inOut' });
      gsap.to(CHS[prev], { opacity: 0, y: -22 * d, duration: .25, ease: 'power2.in', onComplete: function () { CHS[prev].classList.remove('is-active'); gsap.set(CHS[prev], { visibility: 'hidden' }); } });
      CHS[n].classList.add('is-active');
      gsap.fromTo(CHS[n], { opacity: 0, visibility: 'visible', y: 28 * d }, { opacity: 1, visibility: 'visible', y: 0, duration: .5, delay: .16, ease: 'power3.out' });
    }
    ScrollTrigger.create({ trigger: '#v4-story', start: 'top top', end: '+=380%', pin: true, onUpdate: function (t) { go(Math.min(totalSteps - 1, Math.floor(t.progress * totalSteps))); gsap.set('#v4-spf', { scaleX: t.progress }); } });

    gsap.to(sw, { opacity: 1, stagger: .1, ease: 'none', scrollTrigger: { trigger: '#v4-stm', start: 'top 75%', end: 'bottom 55%', scrub: true } });
    gsap.from(q('.end .in > *'), { y: 40, opacity: 0, duration: .9, stagger: .12, ease: 'power3.out', scrollTrigger: { trigger: '#v4-end', start: 'top 70%' } });
  };

  function boot() {
    var el = document.getElementById('mallDesignV4');
    if (!el) return;
    if (!V._done) {
      V._done = true;
      try { V._boot(); } catch (e) { console.warn('[MallHomeV4]', e); }
      el.addEventListener('click', function (e) {
        var a = e.target.closest('[data-go]'); if (!a) return;
        e.preventDefault();
        var v = a.getAttribute('data-go');
        if (v === 'products' && window.filterByType) { window.filterByType('product'); return; }
        if (window.navigateTo) window.navigateTo(v);
      });
    }
    if (window.ScrollTrigger) setTimeout(function () { ScrollTrigger.refresh(); }, 60);
  }
  function watch() {
    var el = document.getElementById('mallDesignV4');
    if (!el) return;
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { if (es[0].isIntersecting) boot(); }, { rootMargin: '200px' }).observe(el);
    } else if (document.documentElement.getAttribute('data-design') === 'v4') boot();
    window.addEventListener('resize', function () { if (V._done && window.ScrollTrigger) ScrollTrigger.refresh(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch); else watch();
})();
