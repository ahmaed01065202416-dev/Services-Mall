/**
 * functions/_shared/moderation.js — the SINGLE source of truth for content-removal reasons.
 * Used by: functions/api/moderation.js (what is recorded + what the merchant is told), scripts/build-content-policy.mjs
 * (generates /content-policy/ — every reason gets an anchor #r-<code>), tests, and mirrored for the browser in
 * js/moderation.js (a test keeps the two in sync — change a reason HERE, then run: node scripts/build-content-policy.mjs).
 *
 * severity: 'severe' (may be deleted permanently) · 'major' · 'minor' (normally "hide until fixed").
 * group:    'prohibited' (never allowed) · 'quality' (accuracy / presentation rules)
 */
export const REASONS = {
    sexual:           { severity: 'severe', group: 'prohibited', ar: 'محتوى جنسي أو عري', en: 'Sexual or nude content',
        what: 'صور أو فيديو أو نصوص عارية أو إباحية أو موحية جنسيًا، أو خدمات ومنتجات ذات طابع جنسي أو «تعارف» مشبوه.',
        examples: ['صورة منتج أو شعار أو غلاف فيها عري أو إيحاء جنسي', 'إعلان لخدمة ذات طابع جنسي'],
        fix: 'لا يمكن إعادة نشر هذا المحتوى.' },
    minors:           { severity: 'severe', group: 'prohibited', ar: 'محتوى غير لائق يخص قاصرين', en: 'Inappropriate content involving minors',
        what: 'أي محتوى غير لائق أو مستغِل يخص من هم دون ١٨ سنة. يُبلَّغ عنه للجهات المختصة.',
        examples: ['صور أو نصوص موحية تخص قاصرًا'],
        fix: 'لا يمكن إعادة نشر هذا المحتوى.' },
    violence:         { severity: 'severe', group: 'prohibited', ar: 'عنف أو محتوى دموي أو صادم', en: 'Violence or graphic content',
        what: 'صور أو مقاطع دموية أو صادمة، أو التحريض على العنف أو إيذاء النفس أو الغير.',
        examples: ['صورة إصابات أو دماء', 'نص يحرّض على إيذاء شخص أو جماعة'],
        fix: 'لا يمكن إعادة نشر هذا المحتوى.' },
    hate:             { severity: 'severe', group: 'prohibited', ar: 'كراهية أو تمييز أو رموز متطرفة', en: 'Hate, discrimination or extremist symbols',
        what: 'الإساءة أو التحريض ضد شخص أو جماعة بسبب الدين أو الجنس أو العرق أو الجنسية أو الإعاقة، ورموز الكراهية والتنظيمات المتطرفة.',
        examples: ['شعار أو رمز تنظيم متطرف', 'وصف يسيء لفئة من الناس'],
        fix: 'لا يمكن إعادة نشر هذا المحتوى.' },
    illegal:          { severity: 'severe', group: 'prohibited', ar: 'مخدرات أو أسلحة أو سلعة يحظرها القانون', en: 'Drugs, weapons or illegal goods',
        what: 'بيع أو الترويج للمخدرات أو الأسلحة النارية والذخيرة أو أي سلعة أو خدمة يحظرها القانون.',
        examples: ['عرض مادة مخدرة أو سلاح للبيع', 'خدمة مخالفة للقانون'],
        fix: 'لا يمكن إعادة نشر هذا المحتوى.' },
    fraud:            { severity: 'severe', group: 'prohibited', ar: 'احتيال أو سلعة أو خدمة وهمية أو انتحال', en: 'Fraud, fake offers or impersonation',
        what: 'عرض سلعة أو خدمة غير موجودة، أو انتحال هوية شخص أو جهة أو علامة تجارية، أو تقييمات مزيفة.',
        examples: ['عرض منتج لا يملكه صاحب الإعلان', 'انتحال اسم متجر أو شركة معروفة'],
        fix: 'لا يمكن إعادة نشر هذا المحتوى.' },
    harassment:       { severity: 'major', group: 'prohibited', ar: 'ابتزاز أو تهديد أو ألفاظ نابية أو مضايقة', en: 'Blackmail, threats, abusive language or harassment',
        what: 'الألفاظ النابية أو التهديد أو الابتزاز أو التحرش أو مضايقة أي مستخدم.',
        examples: ['ألفاظ نابية في العنوان أو الوصف', 'تهديد لمشترٍ أو بائع'],
        fix: 'احذف الألفاظ المسيئة وعدّل الصياغة، ثم راسلنا بالرقم المرجعي لإعادة النشر.' },
    ip:               { severity: 'major', group: 'prohibited', ar: 'انتهاك الملكية الفكرية (صور أو أعمال أو علامة للغير)', en: 'Intellectual property violation',
        what: 'استخدام أعمال أو صور أو شعارات أو علامات تجارية تخص غيرك بدون إذن.',
        examples: ['صورة منتج مأخوذة من متجر آخر', 'تصميم أو عمل منسوخ'],
        fix: 'استبدل بمحتواك الأصلي أو ارفع ما يثبت إذنك باستخدامه، ثم راسلنا بالرقم المرجعي.' },
    counterfeit:      { severity: 'major', group: 'prohibited', ar: 'منتج مقلّد أو مغشوش', en: 'Counterfeit goods',
        what: 'عرض منتج مقلّد على أنه أصلي أو يحمل علامة تجارية بدون حق.',
        examples: ['منتج بعلامة معروفة مقلّدة', 'ادعاء أن المنتج أصلي دون دليل'],
        fix: 'لا تعرض المنتج على أنه أصلي، أو أرفق ما يثبت أصالته، ثم راسلنا بالرقم المرجعي.' },
    prohibited_text:  { severity: 'major', group: 'prohibited', ar: 'نص أو وصف مخالف', en: 'Prohibited text or description',
        what: 'عنوان أو وصف أو كلمات مفتاحية تخالف بنود هذه السياسة أو تتحايل عليها.',
        examples: ['كلمات ممنوعة أو إيحاءات في العنوان', 'وصف يوهم بما ليس موجودًا'],
        fix: 'عدّل العنوان والوصف ليتوافقا مع السياسة، ثم راسلنا بالرقم المرجعي.' },
    images_mismatch:  { severity: 'minor', group: 'quality', ar: 'الصور غير مطابقة للمنتج أو الخدمة', en: 'Images do not match the product or service',
        what: 'الصور المعروضة لا تمثّل ما يُباع فعلًا (صورة مختلفة أو أفضل من الحقيقة أو صورة عامة من الإنترنت).',
        examples: ['صورة موديل مختلف عن المعروض', 'صورة من الإنترنت لمنتج لن يصل بنفس الشكل'],
        fix: 'ارفع صورًا حقيقية للمنتج أو لعيّنة من أعمالك تمثّل ما سيستلمه العميل، ثم راسلنا بالرقم المرجعي.' },
    images_quality:   { severity: 'minor', group: 'quality', ar: 'صور غير واضحة أو عليها كتابات أو علامات أو بيانات تواصل', en: 'Unclear images or images with overlays or contact details',
        what: 'صور غير واضحة أو مشوّهة، أو عليها علامات مائية لغيرك أو أرقام هواتف أو روابط أو إعلانات.',
        examples: ['صورة مظلمة أو مقصوصة', 'رقم هاتف مكتوب على الصورة'],
        fix: 'ارفع صورًا واضحة بدون كتابات أو علامات أو بيانات تواصل، ثم راسلنا بالرقم المرجعي.' },
    off_platform:     { severity: 'minor', group: 'quality', ar: 'بيانات تواصل أو دفع خارج المنصة داخل الإعلان', en: 'Contact or payment details outside the platform',
        what: 'كتابة أرقام هواتف أو روابط أو حسابات تواصل أو بيانات دفع داخل العنوان أو الوصف أو الصور لتجاوز المنصة.',
        examples: ['«تواصل واتساب على الرقم ...» في الوصف', 'رابط متجر خارجي في العنوان'],
        fix: 'احذف بيانات التواصل والدفع من الإعلان (تُدار من المنصة)، ثم راسلنا بالرقم المرجعي.' },
    misleading_price: { severity: 'minor', group: 'quality', ar: 'سعر خادع أو مضلّل', en: 'Misleading price',
        what: 'سعر لا يعكس الحقيقة لجذب الانتباه (مثل سعر رمزي ثم زيادات مخفية) أو سعر غير قابل للتطبيق.',
        examples: ['سعر ١ جنيه لمنتج قيمته أعلى بكثير', 'سعر يتغير بعد الطلب بدون إعلان'],
        fix: 'اكتب السعر الحقيقي كاملًا ووضّح ما يشمله، ثم راسلنا بالرقم المرجعي.' },
    wrong_category:   { severity: 'minor', group: 'quality', ar: 'قسم أو نوع إعلان غير مناسب', en: 'Wrong category or listing type',
        what: 'وضع الإعلان في قسم لا يخصه أو اختيار نوع (خدمة/منتج/رقمي) غير صحيح.',
        examples: ['منتج مادي معروض كخدمة', 'خدمة تصميم في قسم الأطعمة'],
        fix: 'اختر القسم والنوع الصحيحين من صفحة تعديل الإعلان، ثم راسلنا بالرقم المرجعي.' },
    duplicate_spam:   { severity: 'minor', group: 'quality', ar: 'إعلان مكرر أو سبام', en: 'Duplicate or spam listing',
        what: 'تكرار نفس الإعلان بعناوين مختلفة أو نشر إعلانات متشابهة بكثرة لتحسين الظهور.',
        examples: ['نفس المنتج في ١٠ إعلانات', 'إعلان فارغ المحتوى'],
        fix: 'أبقِ إعلانًا واحدًا واضحًا لكل منتج أو خدمة، ثم راسلنا بالرقم المرجعي.' },
    other:            { severity: 'major', group: 'prohibited', ar: 'سبب آخر (موضّح في الملاحظة)', en: 'Other (see note)',
        what: 'مخالفة أخرى لسياسة المحتوى أو الشروط والأحكام، موضّحة في ملاحظة الإدارة.',
        examples: ['مخالفة غير مذكورة في البنود السابقة'],
        fix: 'راجع ملاحظة الإدارة وراسلنا بالرقم المرجعي.' },
};

