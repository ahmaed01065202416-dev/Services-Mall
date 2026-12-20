/**
 * ============================================================================
 * functions/api/affiliate.js — Route: POST /api/affiliate
 * ============================================================================
 * Marketer program, external-link model (see _shared/affiliate.js for the rules).
 *   marketer:  saveProduct · toggleProduct · syncListings · confirmOrder · cancelOrder · buyPlan · payDuesWallet · payDuesInvoice
 *   admin:     adminBlockProduct (block / unblock a listing that breaks the rules) · adminSyncListings (re-publish every link product)
 *   buyer:     trackOrder   (signed-in; records the order, then returns the external link)
 * The external URL is kept in affiliate_products/{id}/private/link and only returned by trackOrder,
 * so a customer can't skip tracking by reading the link straight from Firestore.
 * Called back by fawaterak-webhook.js → activateMarketerPayment().
 * ALL writes use the service account; firestore.rules are read-only for clients.
 * ============================================================================
 */
import { verifyIdToken, fsGet, fsCreate, fsSet, fsQuery, fsCommit, writeUpdate, writeCreate, writeIncrement } from '../_shared/gcp.js';
import { getAffSettings, counterField, computeOrderFee, accessStatus, toMs, planGrant, freeClaimWait, listingIdOf, affListingDoc } from '../_shared/affiliate.js';
import { createInvoice } from '../_shared/gateway.js';
import { safeError } from '../_shared/errors.js';

const json = (status, headers, obj) => new Response(JSON.stringify(obj), { status, headers });
const safeId = v => { const s = String(v == null ? '' : v); return /^[A-Za-z0-9_\-]{1,128}$/.test(s) ? s : null; };
const r2 = n => Number(Number(n).toFixed(2));
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const isImg = u => typeof u === 'string' && (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(u) || /^https:\/\/[^\s\"'<>\\]+$/i.test(u));   // strict: no quote/space/angle/backslash (stored-XSS guard)
const LEAK = /[\w.+-]+@[\w-]+\.[\w.]+|(?:\+?\d[\s().-]*){10,}|whats\s?app|واتس|تليجرام|telegram/i;
// main categories = js/taxonomy.js (PRODUCT) so a link product is filed exactly like a normal product (shoes → clothing › shoes …)
const CATEGORIES = ['clothing', 'electronics', 'appliances', 'home', 'beauty', 'health', 'food', 'baby', 'toys', 'sports', 'auto', 'tools', 'office', 'pets', 'garden', 'accessories', 'handmade', 'industrial', 'digital', 'other'];
const DAY = 86400000;
const err = (status, message) => { const e = new Error(message); e.status = status; return e; };
const notify = (env, userId, title, message, extra = {}) =>
    fsCreate(env, 'notifications', { userId, type: 'affiliate', title, message, read: false, createdAt: new Date(), ...extra }).catch(e => console.warn('[affiliate] notify failed', e.message));

function cleanUrl(u) {
    let x; try { x = new URL(String(u || '').trim()); } catch (_) { throw err(400, 'رابط المنتج غير صالح'); }
    if (x.protocol !== 'https:' || x.username || x.password || String(u).length > 700) throw err(400, 'لازم الرابط يكون https وبدون بيانات دخول');
    return x.toString();
}
async function isAdminUid(env, uid) {
    if ((env.ADMIN_UIDS || '').split(',').map(s => s.trim()).filter(Boolean).includes(uid)) return true;
    const u = await fsGet(env, `users/${uid}`).catch(() => null);
    return !!(u && u.role === 'admin');
}
async function requireMarketer(env, uid) {
    const user = await fsGet(env, `users/${uid}`).catch(() => null);
    if (!user || !['seller', 'admin'].includes(user.role)) throw err(403, 'سجّل كمسوّق الأول (ابدأ كمسوّق)');
    const trust = await fsGet(env, `trust/${uid}`).catch(() => null);
    if (trust && trust.sellerBlocked) throw err(403, 'حسابك موقوف مؤقتًا — تواصل مع الإدارة');
    return user;
}
const docName = (env, path) => `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`;
// One transform write with several increments (a doc may be written only once per commit).
function multiInc(env, path, incs, precondition) {
    const w = { transform: { document: docName(env, path), fieldTransforms: Object.entries(incs).map(([f, n]) => ({ fieldPath: f, increment: Number.isInteger(n) ? { integerValue: String(n) } : { doubleValue: n } })) } };
    if (precondition) w.currentDocument = precondition;
    return w;
}

// ── fee accounting ───────────────────────────────────────────────────────────
// Marks an order as counted and books its fee against the marketer. Idempotent + race-safe.
async function chargeOrder(env, cfg, orderId) {
    for (let attempt = 0; attempt < 3; attempt++) {
        const order = await fsGet(env, `affiliate_orders/${orderId}`);
        if (!order || order.counted) return 0;
        const acct = await fsGet(env, `marketer_accounts/${order.marketerId}`);
        const field = counterField(cfg), fee = computeOrderFee(cfg, acct ? acct[field] : 0);
        try {
            await fsCommit(env, [
                writeUpdate(env, `affiliate_orders/${orderId}`, { counted: true, feeAmount: fee, countedAt: new Date() }, { updateTime: order._updateTime }),
                multiInc(env, `marketer_accounts/${order.marketerId}`, { [field]: 1, owed: fee, totalFees: fee }, acct ? { updateTime: acct._updateTime } : { exists: false }),
                ...(fee > 0 ? [writeCreate(env, `marketer_ledger/${crypto.randomUUID()}`, { userId: order.marketerId, type: 'order_fee', amount: fee, orderId, productTitle: order.productTitle || '', createdAt: new Date() })] : []),
            ]);
            return fee;
        } catch (e) { if (attempt === 2) throw err(409, 'حصل تضارب في الحساب — جرّب تاني'); }
    }
    return 0;
}

// ── products ─────────────────────────────────────────────────────────────────
// ── public listing mirror (see affListingDoc in _shared/affiliate.js) ───────────────────────────
// Upsert services/{aff_<id>} from the affiliate product. Trust fields (rating, featured, ...) are only set when the
// doc is first created, so a later edit can't reset reviews or a feature the admin granted.
async function mirrorListing(env, id, p) {
    const sid = listingIdOf(id), cur = await fsGet(env, `services/${sid}`).catch(() => null), doc = affListingDoc(p, id);
    if (!cur) await fsCreate(env, 'services', { ...doc, rating: 0, reviewCount: 0, orderCount: 0, featured: false, sellerVerified: false, createdAt: p.createdAt || new Date(), updatedAt: new Date() }, sid);
    else await fsSet(env, `services/${sid}`, { ...doc, updatedAt: new Date() }, true);
    if (p.listingId !== sid) await fsSet(env, `affiliate_products/${id}`, { listingId: sid }, true);
    return sid;
}
// Hide / show the mirrored listing together with the product (toggle, admin block). Never creates a half doc.
async function setListingLive(env, p, live) {
    if (!p || !p.listingId) return;
    const cur = await fsGet(env, `services/${p.listingId}`).catch(() => null);
    if (cur) await fsSet(env, `services/${p.listingId}`, { active: !!live, status: live ? 'active' : 'inactive', updatedAt: new Date() }, true);
}
const eqStr = (field, v) => ({ fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: v } } });
// Re-publish existing link products (older ones were never mirrored). Marketer → own products; admin → all.
async function syncListings(body, env, auth, all) {
    const rows = await fsQuery(env, { from: [{ collectionId: 'affiliate_products' }], ...(all ? {} : { where: eqStr('marketerId', auth.uid) }), limit: all ? 500 : 200 });
    let n = 0;
    for (const p of rows) { try { await mirrorListing(env, p.id, p); n++; } catch (e) { console.warn('[affiliate] mirror failed', p.id, e.message); } }
    return { synced: n, total: rows.length };
}

