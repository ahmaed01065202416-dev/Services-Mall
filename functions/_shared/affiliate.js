/**
 * functions/_shared/affiliate.js — pure rules of the marketer / external-link program.
 * ============================================================================
 * Model: a marketer lists a product that lives on ANOTHER platform (external link). The customer
 * is sent to that platform and pays there — our order is only a tracking record (affiliate_orders).
 * We earn from the marketer through (admin chooses, any combination):
 *   • a per-order fee (fixed, or tiers by order count)  — counted on click OR on marketer confirmation
 *   • a subscription (marketer_plans) — optional, mandatory only if the admin switches it on
 * Fees accumulate as `owed` in marketer_accounts/{uid}; the marketer settles via wallet or invoice.
 * Everything here is pure / settings-only → unit-testable (tests/affiliate.test.mjs).
 * ============================================================================
 */
import { fsGet } from './gcp.js';

export const DEFAULT_AFF = {
    AFF_ENABLED: true,             // master switch for external-link products (ON unless an admin turns it off — affiliate is a store kind now)
    AFF_COUNT_MODE: 'confirmed',   // 'click' | 'confirmed' — what counts as an order
    AFF_FEE_ENABLED: false,        // per-order fee on/off
    AFF_FEE_MODE: 'fixed',         // 'fixed' | 'tiers'
    AFF_FEE_FIXED: 2,              // EGP per order (fixed mode)
    AFF_FEE_TIERS: '[{"upTo":50,"fee":0},{"upTo":null,"fee":2}]',   // JSON: order #1..upTo costs fee; upTo:null = everything after
    AFF_TIER_PERIOD: 'month',      // 'month' | 'lifetime' — what the order counter is measured over
    AFF_SUB_ENABLED: false,        // subscriptions on/off
    AFF_SUB_REQUIRED: false,       // mandatory? (only effective while AFF_SUB_ENABLED)
    AFF_CLICKS_ENFORCED: false,    // stop a marketer whose plan clicks ran out EVEN WHEN the subscription is optional (only effective while AFF_SUB_ENABLED)
    AFF_DEBT_LIMIT: 100,           // EGP owed after which new orders/products are blocked (0 = no limit)
};
const r2 = n => Number(Number(n).toFixed(2));

export function parseTiers(raw) {
    let arr = raw;
    if (typeof raw === 'string') { try { arr = JSON.parse(raw); } catch (_) { arr = null; } }
    if (!Array.isArray(arr)) arr = JSON.parse(DEFAULT_AFF.AFF_FEE_TIERS);
    const out = arr.map(t => ({ upTo: t && t.upTo != null && t.upTo !== '' ? Math.max(1, parseInt(t.upTo, 10) || 1) : null, fee: Math.max(0, r2(t && t.fee) || 0) }))
        .sort((a, b) => (a.upTo == null ? Infinity : a.upTo) - (b.upTo == null ? Infinity : b.upTo));
    return out.length ? out : JSON.parse(DEFAULT_AFF.AFF_FEE_TIERS);
}

export function normalizeAff(d) {
    const o = { ...DEFAULT_AFF };
    if (d) for (const k of Object.keys(DEFAULT_AFF)) if (d[k] !== undefined && d[k] !== null) o[k] = d[k];
    o.AFF_ENABLED = o.AFF_ENABLED !== false;
    o.AFF_COUNT_MODE = o.AFF_COUNT_MODE === 'click' ? 'click' : 'confirmed';
    o.AFF_FEE_ENABLED = o.AFF_FEE_ENABLED === true;
    o.AFF_FEE_MODE = o.AFF_FEE_MODE === 'tiers' ? 'tiers' : 'fixed';
    o.AFF_FEE_FIXED = Math.max(0, r2(o.AFF_FEE_FIXED) || 0);
    o.AFF_TIERS = parseTiers(o.AFF_FEE_TIERS);
    o.AFF_TIER_PERIOD = o.AFF_TIER_PERIOD === 'lifetime' ? 'lifetime' : 'month';
    o.AFF_SUB_ENABLED = o.AFF_SUB_ENABLED === true;
    o.AFF_SUB_REQUIRED = o.AFF_SUB_REQUIRED === true;
    o.AFF_CLICKS_ENFORCED = o.AFF_CLICKS_ENFORCED === true;
    o.AFF_DEBT_LIMIT = Math.max(0, r2(o.AFF_DEBT_LIMIT) || 0);
    return o;
}
export async function getAffSettings(env) { return normalizeAff(await fsGet(env, 'settings/platform').catch(() => null)); }