export const CODES = Object.keys(REASONS);
export const ACTIONS = { hide: 'إخفاء لحين التعديل', remove: 'إزالة مع الاحتفاظ بنسخة', delete: 'حذف نهائي' };
export const NOTE_MAX = 500;
const RANK = { minor: 1, major: 2, severe: 3 };

/** Worst severity of a set of reason codes ('' for none). */
export function severityOf(codes) {
    let worst = '';
    for (const c of codes || []) { const s = REASONS[c] && REASONS[c].severity; if (s && (!worst || RANK[s] > RANK[worst])) worst = s; }
    return worst;
}

/**
 * Validates an admin's removal request. → { ok:true, reasons, action, note, severity } | { ok:false, error }
 * Rules: ≥1 known reason (max 6) · 'other' needs a note · permanent delete only when a SEVERE reason is selected.
 */
export function validateRemoval(input) {
    const i = input || {};
    const reasons = [...new Set((Array.isArray(i.reasons) ? i.reasons : []).map(String))];
    if (!reasons.length) return { ok: false, error: 'اختر سببًا واحدًا على الأقل' };
    if (reasons.length > 6) return { ok: false, error: 'الحد الأقصى 6 أسباب' };
    if (reasons.some(r => !REASONS[r])) return { ok: false, error: 'سبب غير معروف' };
    const action = String(i.action || '');
    if (!ACTIONS[action]) return { ok: false, error: 'إجراء غير معروف' };
    const note = String(i.note == null ? '' : i.note).trim().slice(0, NOTE_MAX);
    if (reasons.includes('other') && note.length < 5) return { ok: false, error: 'اكتب ملاحظة توضّح السبب' };
    const severity = severityOf(reasons);
    if (action === 'delete' && severity !== 'severe') return { ok: false, error: 'الحذف النهائي لا يُستخدم إلا مع مخالفة جسيمة، استخدم «إزالة» لحفظ النسخة' };
    return { ok: true, reasons, action, note, severity };
}

