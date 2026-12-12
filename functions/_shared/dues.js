/**
 * functions/_shared/dues.js — pure rules for the "direct sale" commission (dues) system.
 * No network here, so it is easy to unit-test (tests/dues.test.mjs).
 *
 * Model: the customer pays the merchant DIRECTLY (outside the site). The site books a commission per order
 * as a debt (`seller_dues.owed`). When the debt reaches the limit, NEW orders are stored but hidden from the
 * merchant until he pays the platform, uploads a proof, and the admin approves it.
 * Everything below is decided by the admin from settings/duesConfig (public flags) + settings/duesPayMethods.
 */
export const KINDS = ['products', 'services'];
export const METHOD_KEYS = ['fawry', 'vodafone', 'instapay', 'bank'];
export const METHOD_LABELS = { fawry: 'فوري', vodafone: 'فودافون كاش', instapay: 'إنستا باي', bank: 'تحويل بنكي' };

export const DUES_DEFAULTS = {
    DUES_ENABLED: true,
    // Admin switches. Payment through the site (gateway + escrow) is HIDDEN by default in this model.
    ONLINE_PAYMENT_VISIBLE: false,
    ESCROW_BADGE_VISIBLE: false,
    LIMIT: 100,                       // EGP of unpaid commission at which new orders are held (admin-editable)
    COMMISSION: {
        products: { mode: 'percent', value: 5 },
        services: { mode: 'percent', value: 5 },
    },
    REVIEW_HOURS_TEXT: '12 إلى 24 ساعة أو أقل',
    // Launch offer: no commission on orders placed up to and including this day (YYYY-MM-DD, Egypt time). '' = no offer.
    LAUNCH_FREE_UNTIL: '',
};

/** 'YYYY-MM-DD' that is a real calendar day, else ''. */
export function normDate(v) {
    const s = String(v || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
    const d = new Date(s + 'T00:00:00Z');
    return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? '' : s;
}

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const r2 = n => Number(Number(n).toFixed(2));

function normCommission(raw, def) {
    const mode = raw && raw.mode === 'fixed' ? 'fixed' : 'percent';
    let value = num(raw && raw.value, def.value);
    value = mode === 'percent' ? Math.min(100, Math.max(0, value)) : Math.min(100000, Math.max(0, value));
    return { mode, value: r2(value) };
}

/** Merge a raw settings doc over the defaults and clamp every number (never trust stored values blindly). */
export function normalizeConfig(raw) {
    const d = DUES_DEFAULTS, s = raw || {};
    return {
        DUES_ENABLED: s.DUES_ENABLED === undefined ? d.DUES_ENABLED : !!s.DUES_ENABLED,
        ONLINE_PAYMENT_VISIBLE: s.ONLINE_PAYMENT_VISIBLE === undefined ? d.ONLINE_PAYMENT_VISIBLE : !!s.ONLINE_PAYMENT_VISIBLE,
        ESCROW_BADGE_VISIBLE: s.ESCROW_BADGE_VISIBLE === undefined ? d.ESCROW_BADGE_VISIBLE : !!s.ESCROW_BADGE_VISIBLE,
        LIMIT: Math.min(1000000, Math.max(1, r2(num(s.LIMIT, d.LIMIT)))),
        COMMISSION: {
            products: normCommission(s.COMMISSION && s.COMMISSION.products, d.COMMISSION.products),
            services: normCommission(s.COMMISSION && s.COMMISSION.services, d.COMMISSION.services),
        },
        REVIEW_HOURS_TEXT: String(s.REVIEW_HOURS_TEXT || d.REVIEW_HOURS_TEXT).slice(0, 60),
        LAUNCH_FREE_UNTIL: normDate(s.LAUNCH_FREE_UNTIL),
    };
}

/** Admin-controlled payment methods the merchant uses to pay the platform. */
export function normalizeMethods(raw) {
    const out = {};
    for (const k of METHOD_KEYS) {
        const m = (raw && raw[k]) || {};
        out[k] = {
            enabled: !!m.enabled,
            label: String(m.label || METHOD_LABELS[k]).slice(0, 40),
            details: String(m.details || '').slice(0, 300),
        };
    }
    return out;
}

export function kindOf(service) { return service && service.listingType === 'product' ? 'products' : 'services'; }

/** Is the launch offer (no commission) running at `now`? The last day counts until 23:59 Egypt time (UTC+2 → 21:59Z). */
export function launchOfferActive(cfg, now = new Date()) {
    const until = cfg && cfg.LAUNCH_FREE_UNTIL;
    if (!until) return false;
    return new Date(now).getTime() <= new Date(until + 'T21:59:59.999Z').getTime();
}

/** Per-merchant commission override (admin-set, stored flat on seller_dues). null = use the global rate for the kind. */
export function overrideOf(duesDoc) {
    if (!duesDoc) return null;
    const mode = duesDoc.commissionOverrideMode;
    if (mode !== 'percent' && mode !== 'fixed') return null;
    const v = Number(duesDoc.commissionOverrideValue);
    if (!Number.isFinite(v) || v < 0) return null;
    return normCommission({ mode, value: v }, { mode, value: 0 });
}

/** Commission for one order. Never negative, never more than the order value. `override` = overrideOf(sellerDues).
 *  Zero while the launch offer runs (it beats a per-merchant override too: the offer is for everyone). */
export function commissionFor(cfg, kind, amount, override, now = new Date()) {
    if (launchOfferActive(cfg, now)) return 0;
    const base = Math.max(0, num(amount, 0));
    const c = override || cfg.COMMISSION[kind === 'products' ? 'products' : 'services'];
    const raw = c.mode === 'fixed' ? c.value : (base * c.value) / 100;
    return r2(Math.min(base, Math.max(0, raw)));
}

/** A merchant is blocked once the unpaid commission reaches his limit (admin may override it per merchant). */
export function limitFor(cfg, duesDoc) {
    const o = duesDoc && num(duesDoc.limitOverride, 0);
    return o > 0 ? o : cfg.LIMIT;
}
export function isBlocked(owed, limit) { return num(owed, 0) >= limit && limit > 0; }

/** After an approved payment: new balance (never below 0) + whether the merchant is unblocked. */
export function applyPayment(owed, amount, limit) {
    const newOwed = Math.max(0, r2(num(owed, 0) - Math.max(0, num(amount, 0))));
    return { newOwed, unblocked: !isBlocked(newOwed, limit) };
}

export const isImageData = u => typeof u === 'string' && u.length <= 750000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(u);

/**
 * Status machine for DIRECT orders (no gateway / escrow). Returns the new status, or null when the move is not allowed.
 *   seller: accepted | in_progress | revision → delivered      buyer: delivered → completed
 *   cancel: seller (accepted | in_progress) · buyer (accepted)
 */
export function nextDirectStatus(order, uid, to) {
    if (!order || order.paymentMode !== 'direct' || order.heldForDues) return null;
    const isSeller = order.sellerId === uid, isBuyer = order.buyerId === uid, st = order.status;
    if (to === 'delivered' && isSeller && ['accepted', 'in_progress', 'revision'].includes(st)) return 'delivered';
    if (to === 'completed' && isBuyer && st === 'delivered') return 'completed';
    if (to === 'cancelled' && ((isSeller && ['accepted', 'in_progress'].includes(st)) || (isBuyer && st === 'accepted'))) return 'cancelled';
    return null;
}
