/**
 * functions/_shared/escrow-flag.js — the Escrow switch (settings/platform.escrow_enabled), server side.
 *
 *   • DEFAULT IS OFF. Escrow is on only when the admin saved `escrow_enabled: true` (the old `LEGACY_ESCROW_ENABLED` key is
 *     honoured only while `escrow_enabled` has never been written, so an existing deployment keeps its current behaviour).
 *   • Every public HTML page passes through transformEscrow(): with Escrow OFF the elements marked `if-escrow` are REMOVED from
 *     the HTML that is sent (not hidden with CSS), `if-no-escrow` elements stay (their marker class is dropped), comments that mention it are dropped. With Escrow ON the `if-no-escrow` elements are removed instead.
 *   • A failed read of the setting means OFF (the honest default), never "show escrow".
 */
import { fsGet } from './gcp.js';

/** Pure: the platform settings document → boolean. */
export function escrowFromSettings(doc) {
    if (!doc) return false;
    if (typeof doc.escrow_enabled === 'boolean') return doc.escrow_enabled;
    return doc.LEGACY_ESCROW_ENABLED === true;
}

/** Pure: the admin's site-wide home design (settings/platform.SITE_DESIGN) → 'navy' | 'mint' | 'v4' | '' (unknown/unset). */
export function designFromSettings(doc) {
    const v = doc && doc.SITE_DESIGN;
    return v === 'navy' || v === 'mint' || v === 'v4' ? v : '';
}

let _memo = { v: false, d: '', t: 0 };
const TTL_MS = 20 * 1000;
let _inflight = null;   // the middleware starts this read BEFORE the page renders, so the page never waits for it afterwards
export async function isEscrowOn(env, now = Date.now()) {
    if (now - _memo.t < TTL_MS) return _memo.v;
    if (!_inflight) {
        _inflight = (async () => {
            try {
                const doc = await fsGet(env, 'settings/platform');
                _memo = { v: escrowFromSettings(doc), d: designFromSettings(doc), t: now };
            } catch (e) {
                console.error('[escrow-flag]', e && e.message);
                _memo = { v: _memo.t ? _memo.v : false, d: _memo.d, t: now - TTL_MS + 5000 };   // retry in 5s, keep the last known value (OFF if none)
            }
            return _memo.v;
        })().finally(() => { _inflight = null; });
    }
    return _inflight;
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const TOKEN = /<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/?([a-zA-Z][a-zA-Z0-9-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*>/g;
const hasClass = (tag, cls) => { const m = /\sclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag); return !!m && (m[1] || m[2] || '').split(/\s+/).includes(cls); };

/** Remove every element whose class list contains `cls` (the whole subtree). Pure string work: runs the same in Workers and Node. */
export function removeByClass(html, cls) {
    let out = '', last = 0, m;
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(html))) {
        const tok = m[0];
        if (tok.startsWith('<!--') || m[1] || tok.startsWith('</')) continue;
        if (!hasClass(tok, cls)) continue;
        const name = m[2].toLowerCase();
        const start = m.index;
        let end = start + tok.length;
        if (!VOID.has(name) && !/\/\s*>$/.test(tok)) {
            let depth = 1, n;
            while ((n = TOKEN.exec(html))) {
                const t2 = n[0];
                if (t2.startsWith('<!--') || n[1]) continue;
                if ((n[2] || '').toLowerCase() !== name) continue;
                if (t2.startsWith('</')) { if (--depth === 0) { end = n.index + t2.length; break; } }
                else if (!/\/\s*>$/.test(t2) && !VOID.has(name)) depth++;
            }
            if (depth !== 0) end = html.length;   // unbalanced markup: drop to the end rather than leak the escrow text
        }
        out += html.slice(last, start); last = end; TOKEN.lastIndex = end;
    }
    return out + html.slice(last);
}

/** Drop a marker class from the elements that stay (so the word does not appear in the sent HTML). */
function dropClass(html, cls) {
    return html.replace(/(<[a-zA-Z][^>]*?\sclass\s*=\s*)(["'])([^"']*)\2/g, (all, pre, q, val) => {
        const parts = val.split(/\s+/).filter(Boolean);
        if (!parts.includes(cls)) return all;
        const rest = parts.filter((c) => c !== cls).join(' ');
        return rest ? `${pre}${q}${rest}${q}` : pre.replace(/\sclass\s*=\s*$/, '');
    });
}

export function transformEscrow(html, on) {
    let h = String(html);
    if (on) {
        h = removeByClass(h, 'if-no-escrow');
        h = dropClass(h, 'if-escrow');
        h = h.replace(/(<html\b[^>]*\sclass\s*=\s*["'])([^"']*)(["'])/i, (a, p, v, q) => p + v.split(/\s+/).filter((c) => c && c !== 'trust-off').join(' ') + q);
        return h;
    }
    h = removeByClass(h, 'if-escrow');
    h = dropClass(h, 'if-no-escrow');
    h = h.replace(/<!--(?:(?!-->)[\s\S])*escrow(?:(?!-->)[\s\S])*-->/gi, '');
    if (!/<html\b[^>]*class\s*=\s*["'][^"']*\btrust-off\b/i.test(h)) {
        h = /<html\b[^>]*\sclass\s*=/i.test(h) ? h.replace(/(<html\b[^>]*\sclass\s*=\s*["'])/i, '$1trust-off ') : h.replace(/<html\b/i, '<html class="trust-off"');
    }
    return h;
}

/**
 * Pure. Puts the admin's design on <html data-design="…"> in the SENT HTML. Without this a first-time visitor always first painted the default
 * design and only switched to the real one after the browser had loaded Firebase and read settings/platform — on a phone that moved the
 * page's largest element (the hero) from ~1.5 s to ~10 s in PageSpeed. Only the first <html> tag, only when it has no data-design yet.
 */
export function injectDesign(html, design) {
    if (design !== 'navy' && design !== 'mint' && design !== 'v4') return html;
    return String(html).replace(/<html\b[^>]*>/i, (tag) => (/\sdata-design\s*=/i.test(tag) ? tag : tag.replace(/^<html\b/i, `<html data-design="${design}"`)));
}

/** Applies the switch to an HTML response (anything else is returned untouched). */
export async function escrowResponse(request, env, res) {
    if (!res || request.method !== 'GET' && request.method !== 'HEAD') return res;
    if (res.status !== 200 || !/text\/html/i.test(res.headers.get('Content-Type') || '')) return res;
    const on = await isEscrowOn(env);
    let body = transformEscrow(await res.text(), on);
    // the home page is the one place where the design switches after load (see js/design.js) → ship the right one from the start
    const path = new URL(request.url).pathname;
    if (path === '/' || path === '/index.html') body = injectDesign(body, _memo.d);
    const h = new Headers(res.headers);
    h.delete('Content-Length'); h.delete('ETag');
    const cc = h.get('Cache-Control') || '';
    if (!/no-store|private/i.test(cc)) h.set('Cache-Control', 'public, max-age=0, s-maxage=30, must-revalidate');   // the admin's switch shows within seconds, no redeploy
    h.set('X-Escrow', on ? 'on' : 'off');
    return new Response(request.method === 'HEAD' ? null : body, { status: res.status, headers: h });
}