/** New record id; the reference shown to the merchant is the same string upper-cased. */
export function newActionId(now = Date.now(), rnd = Math.random) {
    return 'mod-' + now.toString(36).slice(-4) + Math.floor(rnd() * 36 ** 4).toString(36).padStart(4, '0');
}
export const refOf = (id) => String(id).toUpperCase();

/** The in-app notice the merchant receives (Arabic + English). */
export function buildNotice({ action, reasons, note, title, ref }) {
    const t = String(title || '').slice(0, 60);
    const verbAr = action === 'hide' ? 'إخفاء' : action === 'delete' ? 'حذف' : 'إزالة';
    const verbEn = action === 'hide' ? 'hidden' : action === 'delete' ? 'deleted' : 'removed';
    const first = REASONS[reasons[0]];
    const list = reasons.map(c => REASONS[c].ar).join(' · ');
    const listEn = reasons.map(c => REASONS[c].en).join(' · ');
    const fixes = action === 'delete' ? '' : [...new Set(reasons.map(c => REASONS[c].fix))].join(' ');
    const policy = `/content-policy/#r-${reasons[0]}`;
    const ar = `تم ${verbAr} إعلانك «${t}» لمخالفته سياسة المحتوى.\nالسبب: ${list}.${note ? `\nملاحظة الإدارة: ${note}` : ''}${fixes ? `\n${fixes}` : ''}\nالرقم المرجعي: ${refOf(ref)} — التفاصيل: ${policy}`;
    const en = `Your listing "${t}" was ${verbEn} for violating the content policy.\nReason: ${listEn}.${note ? `\nAdmin note: ${note}` : ''}\nReference: ${refOf(ref)} — Details: ${policy}`;
    return { title: `تم ${verbAr} أحد إعلاناتك`, message: ar, titleEn: `One of your listings was ${verbEn}`, messageEn: en, link: policy, severity: first.severity };
}

