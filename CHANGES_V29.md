# V29 — ملخص التغييرات
- functions/api/dues.js: تصفير علامة held في سجل العمولة عند تحرير الطلبات + عدّاد المحجوبة من الطلبات الفعلية + إشعار فوري للتاجر عند وصول الحد + Push فوري.
- functions/api/push.js: pushNow (إرسال فوري) + action kick + chatPing فوري.
- js/push.js: ربط الإشعارات بـ kick + نافذة تفعيل إشعارات الجهاز مرة واحدة.
- js/constants.js: مؤقّت أمان للودر (25ث) + RTDB push ما يعلّقش الشاشة + فاحص أمان لكل الملفات المرفوعة.
- js/order-workspace.js: قبول الطلب سريع (الإشعار والشات في الخلفية) + رفع ملف في الشات = تسليم + تأكيد استلام + أحجام ملفات صحيحة.
- js/stores.js: أداء المتجر (اليوم/7/30/90) + مربع عمولة المنصة الجديد + نقرات كل منتج.
- js/affiliate.js + functions/api/affiliate.js + functions/_shared/affiliate.js: تصنيف رئيسي + فرعي من taxonomy، والرابط يفضل محفوظ عند التعديل.
- index.html / sw.js: رقم إصدار جديد لتجديد الكاش.

# V30
- مفتاح LEGACY_ESCROW_ENABLED (settings/platform) — افتراضي مقفول. زر تشغيله في لوحة الأدمن (إعدادات الرسوم).
- «لوحة التحكم» في القائمة تفتح لوحة المتجر (my-store). النظام القديم ظاهر كزر منفصل للأدمن ولمن عنده طلب حجز فلوس مفتوح.
- navigateTo('dashboard') يتحوّل لـ my-store لغير الأدمن لما النظام القديم مقفول.
- functions/api/payment.js: fawaterakPay / kashierPay بيرجعوا 403 لما النظام القديم مقفول.
