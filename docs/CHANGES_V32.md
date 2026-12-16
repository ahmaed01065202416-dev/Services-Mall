# V32 — دمج النسختين (Services-Mall-main 16 + v20-fixed)

الأساس: v20-fixed. أضفت عليه شغل main (16) للدفع.

## اتضاف من main (16)
- صفحة الدفع برابط سري: `pay-dues.html` + `js/pay-dues.js` + `functions/api/dues-link.js` (+ rate-limit 20/دقيقة في `_middleware.js` وقاعدة `dues_links` في `firestore.rules`)
- دفع جزئي، جدول الدفعات والإيصال، رابط/QR للتاجر، بحث الأدمن بالاسم (`js/dues.js`, `functions/api/dues.js`, `css/dues.css`)
- `revokeDuesPayment` (إلغاء دفعة اتأكدت من الـ hub) + حماية الدفع التجريبي `PAYME_ALLOW_SANDBOX` + تنبيه 80% من حد العمولة
- `js/vendor/qrcode.js`, `.env.example`, اختبارات `dues-online` المحدّثة

## اتحفظ من v20-fixed (واتطبّق فوق ملفات main)
- مفتاح الـ Escrow الواحد (`isEscrowOn`) وعرض الإطلاق (`launchOfferActive`) داخل `functions/api/dues.js` و`js/dues.js`
- إصلاح ثغرة تفعيل الاشتراك، المتجر المحذوف، عزل أدوات الأدمن، إصلاح الترميز المشوّه، ESLint/desloppify

## إصلاحات جديدة في الدمج
- شلت لوحة الأدمن المكررة من `index.html` العام (كانت نسخة طبق الأصل من `admin-tools/blog-admin.html`) وحذفت `js/seo-admin.js` العام وسطره.
- `h1` المكرر (تصميم v4 المخفي) بقى `h2` → صفحة الرئيسية فيها `h1` واحد.
- نصوص عامة اتغيّرت (قسم المدونة والنشرة) عشان ما تكشفش آلية النشر التلقائي: «جديد المدونة» بدل «يُنشر تلقائياً بالذكاء الاصطناعي». لو عايز الإفصاح عن الـ AI يرجع، قولي.
- رقم كاش الـ service worker: `mall-local-v3.61-v38`.

## ما اتدمجش
- `landing-v4.html` (iframe للتصميم v4): ينكسر في الإنتاج لأن الـ CSP بيمنع الـ inline script/style فيه، وبيفشّل `check:csp` (يوقف `deploy:prod`). فضلنا التصميم v4 المضمّن (CSP سليم). لو عايزه، لازم يتفصل: JS وCSS وصور (231KB base64) في ملفات خارجية.

## النتيجة
- الاختبارات: كلها نجحت (198 اختبار، 0 فشل). `check:csp` سليم. فحص الصياغة لكل `functions/*` و`js/*` سليم.

## بعد الدمج: الإصلاحات المعتمدة (الخطوات 1–6)
1. أمان الملفات: `.gitignore` جديد؛ نقل 27 ملف توثيق لـ `docs/` وحجبهم (middleware + `_routes.json` + `build:dist`)؛ حذف `DELETE-THESE*.txt`؛ اختبار `internal-files-blocked`.
2. CORS: متأمّن مركزياً أصلاً (`hardenResponse`). أضفت اختبار `cors-never-wildcard` يثبّت السلوك، بدون تغيير في الكود.
3. رابط الدفع: `no-referrer` + `Disallow` في `robots.txt` + اختبار `pay-link-hardening`.
4. ترقية `wrangler` 4.173.1 و`esbuild` 0.28.2: `npm audit` = 0، و`build:dist` اتجرّب.
5. كود ميت: حذف `page-1..5.html` (نسخ مكررة من المدونة) و5 ملفات `css/p` يتيمة ودوال/متغيرات غير مستخدمة. حذف استعلام Firestore ضايع في تحليلات الأدمن (`transactions`) وقراءة إعدادات زايدة في `disputes.respondDispute`. `scripts/load-test.js` (k6) و`load-test.mjs` (Node) مش مكررين، الاتنين فاضلين.
6. سرعة: مهلة 15 ثانية على 25 استدعاء خارجي عبر `functions/_shared/tfetch.js`.
- مؤجّل: `defer` للسكريبتات وضغط الصور (محتاجين اختبار على متصفح).
- الاختبارات: 206 اختبار، 0 فشل. `check:csp` سليم.

