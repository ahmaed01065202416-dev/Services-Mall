/**
 * functions/api/services-list.js — Route: GET /api/services-list[?cursor=<ISO createdAt>]
 * ----------------------------------------------------------------------------
 * The public "services" listing, one page (12) at a time, newest first — the same query the browser used to run directly
 * against Firestore on every visit and on every "load more". Served through the edge cache, so the browse page costs a
 * handful of Firestore reads per Cloudflare location per few minutes instead of 12+ reads PER VISITOR.
 *
 *   {success:true, items:[…listing without embedded photos…], next:'<ISO createdAt of the last item>', hasMore:bool}
 *
 * Optional filters (applied HERE, so one request returns a full page of the right kind instead of the browser walking
 * page after page): ?type=product|service  &cat=<category>.  Digital products (category 'digital') have their own page
 * and are never part of this list. The scan reads Firestore in batches with the existing (active, createdAt) index, so
 * no new composite index is needed.
 *
 * The browser falls back to its own Firestore query if this endpoint is unavailable (js/services.js → loadServices).
 */
import { fsQueryStrict } from '../_shared/gcp.js';
import { edgeCached } from '../_shared/edge-cache.js';
import { shapeService } from './home-feed.js';
import { applyStoreIdentity } from '../_shared/store-identity.js';
import { isHiddenListing, hydrateListings, LIGHT_FIELDS, selectOf } from '../_shared/public-listings.js';

export const PAGE_SIZE = 12;
const BATCH = 48;       // docs read per Firestore query while filling a page
const MAX_SCAN = 6;     // at most 6 batches (288 docs) per request
const TYPES = new Set(['product', 'service']);
const CAT_RE = /^[a-z0-9_\-]{1,40}$/;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/;
const HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' };
const fail = (status, msg) => new Response(JSON.stringify({ success: false, error: msg }), { status, headers: { ...HEADERS, 'Cache-Control': 'no-store' } });

/** Pure (unit-testable): query docs → response body. createdAt becomes {seconds} (what the browser code reads). */
export function pageBody(docs) {
    const items = docs.map((d) => {
        const o = shapeService(d);
        const ms = Date.parse(typeof d.createdAt === 'string' ? d.createdAt : '');
        if (Number.isFinite(ms)) o.createdAt = { seconds: Math.floor(ms / 1000) }; else delete o.createdAt;
        return o;
    });
    const last = docs[docs.length - 1];
    return { items, next: last && typeof last.createdAt === 'string' ? last.createdAt : '', hasMore: docs.length >= PAGE_SIZE };
}

/** Pure (unit-testable): does a listing belong on the public browse page for this filter? */
export function matches(d, type, cat) {
    const c = String(d.category || '').trim();
    if (c === 'digital' || isHiddenListing(d)) return false;
    if (cat && c !== cat) return false;
    if (type && String(d.listingType || 'service').trim() !== type) return false;
    return true;
}

/** Pure (unit-testable): picks one page out of consecutive scanned batches. Returns { docs, next, hasMore, scanned }. */
export function fillPage(batches, type, cat) {
    const out = [];
    let scanned = 0, lastScanned = null, more = false, exhausted = false;
    for (let b = 0; b < batches.length; b++) {
        const docs = batches[b];
        for (let i = 0; i < docs.length; i++) {
            const d = docs[i];
            scanned++; lastScanned = d;
            if (!matches(d, type, cat)) continue;
            if (out.length >= PAGE_SIZE) { more = true; break; }
            out.push(d);
        }
        if (more) break;
        if (docs.length < BATCH) { exhausted = true; break; }
    }
    // Page not full and the scan budget ran out before the end of the collection: there may be more further down.
    if (!more && !exhausted) more = true;
    const anchor = out.length >= PAGE_SIZE || exhausted ? out[out.length - 1] : lastScanned;
    const next = anchor && typeof anchor.createdAt === 'string' ? anchor.createdAt : '';
    return { docs: out, next, hasMore: more && !!next, scanned };
}

async function handle(context) {
    const { request, env } = context;
    if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: { ...HEADERS, 'Access-Control-Allow-Methods': 'GET, OPTIONS' } });
    if (request.method !== 'GET') return fail(405, 'method not allowed');
    const sp = new URL(request.url).searchParams;
    const cursor = sp.get('cursor') || '';
    const type = sp.get('type') || '';
    const cat = sp.get('cat') || '';
    if (cursor && !ISO.test(cursor)) return fail(400, 'bad cursor');
    if (type && !TYPES.has(type)) return fail(400, 'bad type');
    if (cat && !CAT_RE.test(cat)) return fail(400, 'bad category');
    try {
        const batches = [];
        let cur = cursor;
        for (let i = 0; i < MAX_SCAN; i++) {
            const q = {
                from: [{ collectionId: 'services' }],
                where: { fieldFilter: { field: { fieldPath: 'active' }, op: 'EQUAL', value: { booleanValue: true } } },
                orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }],
                select: selectOf(LIGHT_FIELDS),   // scanning needs only the filter fields; the photos of 48-288 documents are never downloaded
                limit: BATCH,
            };
            if (cur) q.startAt = { values: [{ timestampValue: cur }], before: false };   // "start AFTER the cursor"
            const docs = await fsQueryStrict(env, q);
            batches.push(docs);
            const page = fillPage(batches, type, cat);
            if (page.docs.length >= PAGE_SIZE || docs.length < BATCH) break;
            const last = docs[docs.length - 1];
            if (!last || typeof last.createdAt !== 'string') break;
            cur = last.createdAt;
        }
        const page = fillPage(batches, type, cat);
        // Nothing was scanned on the FIRST page of an unfiltered request (e.g. the index is missing): never cached or trusted —
        // the browser then uses its own query. A filtered request with no matches is a legitimate, cacheable empty answer.
        if (!page.scanned && !cursor && !type && !cat) return fail(503, 'no listings');
        // Only the (at most PAGE_SIZE) listings of this page are read in full. One that vanished or stopped matching in between is dropped.
        const full = (await hydrateListings(env, page.docs)).filter((d) => matches(d, type, cat));
        const body = pageBody(full);
        body.items = await applyStoreIdentity(env, body.items);
        body.next = page.next; body.hasMore = page.hasMore;
        return new Response(JSON.stringify({ success: true, ...body }), { status: 200, headers: { ...HEADERS, 'Cache-Control': 'public, max-age=0, s-maxage=60' } });
    } catch (err) {
        console.error('[services-list]', err && err.message);
        return fail(500, 'listing unavailable');
    }
}

export const onRequest = (context) => edgeCached(context, { params: ['cursor', 'type', 'cat'], cap: 120, ttl: 120, swr: 180, limit: 60 }, () => handle(context));
