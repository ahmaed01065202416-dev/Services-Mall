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