## لوحة «ملفات المستخدمين» (للأدمن فقط)
- `functions/api/admin-users.js` (`POST /api/admin-users`): `search` (اسم/إيميل/UID) و`profile` (متاجر، عروض بنوعها وقسمها وأكثرها مشاهدة، مبيعات ومشتريات بالعدد والقيمة، آخر 10 مبيعات و10 مشتريات، نزاعات، عمولة مستحقة، رصيد المحفظة، حالة البائع، خط زمني).
- الخصوصية: تحقق أدمن في كل طلب، حقول مسموحة بالاسم فقط (لا رسائل ولا KYC ولا تليفون ولا بيانات بنكية)، وكل فتح ملف بيتسجل في `admin_actions` قبل رجوع البيانات (لو التسجيل فشل ما يرجعش بيانات)، وحدود على الاستعلامات.
- الواجهة: `admin-tools/admin-users.js` تبويب «ملفات المستخدمين» + زر «ملف النشاط» جنب كل مستخدم في تبويب المستخدمين. بتتحمّل من `/api/admin-tool` بعد التحقق فقط (مش في أي ملف عام).
- الفهارس المطلوبة (`orders`: `sellerId`/`buyerId` + `createdAt`) موجودة أصلاً في `firestore.indexes.json`، فمفيش نشر جديد. لو الفهرس مش منشور عندك، اللوحة بترتّب في الذاكرة لآخر 100 طلب.
- اختبارات: `tests/admin-users.test.mjs` (8 اختبارات: الصلاحيات، صحة الأرقام، عدم تسريب الحقول الحساسة، تسجيل كل مشاهدة، fail-closed).
- ⚠️ ملف `js/p/a69fd080.js` (loader الأدمن) غير مصغّر ومعدّل مباشرة؛ `build:dist` هو اللي بيصغّره.

## v32.3 — تنضيف ومراجعة نهائية
- حذف: نسخ `CHANGES_*.md`/`*.md` المكررة من الجذر (الأصل في `docs/`)، `DELETE-THESE*.txt`، `page-1..5.html`، `landing-v4.html` (كان بيفشّل `check:csp`)، `blog/paymob-instapay-guide/` (الـ redirect 301 فاضل شغال)، 5 مجلدات مدونة بترميز مشوّه (طبق الأصل من المقالات السليمة، اتأكدت بالـ hash)، 5 ملفات `css/p` يتيمة، `js/seo-admin.js` العام (المسار فاضل محجوب في middleware و `_routes.json`).
- `kashier-webhook.js`: نفس السلوك (501، لا يفعّل أي دفع) من غير متغيرات غير مستخدمة. حذف directive زايد في `csp-shim.js`.
- رقم كاش الـ service worker: `mall-local-v3.62-v40`.
- راجعت: CORS (متأمّن مركزياً في `hardenResponse`)، حقن `fallbackLogo` في `data-on-error` (متأمّن بـ `encName`)، صلاحيات endpoints الأدمن والويب هوكس.

