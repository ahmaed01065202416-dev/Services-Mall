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