async function saveProduct(body, env, auth) {
    const cfg = await getAffSettings(env);
    if (!cfg.AFF_ENABLED) throw err(403, 'منتجات التسويق متوقفة من إعدادات المنصة (AFF_ENABLED) — الأدمن يفعّلها من تبويب «التسويق بالعمولة» ← تشغيل النظام');
    const user = await requireMarketer(env, auth.uid);
    const acct = await fsGet(env, `marketer_accounts/${auth.uid}`);
    const st = accessStatus(cfg, acct);
    if (!st.ok) throw err(402, st.message);

    const title = clean(body.title, 120), description = clean(body.description, 2000), platformName = clean(body.platformName, 40);
    if (title.length < 3) throw err(400, 'اكتب عنوان للمنتج (٣ حروف على الأقل)');
    if (description.length < 10) throw err(400, 'اكتب وصف للمنتج (١٠ حروف على الأقل)');
    if (platformName.length < 2) throw err(400, 'اكتب اسم المنصة اللي بتسوّق لها');
    if (LEAK.test(title + ' ' + description + ' ' + platformName)) throw err(400, 'ممنوع وضع أرقام هاتف أو إيميل أو واتساب في بيانات المنتج');
    const category = CATEGORIES.includes(body.category) ? body.category : 'other';
    const price = body.price === '' || body.price == null ? 0 : r2(body.price);
    if (!(price >= 0 && price <= 1e7)) throw err(400, 'السعر غير صالح');
    const subCategory = /^[a-z0-9-]{1,30}$/.test(String(body.subCategory || '')) ? String(body.subCategory) : '';
    // editing: an empty link box means "keep the saved link" (the link is private, so the form can't show it)
    let url;
    const editId = safeId(body.id);
    if (editId && !String(body.externalUrl || '').trim()) {
        const old = await fsGet(env, `affiliate_products/${editId}/private/link`).catch(() => null);
        if (!old || !old.url) throw err(400, 'الصق رابط المنتج');
        url = old.url;
    } else url = cleanUrl(body.externalUrl);
    const trackParam = /^[A-Za-z0-9_]{1,20}$/.test(String(body.trackParam || '')) ? String(body.trackParam) : '';
    const list = [...new Set([body.image, ...(Array.isArray(body.images) ? body.images : [])].filter(isImg))].slice(0, 5);
    if (!list.length) throw err(400, 'ارفع صورة واحدة على الأقل');
    if (list.reduce((n, u) => n + u.length, 0) > 880000) throw err(400, 'حجم الصور كبير — قلل عدد الصور أو استخدم صور أصغر');
    const storeId = safeId(body.storeId) || auth.uid, store = await fsGet(env, `stores/${storeId}`);
    if (!store || store.ownerId !== auth.uid) throw err(400, 'اختار متجر من متاجرك (أنشئ متجرك الأول)');
    if (store.storeType && store.storeType !== 'affiliate') throw err(400, 'المتجر ده مش متجر تسويق بالعمولة — اختار متجر تسويق أو أنشئ واحد');

    const data = { title, description, category, subCategory, price, platformName, storeId, image: list[0], images: list, trackParam, updatedAt: new Date() };
    let id = safeId(body.id), full;
    if (id) {
        const cur = await fsGet(env, `affiliate_products/${id}`);
        if (!cur || cur.marketerId !== auth.uid) throw err(403, 'المنتج مش بتاعك');
        if (cur.blocked) throw err(403, 'المنتج ده موقوف من الإدارة');
        await fsSet(env, `affiliate_products/${id}`, data, true);
        full = { ...cur, ...data };
    } else {
        id = crypto.randomUUID();
        full = { ...data, marketerId: auth.uid, marketerName: user.name || user.displayName || '', active: true, blocked: false, clicks: 0, confirmedCount: 0, createdAt: new Date() };
        await fsCreate(env, 'affiliate_products', full, id);
    }
    await fsSet(env, `affiliate_products/${id}/private/link`, { url, updatedAt: new Date() });
    const listingId = await mirrorListing(env, id, full);   // published in products/services listings like a normal product
    return { id, listingId };
}
// ── link import: paste a product link → title / description / photos / price ─────────────────────
// Server-side (the browser can't read other sites: CORS + CSP). Marketer-only, https-only, manual redirect
// following with a host check on every hop (SSRF guard), small body/image caps. Works from the page's own
// <meta og:*>, JSON-LD "Product" and — for Amazon — its product markup. Sites that block bots (Amazon often does
// from datacenter IPs) return what we could read + `blocked: true`, and the form simply stays manual.
const PLATFORMS = [[/(^|\.)amazon\.|(^|\.)amzn\.|(^|\.)a\.co$|^link\.amazon$/i, 'أمازون'], [/(^|\.)noon\.com$/i, 'نون'], [/(^|\.)jumia\./i, 'جوميا'], [/(^|\.)aliexpress\./i, 'علي إكسبرس'], [/(^|\.)temu\.com$/i, 'تيمو'], [/(^|\.)shein\./i, 'شي إن'], [/(^|\.)ebay\./i, 'إيباي'], [/(^|\.)2b\.com\.eg$/i, '2B']];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const linkHits = new Map();   // best-effort per-isolate throttle (the endpoint is already marketer-only)
function hostOk(h) {
    h = String(h || '').toLowerCase();
    if (!h || !h.includes('.') || h.length > 120 || /^\[|:/.test(h)) return false;                 // no IPv6 literals / ports-in-host tricks
    if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/.test(h)) return false;
    const m = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    if (m) { const [a, b] = [+m[1], +m[2]]; if (a === 10 || a === 127 || a === 0 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return false; }
    return true;
}
const decodeEnt = t => String(t || '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e) => { e = e.toLowerCase(); if (e[0] === '#') { const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '; } return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[e] || ' '; });
const stripTags = t => decodeEnt(String(t || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
// Every hop of a request to a marketer-supplied address is checked (https + public host), redirects are followed by hand, and
// the body is read with a hard size cap — a huge or endless response can no longer exhaust the Worker's memory.
async function safeFetch(url, init, maxHops = 5) {
    let cur = url;
    for (let hop = 0; hop <= maxHops; hop++) {
        const u = new URL(cur);
        if (u.protocol !== 'https:' || !hostOk(u.hostname)) throw err(400, 'الرابط ده مش مسموح');
        const res = await fetch(u.toString(), { ...init, redirect: 'manual' });
        if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { cur = new URL(res.headers.get('location'), u).toString(); continue; }
        return { res, finalUrl: u.toString() };
    }
    throw err(400, 'الرابط بيحوّل كتير — جرّب الرابط الأصلي');
}
// → { bytes, truncated } ; reads at most `max` bytes
async function readCapped(res, max) {
    const len = Number(res.headers.get('content-length') || 0);
    if (!res.body) { const all = new Uint8Array(await res.arrayBuffer()); return { bytes: all.subarray(0, max), truncated: all.length > max }; }
    const reader = res.body.getReader(), chunks = []; let n = 0, truncated = len > max;
    while (n < max) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); n += value.length;
    }
    if (n >= max) { truncated = true; try { await reader.cancel(); } catch (_) { /* already closed */ } }
    const out = new Uint8Array(Math.min(n, max)); let off = 0;
    for (const c of chunks) { const take = c.subarray(0, Math.max(0, out.length - off)); out.set(take, off); off += take.length; if (off >= out.length) break; }
    return { bytes: out, truncated };
}
async function getText(url, env) {
    const { res, finalUrl } = await safeFetch(url, { headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'ar-EG,ar;q=0.9,en;q=0.8' }, signal: AbortSignal.timeout(8000) });
    const { bytes } = await readCapped(res, 3e6);
    return { status: res.status, finalUrl, html: new TextDecoder('utf-8').decode(bytes) };
}
function metas(html) {
    const out = {};
    for (const tag of html.match(/<meta\s[^>]*>/gi) || []) {
        const a = {}; tag.replace(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g, (_, k, __, v1, v2) => { a[k.toLowerCase()] = v1 !== undefined ? v1 : v2; return ''; });
        const key = (a.property || a.name || '').toLowerCase();
        if (key && a.content) (out[key] = out[key] || []).push(decodeEnt(a.content));
    }
    return out;
}
function jsonLdProduct(html) {
    const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi; let m;
    while ((m = re.exec(html))) {
        let j; try { j = JSON.parse(m[1].trim()); } catch (_) { continue; }
        const stack = Array.isArray(j) ? j.slice() : [j];
        while (stack.length) { const o = stack.shift(); if (!o || typeof o !== 'object') continue; if (Array.isArray(o['@graph'])) stack.push(...o['@graph']); const t = [].concat(o['@type'] || []); if (t.includes('Product')) return o; }
    }
    return null;
}
const toNum = v => { const n = parseFloat(String(v == null ? '' : v).replace(/[^\d.,]/g, '').replace(/,(\d{3})/g, '$1').replace(',', '.')); return n > 0 && n < 1e7 ? r2(n) : 0; };
function currencyOf(txt) { txt = String(txt || ''); if (/EGP|ج\.?\s?م|E£|جنيه/i.test(txt)) return 'EGP'; if (/SAR|ر\.?\s?س|﷼/i.test(txt)) return 'SAR'; if (/AED|د\.?\s?إ/i.test(txt)) return 'AED'; if (/\$|USD/i.test(txt)) return 'USD'; if (/€|EUR/i.test(txt)) return 'EUR'; return ''; }
const bigAmazonImg = u => u.replace(/\._[A-Za-z0-9_,%-]+_\.(jpe?g|png|webp)$/i, '._SL700_.$1');
function pageData(html, finalUrl) {
    const M = metas(html), host = new URL(finalUrl).hostname, isAmz = /amazon\./i.test(host);
    const ld = jsonLdProduct(html) || {};
    let title = stripTags((M['og:title'] || [])[0] || ld.name || (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
    let description = stripTags((M['og:description'] || M['description'] || [])[0] || ld.description || '');
    let imgs = [].concat((M['og:image'] || []), (M['twitter:image'] || []), ld.image ? [].concat(ld.image).map(i => typeof i === 'string' ? i : (i && i.url) || '') : []);
    let price = 0, currency = '';
    const off = Array.isArray(ld.offers) ? ld.offers[0] : ld.offers;
    if (off) { price = toNum(off.price || off.lowPrice); currency = String(off.priceCurrency || '').toUpperCase(); }
    if (!price && (M['product:price:amount'] || [])[0]) { price = toNum(M['product:price:amount'][0]); currency = String((M['product:price:currency'] || [])[0] || '').toUpperCase(); }
    if (isAmz) {
        const t = html.match(/<span[^>]*id=["']productTitle["'][^>]*>([\s\S]*?)<\/span>/i); if (t) title = stripTags(t[1]);
        const bl = (html.match(/id=["']feature-bullets["'][\s\S]*?<\/ul>/i) || [''])[0].match(/<li[\s\S]*?<\/li>/gi) || [];
        if (bl.length) description = bl.map(stripTags).filter(Boolean).join(' • ');
        const hi = []; let m; const re = /"hiRes"\s*:\s*"(https:[^"]+)"/g; while ((m = re.exec(html))) hi.push(m[1].replace(/\\\//g, '/'));
        const lm = html.match(/data-a-dynamic-image=["']([^"']+)["']/i); if (lm) { try { Object.keys(JSON.parse(decodeEnt(lm[1]))).forEach(u => hi.push(u)); } catch (_) {} }
        imgs = hi.concat(imgs);
        if (!price) { const pm = html.match(/<span class="a-offscreen">([^<]+)<\/span>/i); if (pm) { price = toNum(pm[1]); currency = currencyOf(pm[1]); } }
        title = title.replace(/^Amazon\.[a-z.]+\s*:\s*/i, '');
    }
    imgs = [...new Set(imgs.map(u => String(u || '').trim()).filter(u => /^https:\/\//i.test(u)).map(u => isAmz && /media-amazon|images-amazon/i.test(u) ? bigAmazonImg(u) : u))].slice(0, 8);
    return { title: clean(title, 120), description: clean(description, 2000), imgs, price, currency };
}
function toB64(buf) { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }
async function grabImages(urls) {
    const out = []; let total = 0;
    for (const u of urls) {
        if (out.length >= 5 || total > 700000) break;
        try {
            const { res } = await safeFetch(u, { headers: { 'User-Agent': UA, 'Accept': 'image/*' }, signal: AbortSignal.timeout(6000) }, 3);
            const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
            if (!res.ok || !/^image\/(jpeg|png|webp)$/.test(ct)) continue;
            const { bytes, truncated } = await readCapped(res, 330001);
            if (truncated || bytes.byteLength < 2000 || bytes.byteLength > 330000) continue;
            const d = `data:${ct};base64,${toB64(bytes)}`; if (total + d.length > 800000) continue;
            out.push(d); total += d.length;
        } catch (_) { /* skip this image */ }
    }
    return out;
}
async function fetchLink(body, env, auth) {
    await requireMarketer(env, auth.uid);
    const now = Date.now(), hits = (linkHits.get(auth.uid) || []).filter(t => now - t < 60000);
    if (hits.length >= 8) throw err(429, 'استنى دقيقة وجرّب تاني');
    hits.push(now); linkHits.set(auth.uid, hits);
    const url = cleanUrl(body.url);
    let page;
    try { page = await getText(url, env); } catch (e) { if (e.status) throw e; throw err(502, 'مقدرتش أفتح الرابط — كمّل البيانات يدوي'); }
    const host = new URL(page.finalUrl).hostname.replace(/^www\./, '');
    const platformName = (PLATFORMS.find(p => p[0].test(host)) || [0, host])[1];
    const d = pageData(page.html, page.finalUrl);
    const captcha = /api-services-support@amazon|Type the characters you see|captcha|robot check/i.test(page.html.slice(0, 60000)) && !d.title;
    const blocked = captcha || page.status >= 400 || (!d.title && !d.imgs.length);
    const images = blocked ? [] : await grabImages(d.imgs);
    // Only a price in EGP is shown as-is; other currencies would mislead Egyptian buyers → left empty for the marketer.
    const priceEgp = d.price && (!d.currency || d.currency === 'EGP') ? d.price : 0;
    return { found: { title: blocked ? '' : d.title, description: blocked ? '' : d.description, images, price: priceEgp, foreignPrice: d.price && !priceEgp ? { amount: d.price, currency: d.currency } : null, platformName, url: page.finalUrl }, blocked };
}
async function toggleProduct(body, env, auth) {
    const id = safeId(body.id), cur = id && await fsGet(env, `affiliate_products/${id}`);
    if (!cur || cur.marketerId !== auth.uid) throw err(403, 'المنتج مش بتاعك');
    if (cur.blocked) throw err(403, 'المنتج ده موقوف من الإدارة');
    await fsSet(env, `affiliate_products/${id}`, { active: !!body.active, updatedAt: new Date() }, true);
    await setListingLive(env, cur, !!body.active);
    return { id };
}

// ── tracked orders ───────────────────────────────────────────────────────────
async function trackOrder(body, env, auth) {
    const cfg = await getAffSettings(env);
    if (!cfg.AFF_ENABLED) throw err(403, 'الطلب غير متاح حالياً');
    const pid = safeId(body.productId), p = pid && await fsGet(env, `affiliate_products/${pid}`);
    if (!p || p.active === false || p.blocked) throw err(404, 'المنتج غير متاح');
    if (p.marketerId === auth.uid) throw err(400, 'مينفعش تطلب منتجك أنت');
    const store = await fsGet(env, `stores/${p.storeId}`);
    if (!store || store.status === 'paused') throw err(409, 'المتجر متوقف حالياً');
    const acct = await fsGet(env, `marketer_accounts/${p.marketerId}`), st = accessStatus(cfg, acct);
    if (!st.ok) throw err(409, 'المنتج غير متاح مؤقتاً من البائع');
    const link = await fsGet(env, `affiliate_products/${pid}/private/link`);
    if (!link || !link.url) throw err(409, 'رابط المنتج غير متاح');

    // The same buyer re-pressing "order" within 24h re-uses the open record (no double fee, no spam).
    const mine = await fsQuery(env, { from: [{ collectionId: 'affiliate_orders' }], where: { compositeFilter: { op: 'AND', filters: [
        { fieldFilter: { field: { fieldPath: 'buyerId' }, op: 'EQUAL', value: { stringValue: auth.uid } } },
        { fieldFilter: { field: { fieldPath: 'productId' }, op: 'EQUAL', value: { stringValue: pid } } }] } }, limit: 30 });
    let order = mine.find(o => o.status === 'clicked' && Date.now() - toMs(o.createdAt) < DAY);
    if (!order) {
        const id = crypto.randomUUID(), code = 'T' + id.replace(/-/g, '').slice(0, 9).toUpperCase();
        const buyer = await fsGet(env, `users/${auth.uid}`).catch(() => null);
        order = { id, productId: pid, productTitle: p.title, productImage: p.image, platformName: p.platformName, price: Number(p.price) || 0, marketerId: p.marketerId, storeId: p.storeId,
            buyerId: auth.uid, buyerName: (buyer && (buyer.name || buyer.displayName)) || '', trackingCode: code, status: 'clicked', counted: false, feeAmount: 0, createdAt: new Date() };
        await fsCreate(env, 'affiliate_orders', order, id);
        await fsCommit(env, [multiInc(env, `affiliate_products/${pid}`, { clicks: 1 })]).catch(() => {});
        if (acct && acct.clicksLimited) await fsCommit(env, [multiInc(env, `marketer_accounts/${p.marketerId}`, { clicksLeft: -1, clicksUsed: 1 })]).catch(() => {});
        if (cfg.AFF_COUNT_MODE === 'click') await chargeOrder(env, cfg, id);
        await notify(env, p.marketerId, '🛒 عميل جديد طلب منتجك', `"${p.title}" — كود التتبع ${code}`, { orderId: id });
    }
    let url = link.url;
    if (p.trackParam) { try { const u = new URL(url); u.searchParams.set(p.trackParam, order.trackingCode); url = u.toString(); } catch (_) {} }
    return { orderId: order.id, trackingCode: order.trackingCode, url };
}
async function loadMyOrder(env, auth, body, allowed) {
    const id = safeId(body.orderId), o = id && await fsGet(env, `affiliate_orders/${id}`);
    if (!o || o.marketerId !== auth.uid) throw err(403, 'الطلب ده مش بتاعك');
    if (!allowed.includes(o.status)) throw err(409, 'حالة الطلب لا تسمح بالإجراء ده');
    return o;
}
async function confirmOrder(body, env, auth) {
    const cfg = await getAffSettings(env), o = await loadMyOrder(env, auth, body, ['clicked']);
    await fsSet(env, `affiliate_orders/${o.id}`, { status: 'confirmed', confirmedAt: new Date() }, true);
    await fsCommit(env, [multiInc(env, `affiliate_products/${o.productId}`, { confirmedCount: 1 })]).catch(() => {});
    const fee = cfg.AFF_COUNT_MODE === 'confirmed' ? await chargeOrder(env, cfg, o.id) : 0;
    return { orderId: o.id, status: 'confirmed', fee };
}
async function cancelOrder(body, env, auth) {
    const o = await loadMyOrder(env, auth, body, ['clicked']);
    await fsSet(env, `affiliate_orders/${o.id}`, { status: 'cancelled', cancelledAt: new Date() }, true);   // fee (click mode) stays — the click was real
    return { orderId: o.id, status: 'cancelled' };
}

// ── admin moderation ─────────────────────────────────────────────────────────
async function adminBlockProduct(body, env) {
    const id = safeId(body.id), p = id && await fsGet(env, `affiliate_products/${id}`);
    if (!p) throw err(404, 'المنتج غير موجود');
    const blocked = !!body.blocked, reason = clean(body.reason, 200);
    if (blocked && reason.length < 3) throw err(400, 'اكتب سبب الحظر');
    await fsSet(env, `affiliate_products/${id}`, { blocked, blockReason: blocked ? reason : '', active: !blocked, updatedAt: new Date() }, true);   // block hides it; unblock shows it again right away
    await setListingLive(env, p, !blocked);
    await notify(env, p.marketerId, blocked ? '⛔ تم إيقاف أحد منتجاتك' : '✅ تم رفع الإيقاف عن منتجك', blocked ? `"${p.title}" — السبب: ${reason}` : `"${p.title}" — رجع ظاهر في متجرك.`);
    return { id, blocked };
}

// ── subscription ─────────────────────────────────────────────────────────────
async function applyMarketerPlan(env, uid, plan, days) {
    const acct = await fsGet(env, `marketer_accounts/${uid}`);
    const g = planGrant(acct, { days, clicks: plan.clicks });
    await fsSet(env, `marketer_accounts/${uid}`, { subscriptionUntil: g.subscriptionUntil, clicksLimited: g.clicksLimited, clicksLeft: g.clicksLeft, planId: plan.id || '', planName: plan.nameAr || plan.name || '', updatedAt: new Date() }, true);
    return g.subscriptionUntil;
}
async function customerOf(env, uid, auth) {
    const [u0, p0] = await Promise.all([fsGet(env, `users/${uid}`).catch(() => ({})), fsGet(env, `users/${uid}/private/contact`).catch(() => ({}))]);
    const user = u0 || {}, priv = p0 || {};
    const parts = String(user.name || 'Marketer N/A').trim().split(' ');
    return { firstName: parts[0], lastName: parts.slice(1).join(' ') || 'N/A', email: user.email || auth.email || '', phone: priv.phone || user.phone || '' };
}
async function buyPlan(body, env, auth) {
    const cfg = await getAffSettings(env);
    if (!cfg.AFF_ENABLED || !cfg.AFF_SUB_ENABLED) throw err(403, 'الاشتراكات غير مفعّلة حالياً');
    await requireMarketer(env, auth.uid);
    const planId = safeId(body.planId), plan = planId && await fsGet(env, `marketer_plans/${planId}`);
    if (!plan || plan.enabled === false) throw err(404, 'الباقة غير متاحة');
    const days = Math.max(1, Number(plan.days) || 0), price = Math.max(0, r2(plan.price) || 0);
    const clicks = Math.max(0, parseInt(plan.clicks, 10) || 0);
    if (price <= 0) {
        const acct0 = await fsGet(env, `marketer_accounts/${auth.uid}`).catch(() => null);
        if (freeClaimWait(acct0, { days }) > 0) throw err(409, 'الباقة المجانية بتتاخد مرة واحدة كل ' + days + ' يوم');
    }
    const subId = crypto.randomUUID();
    await fsCreate(env, 'marketer_subscriptions', { userId: auth.uid, planId, planName: plan.nameAr || '', days, clicks, price, status: price > 0 ? 'pending_payment' : 'active', createdAt: new Date() }, subId);
    if (price <= 0) {
        const until = await applyMarketerPlan(env, auth.uid, { id: planId, ...plan }, days);
        await fsSet(env, `marketer_accounts/${auth.uid}`, { lastFreeAt: new Date() }, true);
        await fsSet(env, `marketer_subscriptions/${subId}`, { paid: false, activatedAt: new Date(), endAt: until }, true);
        return { status: 'active', subscriptionUntil: until.toISOString() };
    }
    try {
        const inv = await createInvoice(env, { amount: price, itemName: `اشتراك مسوّق: ${plan.nameAr || planId} (${days} يوم)`, customer: await customerOf(env, auth.uid, auth), payLoad: { mktSubId: subId }, returnPath: 'my-store' });
        if (inv.simulated) { await activateMarketerPayment(env, { mktSubId: subId }, 'DEMO_' + subId); return { simulated: true, status: 'active' }; }
        return { subId, redirectUrl: inv.url };
    } catch (e) { await fsSet(env, `marketer_subscriptions/${subId}`, { status: 'cancelled' }, true); throw e; }
}

// ── dues (what the marketer owes us) ─────────────────────────────────────────
async function payDuesWallet(body, env, auth) {
    await requireMarketer(env, auth.uid);
    const acct = await fsGet(env, `marketer_accounts/${auth.uid}`), owed = r2(Number(acct && acct.owed) || 0);
    if (owed <= 0) throw err(400, 'مفيش مستحقات عليك');
    const wallet = await fsGet(env, `wallets/${auth.uid}`), bal = Number(wallet && wallet.balance) || 0;
    const want = body.amount ? r2(body.amount) : owed, amt = r2(Math.min(want, owed));
    if (!(amt > 0)) throw err(400, 'مبلغ غير صالح');
    if (!wallet || !wallet._updateTime || bal < amt) throw err(400, 'رصيد محفظتك غير كافٍ');
    try {
        await fsCommit(env, [
            writeIncrement(env, `wallets/${auth.uid}`, 'balance', -amt, { updateTime: wallet._updateTime }),
            multiInc(env, `marketer_accounts/${auth.uid}`, { owed: -amt, totalPaid: amt }, { updateTime: acct._updateTime }),
            writeCreate(env, `marketer_ledger/${crypto.randomUUID()}`, { userId: auth.uid, type: 'dues_payment', method: 'wallet', amount: -amt, createdAt: new Date() }),
        ]);
    } catch (e) { throw err(409, 'حصل تضارب في الحساب — جرّب تاني'); }
    return { paid: amt, owed: r2(owed - amt) };
}
async function payDuesInvoice(body, env, auth) {
    await requireMarketer(env, auth.uid);
    const acct = await fsGet(env, `marketer_accounts/${auth.uid}`), owed = r2(Number(acct && acct.owed) || 0);
    if (owed <= 0) throw err(400, 'مفيش مستحقات عليك');
    const amt = r2(Math.min(body.amount ? r2(body.amount) : owed, owed));
    if (!(amt >= 1)) throw err(400, 'أقل مبلغ للدفع 1 ج.م');
    const id = crypto.randomUUID();
    await fsCreate(env, 'marketer_dues_payments', { userId: auth.uid, amount: amt, status: 'pending_payment', createdAt: new Date() }, id);
    try {
        const inv = await createInvoice(env, { amount: amt, itemName: 'سداد مستحقات المنصة — برنامج المسوّقين', customer: await customerOf(env, auth.uid, auth), payLoad: { mktDuesId: id }, returnPath: 'my-store' });
        if (inv.simulated) { await activateMarketerPayment(env, { mktDuesId: id }, 'DEMO_' + id); return { simulated: true, paid: amt }; }
        return { duesId: id, redirectUrl: inv.url };
    } catch (e) { await fsSet(env, `marketer_dues_payments/${id}`, { status: 'cancelled' }, true); throw e; }
}

// Called by fawaterak-webhook.js after its signature check. Idempotent (status flips once).
export async function activateMarketerPayment(env, payLoad, invoiceId) {
    if (payLoad.mktSubId) {
        const sub = await fsGet(env, `marketer_subscriptions/${payLoad.mktSubId}`);
        if (!sub || sub.status !== 'pending_payment') return { skipped: true };
        // SECURITY: claim atomically (updateTime precondition) so a re-delivered/parallel webhook can't apply the plan twice
        try {
            await fsCommit(env, [writeUpdate(env, `marketer_subscriptions/${sub.id}`,
                { status: 'active', paid: true, paidAmount: Number(sub.price) || 0, invoiceId: String(invoiceId || ''), paidAt: new Date() }, { updateTime: sub._updateTime })]);
        } catch (_) { return { skipped: true, reason: 'concurrent' }; }
        let until;
        try { until = await applyMarketerPlan(env, sub.userId, { id: sub.planId, nameAr: sub.planName, clicks: sub.clicks }, sub.days); }
        catch (e) { await fsSet(env, `marketer_subscriptions/${sub.id}`, { status: 'pending_payment', paid: false }, true).catch(() => {}); throw e; }
        await fsSet(env, `marketer_subscriptions/${sub.id}`, { endAt: until, activatedAt: new Date() }, true);
        await notify(env, sub.userId, '✅ تم تفعيل اشتراك المسوّق', `اشتراكك ساري لحد ${until.toISOString().slice(0, 10)}.`);
        return { ok: true };
    }
    if (payLoad.mktDuesId) {
        const pay = await fsGet(env, `marketer_dues_payments/${payLoad.mktDuesId}`);
        if (!pay || pay.status !== 'pending_payment') return { skipped: true };
        const amt = r2(pay.amount);
        await fsCommit(env, [
            writeUpdate(env, `marketer_dues_payments/${pay.id}`, { status: 'paid', invoiceId: String(invoiceId || ''), paidAt: new Date() }, { updateTime: pay._updateTime }),
            multiInc(env, `marketer_accounts/${pay.userId}`, { owed: -amt, totalPaid: amt }),
            writeCreate(env, `marketer_ledger/${crypto.randomUUID()}`, { userId: pay.userId, type: 'dues_payment', method: 'invoice', amount: -amt, invoiceId: String(invoiceId || ''), createdAt: new Date() }),
        ]);
        await notify(env, pay.userId, '✅ تم سداد مستحقاتك', `تم خصم ${amt} ج.م من المستحقات.`);
        return { ok: true };
    }
    return { skipped: true };
}

export async function onRequest(context) {
    const { request, env } = context;
    const CORS = { 'Access-Control-Allow-Origin': env.ALLOWED_ORIGINS || '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Content-Type': 'application/json' };
    if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
    if (request.method !== 'POST') return json(405, CORS, { error: 'Method not allowed' });
    let body; try { body = await request.json(); } catch (_) { return json(400, CORS, { error: 'Invalid JSON' }); }
    const tok = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const auth = tok ? await verifyIdToken(tok, env) : null;
    if (!auth) return json(401, CORS, { error: 'يجب تسجيل الدخول' });
    const handlers = { saveProduct, fetchLink, toggleProduct, syncListings, trackOrder, confirmOrder, cancelOrder, buyPlan, payDuesWallet, payDuesInvoice };
    try {
        if (body.action === 'adminBlockProduct') {
            if (!(await isAdminUid(env, auth.uid))) return json(403, CORS, { error: 'للإدارة فقط' });
            return json(200, CORS, { success: true, ...(await adminBlockProduct(body, env)) });
        }
        if (body.action === 'adminSyncListings') {
            if (!(await isAdminUid(env, auth.uid))) return json(403, CORS, { error: 'للإدارة فقط' });
            return json(200, CORS, { success: true, ...(await syncListings(body, env, auth, true)) });
        }
        if (!handlers[body.action]) return json(400, CORS, { error: `Unknown action: ${body.action}` });
        return json(200, CORS, { success: true, ...(await handlers[body.action](body, env, auth)) });
    } catch (e) {
        if (!e.status) console.error(`[affiliate] ${body.action} failed:`, e.message);
        return json(e.status || 500, CORS, { error: safeError(e, 'Internal server error') });
    }
}