## v32.4 — جولة تنضيف ثانية (بعد فحص مراجع صارم: من غير احتساب docs/tests)
- حذف ملفات: `js/order-actions.js` (نسخة طبق الأصل من `js/escrow.js` اللي لسه بيتحمّل من `index.html`)، 5 ملفات `css/p` بدون أي مرجع، `seed.js` و`seed-blog.js` (بيانات تجريبية)، `scripts/remove-garbled-blog.mjs` (سكريبت لمرة واحدة وخلّص)، `icons/logo-mark.png` و`logo-mark.webp` و`logo.jpg` (غير مستخدمة)، `loaderio-*.txt` (توكن اختبار تحميل قديم).
- حذف كود ميت: `isPurchase` و`usedCount` و`KINDS` و`_resetEscrowMemo` (تصديرات بلا استخدام)، و`window.assertSafeUpload / __applyLegacyMenu / _mcCoupons / openPaymentModal / MallTrack / __cspRun / __cspParse` (متغيرات عامة بلا أي قارئ).
- اتشالت إشارات `seed-blog.js` من ESLint واختبار `no-company-names`. حمايات المسار في الـ middleware فضلت.
- رقم الكاش: `mall-local-v3.62-v41`.
- فضل: `recruitment/listing-starter-pack.csv` و`ads.txt` و`google…html` و`scripts/load-test.*` و`set-domain.mjs` (أدوات تشغيل، مش كود ميت).
- `scripts/check-seo.mjs`: صفحات `/products` و`/services` (Pages Functions) بقت تتحسب صفحات موجودة بدل ما تتعلّم كخطأ في الـ sitemap.

## v32.5 — مراجعة كود الـ backend + أمان + سرعة
- **أمان (تسريب أخطاء):** كل endpoint عام كان بيرجّع `err.message` للمتصفح عند أي فشل داخلي (مسارات Firestore، نص أخطاء Google/RTDB، أسماء متغيرات البيئة). اتضاف `functions/_shared/errors.js` (`safeError`) وبقت الرسائل الداخلية بتتسجّل في اللوج بس، ورسائل الأعمال العربي بتعدّي زي ما هي. اتطبّق على payment / ads / dropship / affiliate / disputes / ratings / stores / link-chat-participant / home-stats / quality-score. اختبار: `tests/errors.test.mjs`.
- **أمان (tabnabbing):** `js/dues.js` — النافذة اللي بتتفتح لبوابة الدفع بقت بتتفصل (`opener = null`) قبل التحويل، زي `affiliate.js`.
- **حذف مسار Kashier الميت:** `handleKashier` و`kashierPay` و`functions/api/kashier-webhook.js` و`KASHIER_API_KEY` من `.env.example` (الواجهة عمرها ما نادته، وكان دايماً بيرمي استثناء). التعديلات المرتبطة في middleware والاختبارات.
- **سرعة:** استعلامات checkout بقت متوازية (`Promise.all`) من غير تغيير ترتيب التحقق: تحميل خدمات السلة في `payment.js` (+ حد أقصى 50 عنصر في السلة)، وفحص تفعيل الكوبونات وخصومات التجار التلقائية في `coupons-store.js`، وأسماء التجار في لوحة الكوبونات.
- **بناء الإنتاج:** `build-dist` بيشيل `console.log/debug` من الـ JS المصغّر (المصدر زي ما هو).
- رقم الكاش: `mall-local-v3.62-v42`.
- راجعت من غير ما أحتاج تعديل: قواعد Firestore/RTDB (القراءة العامة كلها بيانات كتالوج عامة، و`seller_pay_public` من غير أرقام)، حماية `users.role` من الترقية الذاتية، بوابة `admin-tool`، وكشف eval / open-redirect / Math.random للتوكنز / postMessage (لا يوجد).

