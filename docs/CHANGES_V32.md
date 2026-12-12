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