// Firestore field that holds the order counter for the current period.
export function counterField(cfg, now = new Date()) {
    return cfg.AFF_TIER_PERIOD === 'lifetime' ? 'cnt_all' : `cnt_${now.getUTCFullYear()}_${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

// Fee for the NEXT order, given how many orders were already counted in the period.
export function computeOrderFee(cfg, countBefore) {
    if (!cfg.AFF_FEE_ENABLED) return 0;
    if (cfg.AFF_FEE_MODE === 'fixed') return r2(cfg.AFF_FEE_FIXED);
    const n = (Number(countBefore) || 0) + 1;
    const tier = cfg.AFF_TIERS.find(t => t.upTo == null || n <= t.upTo);
    return r2(tier ? tier.fee : 0);
}

const DAY_MS = 86400000;
/**
 * What a plan grants the marketer's account. A plan has `days` (weekly = 7, monthly = 30 … admin-defined) and an optional
 * `clicks` quota (0/absent = unlimited clicks inside the period). Renewing while still active keeps the unused clicks.
 */
export function planGrant(acct, plan, now = Date.now()) {
    const a = acct || {};
    const days = Math.max(1, parseInt(plan && plan.days, 10) || 1);
    const activeUntil = toMs(a.subscriptionUntil);
    const clicks = Math.max(0, parseInt(plan && plan.clicks, 10) || 0);
    const carry = (a.clicksLimited && activeUntil > now) ? Math.max(0, Number(a.clicksLeft) || 0) : 0;
    return { subscriptionUntil: new Date(Math.max(now, activeUntil) + days * DAY_MS), clicksLimited: clicks > 0, clicksLeft: clicks > 0 ? carry + clicks : 0 };
}
/** Free plans can't be claimed over and over: one claim per plan period. Returns the ms still to wait (0 = allowed). */
export function freeClaimWait(acct, plan, now = Date.now()) {
    const last = toMs(acct && acct.lastFreeAt);
    const wait = last + Math.max(1, parseInt(plan && plan.days, 10) || 1) * DAY_MS - now;
    return wait > 0 ? wait : 0;
}

export function toMs(v) { if (!v) return 0; if (typeof v === 'string') return Date.parse(v) || 0; if (v.seconds) return v.seconds * 1000; return +v || 0; }

// Can this marketer add products / receive tracked orders right now?
export function accessStatus(cfg, acct, now = Date.now()) {
    const a = acct || {};
    if (cfg.AFF_SUB_ENABLED && cfg.AFF_SUB_REQUIRED && toMs(a.subscriptionUntil) <= now) return { ok: false, reason: 'subscription', message: 'اشتراك المسوّق منتهي — جدّده علشان تكمّل' };
    if (cfg.AFF_SUB_ENABLED && (cfg.AFF_SUB_REQUIRED || cfg.AFF_CLICKS_ENFORCED) && a.clicksLimited && (Number(a.clicksLeft) || 0) <= 0) return { ok: false, reason: 'clicks', message: 'خلصت نقرات باقتك — جدّد الباقة علشان تكمّل' };
    if (cfg.AFF_DEBT_LIMIT > 0 && (Number(a.owed) || 0) >= cfg.AFF_DEBT_LIMIT) return { ok: false, reason: 'debt', message: 'عليك مستحقات للمنصة وصلت للحد المسموح — سدّدها علشان تكمّل' };
    return { ok: true };
}

// ── public listing mirror ────────────────────────────────────────────────────
// A link product is also published as a normal `services` doc (listingType 'product') so it shows up in the
// products page, filters, search, home, store page and sitemap exactly like any other product. The doc carries
// `isAffiliate:true` + `affiliateProductId`; the EXTERNAL URL is never copied into it (it stays in
// affiliate_products/{id}/private/link and is only returned by trackOrder after the click is counted).
export const listingIdOf = id => 'aff_' + String(id == null ? '' : id).replace(/[^A-Za-z0-9]/g, '').slice(0, 40);
// Listing pages download whole `services` docs, so the public copy keeps the cover + at most 2 extra photos within a
// small budget. The full set (up to 5) stays in affiliate_products for the marketer's edit form.
export const MIRROR_PHOTO_BUDGET = 450000;
export function lightExtras(cover, imgs) {
    let used = String(cover || '').length; const out = [];
    for (const u of (Array.isArray(imgs) ? imgs : [])) {
        if (!u || u === cover || out.length >= 2) continue;
        if (used + String(u).length > MIRROR_PHOTO_BUDGET) continue;
        out.push(u); used += String(u).length;
    }
    return out;
}
export function affListingDoc(p, id) {
    const x = p || {}, live = x.active !== false && !x.blocked, imgs = Array.isArray(x.images) ? x.images : [];
    return {
        title: x.title || '', description: x.description || '', category: x.category || 'other', subCategory: x.subCategory || '', listingType: 'product',
        price: Number(x.price) || 0, deliveryDays: 0, revisions: 0, recurring: false,
        image: x.image || imgs[0] || '', images: lightExtras(x.image || imgs[0], imgs),
        sellerId: x.marketerId || '', sellerName: x.marketerName || '', storeId: x.storeId || x.marketerId || '',
        active: live, status: live ? 'active' : 'inactive', stockLimit: null, expiryDate: null, orderRules: '', structuredFields: [], digitalDelivery: null,
        isAffiliate: true, affiliateProductId: String(id), affiliatePlatform: x.platformName || '',
    };
}