// ───────────────────────── appeals & strikes (phase 3) ─────────────────────────
export const APPEAL_DAYS = 14;              // the window stated in /content-policy/ (#notice)
export const APPEAL_MIN = 10, APPEAL_MAX = 500;
export const STRIKE_WINDOW_DAYS = 180;
const POINTS = { minor: 1, major: 2, severe: 4 };
const toMs = (v) => (v && typeof v.toMillis === 'function') ? v.toMillis() : (v && typeof v.seconds === 'number') ? v.seconds * 1000 : typeof v === 'number' ? v : Date.parse(v);

/** Strike points of one merchant: active (not restored) actions inside the window. history = moderation_actions records. */
export function strikePoints(history, now = Date.now(), windowDays = STRIKE_WINDOW_DAYS) {
    let total = 0;
    for (const h of history || []) {
        if (!h || !['hidden', 'removed', 'deleted'].includes(h.state)) continue;      // restored / accepted appeals do not count
        const t = toMs(h.createdAt);
        if (Number.isFinite(t) && now - t > windowDays * 86400000) continue;
        total += POINTS[h.severity] || 0;
    }
    return total;
}

export const SUGGESTIONS = {
    warn:            'تنبيه كتابي للتاجر (هذه مخالفة أولى أو بسيطة).',
    remove:          'إزالة الإعلان + إنذار كتابي: تكررت المخالفات.',
    suspend_store:   'إيقاف مؤقت للمتجر أو منع نشر إعلانات جديدة: مخالفات متكررة.',
    suspend_account: 'مراجعة إيقاف الحساب وحجز المستحقات المرتبطة بالمخالفة: مخالفة جسيمة أو تكرار شديد.',
};

/** What the admin is SUGGESTED to do after this violation (a suggestion only — the admin decides). */
export function suggestAction(history, newSeverity, now = Date.now()) {
    const points = strikePoints(history, now) + (POINTS[newSeverity] || 0);
    const code = (newSeverity === 'severe' || points >= 8) ? 'suspend_account' : points >= 5 ? 'suspend_store' : points >= 3 ? 'remove' : 'warn';
    return { points, code, text: SUGGESTIONS[code] };
}

/** May the merchant appeal this record now? → { ok } | { ok:false, error } */
export function canAppeal(rec, now = Date.now()) {
    if (!rec) return { ok: false, error: 'المرجع غير موجود' };
    if (rec.state === 'deleted') return { ok: false, error: 'الحذف النهائي لا يُستأنف من هنا، راسلنا من صفحة التواصل بالرقم المرجعي' };
    if (rec.state !== 'hidden' && rec.state !== 'removed') return { ok: false, error: 'لا يوجد ما يُعترض عليه' };
    if (rec.appeal) return { ok: false, error: 'سبق أن قدّمت اعتراضًا على هذا الإجراء' };
    const t = toMs(rec.createdAt);
    if (Number.isFinite(t) && now - t > APPEAL_DAYS * 86400000) return { ok: false, error: `انتهت مهلة الاعتراض (${APPEAL_DAYS} يومًا)، راسلنا من صفحة التواصل` };
    return { ok: true };
}

export function validateAppeal(message) {
    const m = String(message == null ? '' : message).trim();
    if (m.length < APPEAL_MIN) return { ok: false, error: `اكتب اعتراضك بوضوح (${APPEAL_MIN} أحرف على الأقل)` };
    return { ok: true, message: m.slice(0, APPEAL_MAX) };
}

export function buildDecisionNotice({ decision, note, ref, title }) {
    const t = String(title || '').slice(0, 60);
    if (decision === 'accept') return {
        title: 'تم قبول اعتراضك', message: `قبلنا اعتراضك وأعدنا نشر إعلانك «${t}». الرقم المرجعي: ${refOf(ref)}.${note ? `\nملاحظة: ${note}` : ''}`,
        titleEn: 'Your appeal was accepted', messageEn: `We accepted your appeal and restored "${t}". Reference: ${refOf(ref)}.`, link: '/content-policy/#notice' };
    return {
        title: 'تم رفض اعتراضك', message: `راجعنا اعتراضك على إزالة إعلانك «${t}» وأبقينا القرار.\nالسبب: ${note}\nالرقم المرجعي: ${refOf(ref)}. يمكنك مراسلتنا من صفحة التواصل إن كانت لديك معلومات جديدة.`,
        titleEn: 'Your appeal was declined', messageEn: `We reviewed your appeal for "${t}" and kept the decision.\nReason: ${note}\nReference: ${refOf(ref)}.`, link: '/content-policy/#notice' };
}
