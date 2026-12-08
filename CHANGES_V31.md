# V31 — ملخص التغييرات (7 ديسمبر 2026)

## 1) صفحتا المنتجات والخدمات تظهران لمن لا يشغّل JavaScript (محركات البحث وأدوات القراءة)
- السبب: كروت المنتجات والخدمات كانت تُرسم بالـJS فقط، فالـHTML يحمل «لا توجد منتجات».
- جديد: `/products` و`/services` (functions/products.js، functions/services.js، functions/_shared/listing-page.js).
  أحدث 40 عنصرًا كروابط حقيقية + ItemList JSON-LD + canonical، وتفتح التبويب المناسب داخل التطبيق (boot kind `list` في js/csp-shim.js).
  صفحة بلا عناصر تُقدَّم noindex. تمت إضافتهما إلى `_routes.json` و`sitemap-main.xml`.

## 2) سرعة تحميل المنتجات والخدمات
- functions/api/services-list.js: يقبل `?type=product|service&cat=<قسم>`، ويستبعد المنتجات الرقمية (لها صفحتها)، ويملأ صفحة كاملة (12) في طلب واحد بقراءة دفعات 48 عبر الـindex الموجود (active, createdAt) — لا حاجة لـindex جديد.
- js/services.js: يرسل type/cat للسيرفر؛ لا مزيد من سلسلة الطلبات المتتابعة (البحث النصي فقط يكمل صفحات، وبحد أقصى 5)؛ تغيير التبويب/القسم أثناء تحميل يعيد التحميل بعده؛ كروت هيكلية أثناء التحميل؛ نص البحث يتغيّر حسب التبويب.

## 3) نصوص الدفع
- أسماء المزوّدين (فواتيرك/Paymob) أُزيلت من النصوص الظاهرة: index.html، privacy، تسميات الطلبات، رسالة الكونسول، وموضوع المقال التلقائي في ai-generate.js.
- أوصاف صفحات /c/ و/service/ لا تدّعي «الضمان المالي».
- لم تُمسّ المعرّفات التقنية (أسماء المتغيرات والـwebhook والـCSP).

## 4) إصدار
- index.html: services/orders/order-workspace → v31 · sw.js → mall-local-v3.55-v31.
- اختبارات جديدة: tests/listing-page.test.mjs و tests/services-list.test.mjs (كل الاختبارات الـ32 تنجح).

## 5) Search Console
- «مقتطفات المنتجات» (6 عناصر بلا offers/review/rating): جاءت من JSON-LD الصفحة الرئيسية الذي كان يصف 6 فئات كـ Product بلا سعر. صارت `Thing` داخل OfferCatalog (index.html). بعد النشر اضغط «التحقق من الإصلاح».
- «صفحة تتضمن إعادة توجيه» (/about /privacy /refund-policy /blog /refund-policy.html): سلوك سليم — النسخ بلا شرطة نهائية تُحوَّل للنسخة الصحيحة، والـcanonical والـsitemap والروابط الداخلية كلها على النسخة الصحيحة. لا إصلاح مطلوب.
- «بديلة بعلامة أساسية مناسبة» (2) و«تم الزحف — لم تتم الفهرسة» (sitemap.xml): معلومات فقط، ليست أخطاء.

## 6) إعادة كتابة مقالات الدفع بدون أسماء شركات
- المقال الجديد: /blog/online-payment-guide-egypt/ (بدل paymob-instapay-guide) + 301 من القديم (في _redirects وفي functions/blog/[slug].js).
- المقال: /blog/بوابات-الدفع-الالكتروني-مصر/ نفس الرابط، محتوى عام بلا أسماء ولا أرقام رسوم.
- تحديث llms.txt و sitemap-pages.xml و sitemap-dynamic و seed-blog.js. حُذفت بطاقة مقال الإسكرو من «مقالات ذات صلة».
- اختبار جديد: tests/no-company-names.test.mjs.

## للحذف يدويًا من المستودع
- `blog/paymob-instapay-guide/` (استُبدل)  ·  `page-3.html` (نسخة مكررة يتيمة من مقال الدفع)
- مجلدات المدونة ذات الأسماء المشوّهة (التي تبدأ بـ `╪` أو `┘`، 5 مجلدات): نتيجة ضغط ZIP على ويندوز بترميز خاطئ، وهي نسخ مكررة من المقالات العربية. لا تُرفع.

## 7) المرحلة 3 — تجنيد التجار ومقدمي الخدمات
- **/sell/**: صفحة هبوط للبائعين (sell/index.html + js/sell.js): خطوات البدء، أسئلة شائعة، FAQ/Breadcrumb JSON-LD، أزرار تسجيل تحمل `?ref=` إلى `/#register` فيعمل نظام الإحالة الحالي (users.referredBy). نسبة العمولة وعرض الإطلاق وطريقة الدفع تُقرأ من `/api/launch-offer` (لا أرقام ثابتة). مضافة للـsitemap و_redirects وllms.txt وروابط الصفحة الرئيسية.
- **عرض الإطلاق**: إعداد «بدون عمولة حتى تاريخ» في لوحة الأدمن (إعدادات التحكم العام). أثناء العرض تُحسب العمولة 0 على كل الطلبات، ويظهر للتاجر شريط أخضر في لوحة المستحقات. يعتمد على `commissionFor(cfg, kind, amount, now)` في functions/_shared/dues.js، وآخر يوم يُحسب حتى 23:59 بتوقيت مصر.
- **functions/api/launch-offer.js**: واجهة عامة صغيرة (كاش 2–5 دقائق) لا تكشف أي بيانات خاصة.
- **recruitment/recruitment-messages-ar.md**: بوستات جروبات، رسالة خاصة، متابعة، ردود على الاعتراضات، رسالة إحالة، وخطة أسبوعين.
- **recruitment/listing-starter-pack.csv**: 20 قالب خدمة/منتج بأقسام الموقع الحقيقية. للبائعين الحقيقيين فقط؛ لا تُنشر كما هي ولا تُستورد بأسماء وهمية.
- اختبارات: tests/launch-offer.test.mjs و tests/sell-page.test.mjs.
- نسخة الملفات: js/dues.js → v32، js/sell.js → v32.

## 8) دمج ملفات Mall-changed-files.zip (التحصيل الأونلاين للمستحقات + عمولة خاصة لكل تاجر)
- مدموجة مع تعديلاتي (دمج ثلاثي): functions/_shared/dues.js · functions/api/dues.js · js/dues.js.
  `commissionFor(cfg, kind, amount, override, now)`: عرض الإطلاق يغلب أي عمولة خاصة بالتاجر (العرض للجميع).
- مضافة كما هي: functions/_shared/dues-online.js · functions/api/dues-callback.js · tests/dues-online.test.mjs · tests/_fake-env.mjs · INTEGRATION.md · .env.example · firestore.rules · functions/_middleware.js.
- كل الاختبارات (34 ملف) تنجح بعد الدمج.