## v32.6 — المرحلة 1 من القراءة كود بكود (الدفع والعمولات) — ثغرات اتقفلت
**لازم بعد النشر:** (1) `firebase deploy --only firestore:rules` (2) سجّل دخول كأدمن وشغّل زرار «الترحيل» في لوحة الأدمن مرة واحدة (`/api/admin-migrate-private-fields`): بينقل محتوى المنتجات الرقمية القديم لمكان خاص وبينضّف إيميلات المراجعين.
- 🔴 **تسريب المنتجات الرقمية المدفوعة:** `digitalDelivery` (لينك/ملف/كود التسليم) كان بيتخزّن جوّه مستند `services/{id}` اللي قراءته عامة لأي زائر. اتنقل لـ `services/{id}/private/delivery` (مالك الإعلان والأدمن بس)، والسيرفر بيقراه ويحطه في أوردر المشتري وقت الدفع. القواعد بتمنع كتابته على المستند العام، وفيه fallback للقديم لحد ما الترحيل يشتغل. اختبارات: `tests/digital-delivery-private.test.mjs`.
- 🔴 **ربط الفاتورة بالطلب (webhook replay):** توقيع Fawaterak مش بيغطي `pay_load`، فكان ممكن إعادة استخدام webhook موقّع من دفعة رخيصة لتفعيل طلب/اشتراك/إعلان أغلى. دلوقتي `_shared/invoice-binding.js` بيسجّل `invoiceKey → pay_load` عند إنشاء الفاتورة (6 أماكن) والـ webhook بيرفض أي عدم تطابق. الفواتير القديمة (من غير ربط) بتتقبل مع تحذير؛ فعّل `FAWATERAK_STRICT_BINDING=true` بعد ما القديمة تنتهي. اختبارات: `tests/webhook-invoice-binding.test.mjs`.
- 🟠 **خصوصية:** التقييمات (قراءة عامة) كانت بتخزّن إيميل المراجع كاسم لو مفيش اسم، وبتبعته لـ ui-avatars.com. اتصلّح عند الكتابة والعرض (`window.publicPersonName`)، وفي أسماء الأوردرات والشات، والترحيل بينضّف القديم. اختبارات: `tests/review-privacy.test.mjs`.
- 🟠 **المخزون:** النقص كان read-modify-write (طلبين في نفس اللحظة = بيع زيادة) → بقى atomic في `_shared/stock.js` (online + direct). وكان المخزون بيقل للمنتجات الرقمية بس؛ المنتجات الفعلية ما كانتش بتقل بعد الدفع الأونلاين.
- 🟠 **رصيد العمولات:** `settleBalance` (موافقة الأدمن/التصفير/إلغاء طلب) كان بيكتب رصيد مطلق وممكن يمسح عمولة طلب اتسجّل في نفس اللحظة → بقى بـ updateTime precondition وإعادة محاولة.
- 🟡 تاريخ انتهاء المنتج بقى بيتفحص في السيرفر (كان في الواجهة بس). السحب: تقريب المبلغ لقرشين وتحديد طول `method`. حد 50 عنصر للسلة.
- رقم الكاش: `mall-local-v3.62-v43`.

## v32.7 — دمج حزمة «ناشر» (mall-services-changes.zip)
- **جديد:** `functions/api/agency-hook.js` — webhook بيستقبل مقالات وكيل التسويق «ناشر» ويحفظها في `blog_posts`. التوقيع HMAC-SHA256 على الـ body الخام بسر `NASHIR_WEBHOOK_SECRET` (من غيره الـ endpoint بيرفض كل حاجة بـ 503)، ونافذة ضد الإعادة 10 دقايق، وتنظيف HTML بقائمة سماح، ومنع تكرار نفس المقال (نفس الـ slug + العنوان). الاختبارات: `tests/agency-hook.test.mjs`.
- `functions/blog/[slug].js`: `STATIC_SLUGS` بقت exported (الـ webhook بيحجز الـ slugs الثابتة).
- `functions/_middleware.js`: حد 30 طلب/دقيقة لـ `/api/agency-hook`. `_headers` و`security-headers.js`: السماح بصور `images.pexels.com` في `img-src`.
- `cron-worker/index.js`: التوليد اليومي بقى `action: 'tick'` (بيحترم مفتاح لوحة التحكم) بدل `bulk`.
- `.env.example`: توثيق `NASHIR_WEBHOOK_SECRET`. `scripts/post-deploy-check.mjs`: فحص إن الطلب غير الموقّع مرفوض.
- ⚠️ الحزمة كانت متعدّلة على نسخة قديمة فيها مسار Kashier — دمجت التعديلات بتاعتها بس ومرجّعتش اللي اتشال.
- **المطلوب منك:** `npx wrangler pages secret put NASHIR_WEBHOOK_SECRET` بنفس القيمة اللي في إعدادات الموقع داخل ناشر، وانشر الـ cron-worker من جديد (`cd cron-worker && npx wrangler deploy`).
- رقم الكاش: `mall-local-v3.62-v44`.

