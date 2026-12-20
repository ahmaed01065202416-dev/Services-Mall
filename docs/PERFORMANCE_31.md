# قايمة الـ 31 تفصيلة — حالة كل بند على مشروع مول الخدمات

المصدر: "31 تفصيلة تقنية بتفرق" (yousri.dev). القايمة مكتوبة لـ Flutter، والمشروع ويب (JS عادي + Cloudflare Pages + Firestore)،
فكل بند اتراجع على الكود الفعلي. الحالات: **تم الآن** (اتنفذ في الجولة دي) · **كان متطبق** · **المنصة بتعمله** · **مش ينفع هنا** · **يدوي** (خطوة منك).

| # | البند | الحالة | التفاصيل |
|---|---|---|---|
| 1 | Skeleton بدل Spinner | تم الآن | الخدمات والرئيسية كان فيها. أضفنا Skeleton للمتاجر والمنتجات الرقمية، وللرأس والتفاصيل (صفحة المتجر وصفحة الخدمة ولوحة المتجر). |
| 2 | WebP | تم الآن | ضغط الصور عند الرفع بقى WebP لو المتصفح يدعمه، ورجوع تلقائي لـ JPEG. الصور الثابتة: أيقونات PWA و`og-cover` اتحولت لـ PNG بباليت 256 لون (جودة PSNR فوق 40 dB، من غير فرق ظاهر): 238 → 25 KB و113 → 15 KB و100 → 26 KB و52 → 8 KB و22 → 5 KB. AVIF غير مدعوم في canvas. |
| 3 | طلب مرة واحدة | كان متطبق | `fetchHomeFeed` بيعمل memo لنفس القسم، والسيرفر عليه edge cache. |
| 4 | Debounce للبحث | تم الآن | بحث الخدمات والمنتجات الرقمية والمتاجر ومنتجات المتجر بقى بعد وقفة 200 ms. الشرائح والقوايم تفضل فورية. الطلب القديم بيتلغي لأن الفلترة محلية. |
| 5 | Cursor pagination | كان متطبق | `/api/services-list` بيستخدم cursor على `createdAt`. باقي القوائم صغيرة (24 متجر، 60 طلب). |
| 6 | CDN | المنصة بتعمله | Cloudflare Pages. |
| 7 | الشغل التقيل بره الطلب | كان متطبق جزئيًا | تحديث الكاش بـ `waitUntil`، والمهام المجدولة في `cron-worker`. رسالة SMS بتتبعت جوه الطلب عن قصد، لأن الرد لازم يقول للتاجر إنها اتبعتت فعلًا، وبقى لها timeout (بند 12). |
| 8 | N+1 | تم الآن | `admin-maintenance.report` كان بيقرأ مالك كل متجر واحد ورا التاني. بقى مرة لكل مالك مختلف، 10 بالتوازي. حلقات الفلوس (`payment`, `dues`) سيبناها عن قصد. |
| 9 | Brotli | المنصة بتعمله | Cloudflare بيضغط br تلقائيًا. |
| 10 | Cache + stampede | كان متطبق | `functions/_shared/edge-cache.js` (فيه حماية stampede وtests). |
| 11 | شيل الـ packages | كان متطبق | مفيش dependencies للتشغيل. |
| 12 | Timeout + backoff + jitter | تم الآن | السيرفر: `rfetch` لقراءات Firestore فقط (timeout / 429 / 503). المتصفح: `fetchRetry` لطلبات `/api/home-feed` و`/api/services-list` (GET فقط، إعادة محاولة واحدة، والـ timeout مش بيتعاد). الكتابات والـ SMS بتتبعت مرة واحدة. |
| 13 | Streaming للـ AI | مش ينفع هنا | مفيش شات AI للمستخدم. لو اتضاف لاحقًا يتعمل بـ `ReadableStream`. |
| 14 | Optimistic UI | مش ينفع هنا (اتأكدنا) | السلة محفوظة في المتصفح فهي فورية أصلًا، ومفيش لايك أو مفضلة. |
| 15 | Lazy images | تم الآن | كروت القوائم كانت lazy. أضفنا `loading="lazy" decoding="async"` للصور في إثبات الدفع وعدم الاستلام وصور التوثيق. لوجوهات أول الشاشة سبناها عن قصد (LCP). |
| 16 | Parallel requests | تم الآن | `Promise.all` في `affiliate.customerOf` و`kyc status`. الـ endpoints العامة كانت متوازية. |
| 17 | Indexes | كان متطبق (اتراجع) | كل query فيها where+orderBy في الكلاينت متغطية بالـ 24 index. |
| 18 | تتبع الـ Request | تم الآن | هيدر `Server-Timing: app;dur=…` على كل ردود `/api/*`. Sentry شغال للأخطاء. |
| 19 | الـ Region | **يدوي** | الـ Region بتتحدد وقت إنشاء Firestore ومش ظاهرة في الكود. افتح Firebase Console → Firestore → Settings وشوف Location. وفي Cloudflare: Pages → Settings → Functions → Placement → Smart. |
| 20 | BFF / تقليل الرد | كان متطبق | `home-feed` و`services-list` بيشيلوا الحقول الخاصة والصور الزايدة. |
| 21 | SDKs وقت الحاجة | كان متطبق | `lazy-firebase.js` وكل السكريبتات `defer`. |
| 22 | Code splitting | مش ينفع هنا بأمان | السكريبتات `defer` أصلًا. تقسيم الموديولات بيعتمد على فحوصات `if (window.X)` بين الملفات، ولازم اختبار متصفح على كل المسارات. |
| 23 | Virtualization | تم الآن | `content-visibility:auto` من الكارت التاسع في قوائم الخدمات والمتاجر والمنتجات (`css/mall-extra.css`). |
| 24 | بدل SELECT * | تم الآن | قوائم الخدمات (`services-list`) والـ feed (`home-feed`) بتفحص بـ `select` على الحقول الخفيفة، وبعدها بتجيب الوثايق الكاملة للصفحة الظاهرة بس (12) بطلب `batchGet` واحد. وثيقة الخدمة ممكن تشيل 5 صور base64، فده بيمنع تحميل عشرات الميجابايت. صفحتا الـ SEO (الرئيسية والقوائم) بتقرأ `SEO_FIELDS` فقط. `tests/select-guard.test.mjs` بيفشل لو أي renderer بدأ يقرأ حقل خارج القايمة. مفيش حقل بيضيع من الرد. غير مطبق على `ads-feed` لأن الحقل الثقيل (`imageData`) هو اللي بيتفحص وجوده. |
| 25 | Connection pooling | المنصة بتعمله | Firestore عبر HTTP، والـ token بيتخزن. |
| 26 | Rebuild صغير | مش ينفع هنا | مفيش Widgets. الـ DOM بيتحدّث بأقسام. |
| 27 | HTTP caching | تم الآن | `/js/*` و`/css/*` بقوا `public, max-age=31536000, immutable`، آمن لأن كل مرجع مختوم بـ `?v=hash`. `/icons/*` كان أصلًا بكاش 7 أيام و`/vendor/*` سنة. |
| 28 | Load balancing | المنصة بتعمله | Cloudflare. |
| 29 | الخطوط محلية | تم الآن | الخطوط محلية أصلًا. صفحتا الخصوصية والشروط اتصلّحوا، وخطوط ثيمات المتاجر (Amiri وChanga وTajawal وCourier Prime وFredoka وPlayfair Display وFraunces) بقت محلية في `vendor/fonts/theme/` وبتتحمّل عند استخدام الثيم بس. اتشالت جوجل من `style-src` و`font-src` في الـ CSP. |
| 30 | p95 / p99 | تم الآن | `js/analytics-track.js` بيبعت قياس مجهول (LCP/TTFB/INP/CLS) لـ 1 من كل 5 زوار. السيرفر بيخزن عدادات بس. بيظهر للأدمن في تبويب التحليلات. |
| 31 | اختبار على موبايل ضعيف | تم الآن + يدوي | `npm run perf:mobile` بيشغّل Lighthouse بمحاكاة موبايل ضعيف و4G بطيء ويقارن بميزانية. محتاج Chrome على جهازك. |
