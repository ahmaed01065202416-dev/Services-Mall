# فحص الأمان (25 نقطة) — تقرير بدون تعديل
مبني على أدلة من الكود. الحالة: ✅ سليم · ⚠️ يحتاج إصلاح · ➖ لا ينطبق · ❓ لم يتحقق.

## ✅ اتصلّح (V32)
- `.gitignore`: بقى يغطي `.env` و`.dev.vars` و`node_modules` و`dist` و`.wrangler` ومفاتيح الخدمة.
- الملفات الداخلية: 27 ملف `.md` اتنقلوا لـ `docs/` ومحجوبين في الـ middleware و`_routes.json` و`build:dist` (اختبار `internal-files-blocked`). كمان `.claude/` و`.github/` و`eslint.config.mjs`. وحذفت `DELETE-THESE*.txt`.
- ثغرات الأدوات: `wrangler` 4.173 و`esbuild` 0.28 → `npm audit` = 0 ثغرات، و`build:dist` اتجرّب وشغال.
- رابط الدفع: أضفت `no-referrer` و`Disallow` في `robots.txt` واختبار (`pay-link-hardening`). مراجعة `dues-link.js`: المبلغ والرقم من قاعدة البيانات فقط، التوكن 24 بايت، وفيه rate-limit. سليم.
- مهلات الشبكة: 25 `fetch` خارجي (Firestore وبوابة الدفع وAI والصور) بقى فيهم مهلة 15 ثانية عبر `functions/_shared/tfetch.js`.

## ⚠️ لسه محتاج منك/قرار
3. **CORS**: اتضح إنه متأمّن مركزياً في `hardenResponse` (أي `*` أو قائمة origins بتتحوّل لأصل واحد مسموح). ثبّته اختبار `cors-never-wildcard`. مفيش تغيير مطلوب.
5. **مفتاح Firebase Web API ثابت كـ fallback** في `functions/_shared/gcp.js:104`. المفتاح ده عام بطبيعته (موجود في الواجهة)، لكن لازم تقيّده من Google Cloud Console (HTTP referrer + APIs محددة).

## ✅ سليم (بدليل)
- Content-Security-Policy صارم بدون `unsafe-inline` + `check:csp` ناجح (172 ملف). HSTS, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy موجودة.
- Rate limiting في `_middleware.js` بمستويات لكل مسار.
- عزل أدوات الأدمن: بتتحمّل بتذكرة من السيرفر بعد التحقق (اختبار `admin-isolation`). اتصلّح في الدمج: كان فيه نسخة من لوحة الأدمن في `index.html` العام.
- المبالغ من قاعدة البيانات مش من العميل (اختبارات `dues-online` و`subscription-no-free-activation`). الدفع التجريبي ما بيسدّدش دين حقيقي.
- القراءة العامة في Firestore (`services`, `articles`, `blog_posts`, `stores`) محتوى عام بطبيعته ومفيش `write: if true`. القواعد عليها اختبارات.

## ➖ لا ينطبق على مشروعك
تشفير كلمات السر/bcrypt وقفل الحساب (Firebase Auth بيتولاهم) · حقن SQL (Firestore) · CSRF (Bearer token بدون كوكيز).

## ❓ لم يتحقق (محتاج منك أو بيئة حقيقية)
تاريخ git (مفيش `.git` في الـ zip) فمش عارف لو في أسرار قديمة · إعدادات متغيرات Cloudflare الفعلية · توقيع webhooks على بوابة حقيقية.