## v32.8 — المرحلة 2 من القراءة كود بكود (kyc, subscription, ads, affiliate, dropship, disputes, stores)
- 🔴 **اشتراكات متكررة (`subscription.js`):** الخصم المتكرر ما كانش محمي من التكرار (لو الكتابة فشلت بعد الخصم أو الـ cron اتشغّل مرتين = خصم تاني). دلوقتي الدورة بتتحجز قبل الخصم بـ updateTime precondition، ولو الخصم نجح والطلب ما اتسجّلش بيتبعت تنبيه للأدمن. والاشتراك اللي يفشل خصمه كان بيتحوّل لـ `payment_failed` ومبيتجرّبش تاني أبداً (قاعدة «3 محاولات ثم إلغاء» ما كانتش بتتحقق) → دلوقتي بيتجرّب كل يوم لحد 3. كمان: ممنوع الاشتراك مرتين في نفس الخدمة، وفيه حد للفواتير غير المدفوعة، وتأكيد الإيميل مطلوب، وروابط العودة صح لما `ALLOWED_ORIGINS` فيها أكتر من دومين. اختبارات: `tests/subscription-charge.test.mjs`.
- 🔴 **إعلانات الصور/الفيديو المدفوعة كانت بتضرب (`ads.js`):** `svc.title` على `null` → الإنشاء بيفشل ويسيب طلب يتيم. اتصلّح. 
- 🔴 **فلوس بتضيع في الإعلانات:** لو البائع لغى الطلب وبعدها الفاتورة اتدفعت، الـ webhook كان بيتجاهلها والفلوس تضيع. دلوقتي بترجع لمحفظته (بعد رسوم البوابة بس). عدّاد المشاهدات/النقرات كان بيصرف 2-3 عمليات Firestore لكل مشاهدة بس عشان يعدّ الطلبات → بقى throttle في الذاكرة (يحمي حصة الكتابة اليومية). اختبارات: `tests/ads-payment.test.mjs`.
- 🟠 **KYC:** سجل مشاهدة صور البطاقة/الرقم القومي بقى fail-closed (لو كتابة السجل فشلت ما بترجعش البيانات)، وحد لحجم الطلب (3.2MB) بدل `request.json()` بلا سقف.
- 🟠 **SSRF في استيراد الروابط (`affiliate.js`):** تحميل الصور كان بيفحص أول host بس وبعدها يتبع التحويلات تلقائياً، والرد كله بيتحمّل في الذاكرة قبل فحص الحجم. دلوقتي كل تحويل بيتفحص (https + host عام) وفيه سقف قراءة. اختبارات: `tests/affiliate-fetch-ssrf.test.mjs`.
- 🟠 **باقات المتاجر (`stores.js`):** الباقة المجانية كانت تتكرر بلا حد وكل مرة تزوّد أيام الظهور → مرة كل فترة الباقة (بحجز atomic). وطلب `purge` كان ممكن أي مستخدم يكرره فيفضّي كاش الصفحة الرئيسية → throttle. اختبارات: `tests/stores-free-plan.test.mjs`.
- 🟡 `disputes.js`: رد البائع «مرة واحدة» بقى atomic. `dropship.js`: فحص «استوردت المنتج قبل كده» كان بيقرأ لحد 1000 إعلان → استعلام مباشر.
- أدوات الاختبار: المحاكي بقى يدعم `IN` وخرائط/مصفوفات متداخلة و`emailVerified` وهوك لاستدعاءات خارجية.
- رقم الكاش: `mall-local-v3.62-v45`.

## v32.9 — تنظيف شامل + تعديل يظهر فورًا + منتجين جنب بعض في الموبايل

**تنظيف (من v32.7):** حذف 58 ملف ميت (توثيق قديم في الجذر، مقالات مدونة قديمة، `css/p` اليتيم، `kashier-webhook.js`، `js/order-actions.js`، `js/seo-admin.js` المكرر، `page-1..5.html`، `landing-v4.html`، `seed*.js`…). ESLint: 0 تحذير على 201 ملف. لا ملفات يتيمة.

**أمان (v32.8):** اشتراك/إعلانات بدون خصم مزدوج، KYC fail-closed، SSRF في الاستيراد، تكرار الباقة المجانية، سباق ردّ البائع على النزاع.
**تتبع الحملات:** `utm_campaign` + حدث `stats` في agency-hook + نص الخصوصية. (لم يُضف أي أثر لبوابة Kashier.)

