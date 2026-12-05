# تشغيل إشعارات الموبايل (Push) — خطوات مرة واحدة

الكود جاهز (`/api/push` + `js/push.js` + `sw.js` + `cron-worker`). اللي ناقص إعدادات عندك:

1. **مفاتيح VAPID** (على جهازك): `node scripts/gen-vapid.mjs` — هيطبع `VAPID_PUBLIC_KEY` و`VAPID_PRIVATE_KEY`.
2. **Cloudflare Pages** ← المشروع ← Settings ← Variables and Secrets (Production):
   - `VAPID_PUBLIC_KEY` (عادي) · `VAPID_PRIVATE_KEY` (**Secret**) · `VAPID_SUBJECT` = `mailto:support@mall-services.com` (اختياري)
   - `ADMIN_SECRET` (Secret) — نفس القيمة اللي هتحطها في الـ cron-worker.
   - بعدها اعمل Redeploy للمشروع.
3. **نشر الـ cron-worker** (مرة واحدة):
   ```
   cd cron-worker
   npx wrangler secret put ADMIN_SECRET      # نفس قيمة Pages
   npx wrangler deploy
   ```
   الملف `wrangler.toml` فيه الجدولين: كل دقيقة (إرسال الإشعارات) ويومياً 07:00 UTC. تأكد إن `SITE_URL` هو رابط موقعك.
4. **اختبار:** افتح الموقع على الموبايل ← فعّل الإشعارات ← زر «اختبار» (`action: test`). لو جالك إشعار يبقى كله تمام.

## إشعارات المحادثة (جديد)
أي رسالة في شات الطلب بتعمل إشعار للطرف التاني (في الجرس + push) بحد أقصى **إشعار واحد كل 5 دقايق لكل محادثة**. نص الرسالة مش بيتبعت في الإشعار، بس اسم المرسل وعنوان الطلب.

## لو الإشعارات مش بتوصل
- `/api/push` بـ `action:'sweep'` بيرجّع `VAPID keys not configured` ← الخطوة 2 ناقصة.
- الـ Worker مش شغال: Cloudflare ← Workers ← `mall-ai-daily-cron` ← Triggers (لازم تلاقي الـ cron كل دقيقة) ← Logs.
- المستخدم لازم يكون وافق على الإشعارات من نفس المتصفح/الجهاز.
