# فحص السرعة (31 نقطة) — تقرير بدون تعديل
مقاس من الكود فقط. مفيش Lighthouse ولا متصفح هنا، فمفيش أرقام زمن فعلية.

## أكبر المكاسب
1. **JS كتير**: `index.html` فيه 57 `<script>` منهم 43 من غير `defer`/`async` وحوالي 2.1MB JS محلي. أكبرهم: firestore-compat 344KB · services.js 166KB · order-workspace.js 144KB · auth-compat 139KB · stores.js 128KB · seller-dashboard.js 84KB. الحل: `defer` + تحميل الصفحات الثقيلة (الداشبورد، الطلبات، المتاجر) عند الحاجة.
2. **`index.html` وزنه 114KB وCache-Control: no-store** → بيتحمّل كامل كل زيارة. الحل: تقليل الحجم (التصاميم المخفية v15/B/v4 داخل الصفحة)، وفصل التصميمات غير النشطة.
3. **CSS**: ~300KB في 8 ملفات، وFont Awesome الكامل (`all.min.css`). (رابط Google Fonts الثاني هو fallback داخل `<noscript>`، مش تكرار.) الحل: Font Awesome subset.
4. **صور**: `icons/logo-mark.png` 286KB و`logo.jpg` 138KB (مش مستخدمين في أي ملف)، `icon-512.png` 238KB. الحل: ضغط/WebP، وحذف غير المستخدم بعد تأكيدك.
5. **مهلات الشبكة**: ✅ اتصلّحت في V32 (25 `fetch` بمهلة 15 ثانية).

## ✅ موجود وكويس
Cloudflare CDN · كاش `immutable` للملفات المهشّة (hashed) · pre-render للصفحة الرئيسية + edge cache · `loading="lazy"` على 9 من 13 صورة وكلهم بـ width/height · 31 استخدام لـ `Promise.all` في السيرفر · ملفات CSS/JS مجمّعة (`bundle-*`).

## ➖ "للمستقبل" (مش مناسب للطبقة المجانية دلوقتي)
Redis · Load balancer · Read replicas · اختيار منطقة الداتابيز · Queue منفصلة.

## ❓ محتاج قياس حقيقي
LCP/CLS/INP (Lighthouse على الموقع المنشور) · حلقات `for` في `functions/api` (44) فيها `await` متتالي ممكن تتحوّل لـ `Promise.all`، محتاجة مراجعة ملف ملف.

## حالة التنفيذ (V32)
- ✅ مهلات الشبكة.
- ⏸ `defer` على السكريبتات: ما نفّذتوش. السكريبتات الـ57 كلاسيكية وبتعتمد على ترتيب التنفيذ وعلى سكريبتات inline مستخرجة (`js/p/*`) بتشتغل فوراً؛ إضافة `defer` ممكن تكسر الترتيب. محتاج تجربة على متصفح حقيقي أو preview على Cloudflare قبل التطبيق.
- ⏸ ضغط الصور: محتاج موافقتك لأن الضغط بيغيّر شكل الأيقونات.