**التعديل مش بيظهر إلا بعد 3–4 رفرش — السبب والحل:**
- كل isolate كان بيحتفظ بنسخته في الذاكرة طول الـ TTL + SWR (حتى 20–45 دقيقة)، فكل رفرش بيروح لنسخة مختلفة. دلوقتي نسخة الذاكرة بتعيش 30 ثانية بس لما الـ Cache API موجود.
- نوافذ الكاش اتقصّرت: الصفحات والـ feeds 120 ثانية + 180 ثانية SWR (كانت 5 دقايق + 15–30 دقيقة)، والمتصفح مبقاش يحتفظ بنسخة (`max-age=0`).
- بعد أي إنشاء/تعديل/إيقاف/حذف/نقل/تثبيت لمنتج أو متجر، العميل بيستدعي `freshenAfterWrite()` فيمسح نسخه المحلية ويطلب من `/api/stores` (action `purgeFeed`: يتطلب تسجيل دخول، تحديد 8 ثواني للمستخدم و20/دقيقة للـ isolate، بيمسح الكاش فقط) مسح الـ home feed وصفحات القوائم وصفحة المنتج/المتجر.
- ملاحظة: المسح بيغطي موقع Cloudflare اللي وصله الطلب؛ باقي المواقع بتتحدّث خلال 120 ثانية بحد أقصى.

**واجهة:** منتجين جنب بعض في الموبايل (الرئيسية، الخدمات/المنتجات، المنتجات الرقمية، صفحة المتجر) مع كروت مضغوطة؛ شريط «متاجر مميزة» بعد الإعلانات المميزة؛ صورة المنتج مربعة.
**تقوية:** `rel="noopener noreferrer"` على 18 رابط `_blank`، وإصلاح زرار الطباعة في نافذة ملف KYC (كان بدون معالج). كاش الـ service worker `v3.63-v46`.
**اختبارات:** `freshness.test.mjs` و`perf-head.test.mjs`.

### سرعة أول تحميل (index.html)
قياس على موبايل متوسط (شبكة 1.6Mbps/150ms + CPU أبطأ 4x، 5 تشغيلات، وسيط):
| | قبل | بعد |
|---|---|---|
| أول عرض (FCP) | 4.3 ث | 2.0 ث |
| أكبر عنصر (LCP) | 4.7 ث | 2.2 ث |

- ~45 سكريبت كانت بتوقّف الـ parser → بقت `defer` بنفس ترتيب التنفيذ القديم بالظبط (تم التأكد: نفس الـ 451 global، صفر أخطاء، نفس العناصر الظاهرة).
- شلت `preload` لسكريبتات (Firebase ×3، GSAP، ScrollTrigger، mall-home): كانت بتاخد عرض النطاق اللي الـ CSS محتاجه للعرض الأول. المكتبات الزخرفية بقت `fetchpriority="low"`.
- ما اتغيّرش: وقت تنفيذ الـ JS الكلي (TBT/DCL) — لأن حجم الكود نفسه لسه ~600KB مضغوط.
- الاختبار `lazy-and-share` اتحدّث عشان يقبل `defer` في السكريبتات المستخرجة. كاش الـ service worker: `v3.64-v47`.


### صور المقالات من الوكيل (ناشر)
- `agency-hook.js`: يقبل وسم `<img>` داخل المقال بشرط https ومن دومين مسموح فقط (الافتراضي `auto-publisher.pages.dev`، ويتغيّر بـ `NASHIR_IMAGE_HOSTS`) ويعيد كتابة الوسم بسمات آمنة؛ الباقي يُحذف. غلاف المقال بنفس القاعدة.
- الـ CSP (`_headers` + `security-headers.js`): أُضيف `https://auto-publisher.pages.dev` إلى `img-src` فقط.
- `css/article-links.css`: تنسيق صور المقال، و`blog-engine.js` يطلب النسخة `?v=2` لتفادي الكاش القديم.
- لم يُضف أي أثر لـ Kashier من هذا الملف (سطر `.env.example` وتعديل الـ middleware).
