// محاكي خفيف لـ Firestore REST + Identity Toolkit + بوابة الدفع (Pay-me) عن طريق global fetch. للاختبارات فقط.
const BASE = 'https://firestore.googleapis.com/v1/projects/p/databases/(default)/documents';
const val = v => Array.isArray(v) ? { arrayValue: { values: v.map(val) } } : (v && typeof v === 'object' && !(v instanceof Date)) ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, val(x)])) } } : v === null || v === undefined ? { nullValue: null } : v instanceof Date ? { timestampValue: v.toISOString() } : typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { booleanValue: v } : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : { stringValue: String(v) };
const raw = v => 'mapValue' in v ? Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, raw(x)])) : 'arrayValue' in v ? (v.arrayValue.values || []).map(raw) : 'integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? v.doubleValue : 'stringValue' in v ? v.stringValue : 'booleanValue' in v ? v.booleanValue : 'timestampValue' in v ? v.timestampValue : null;

export async function installFake(payme) {
    const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign']);
    const pem = '-----BEGIN PRIVATE KEY-----\n' + Buffer.from(await crypto.subtle.exportKey('pkcs8', kp.privateKey)).toString('base64') + '\n-----END PRIVATE KEY-----';
    const docs = new Map(); let tick = 0;
    const stamp = () => new Date(Date.UTC(2030, 0, 1) + (++tick) * 1000).toISOString();
    const hooks = { beforeCommit: null, paymeCalls: [], external: null };   // external(url, init): answers fetches to any other host (e.g. the payment gateway)
    const fsdoc = path => { const d = docs.get(path); return d ? { name: `projects/p/databases/(default)/documents/${path}`, fields: d.fields, updateTime: d.t } : null; };
    const env = { FIREBASE_PROJECT_ID: 'p', FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'sa@x', private_key: pem }), PAYME_URL: 'https://pay.example', PAYME_API_KEY: 'KEY', PAYME_CALLBACK_SECRET: 'cbsec', SITE_URL: 'https://mall.example', ADMIN_UIDS: 'admin1' };
    const js = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    const matches = (d, f) => {
        if (!f) return true;
        if (f.compositeFilter) return f.compositeFilter.filters.every(x => matches(d, x));
        const ff = f.fieldFilter, cur = d.fields[ff.field.fieldPath]; const want = raw(ff.value), have = cur ? raw(cur) : undefined;
        if (ff.op === 'EQUAL') return have === want;
        if (ff.op === 'IN') return (ff.value.arrayValue.values || []).map(raw).includes(have);
        if (ff.op === 'GREATER_THAN') return Number(have) > Number(want);
        if (ff.op === 'GREATER_THAN_OR_EQUAL') return have !== undefined && String(have) >= String(want);
        if (ff.op === 'LESS_THAN_OR_EQUAL') return have !== undefined && String(have) <= String(want);
        return false;
    };
    const applyWrite = (w, pre) => {
        if (w.update) {
            const path = w.update.name.split('/documents/')[1]; const cur = docs.get(path);
            let fields = { ...(cur ? cur.fields : {}) };
            const mask = w.updateMask && w.updateMask.fieldPaths;
            if (mask) { for (const k of mask) { if (k in (w.update.fields || {})) fields[k] = w.update.fields[k]; else delete fields[k]; } } else fields = { ...(w.update.fields || {}) };
            for (const t of w.updateTransforms || []) { const c = fields[t.fieldPath] ? raw(fields[t.fieldPath]) : 0; fields[t.fieldPath] = val(c + raw(t.increment)); }
            docs.set(path, { fields, t: stamp() });
        } else if (w.transform) {
            const path = w.transform.document.split('/documents/')[1]; const cur = docs.get(path) || { fields: {} };
            const fields = { ...cur.fields };
            for (const t of w.transform.fieldTransforms) { const c = fields[t.fieldPath] ? raw(fields[t.fieldPath]) : 0; fields[t.fieldPath] = val(c + raw(t.increment)); }
            docs.set(path, { fields, t: stamp() });
        }
    };
    globalThis.fetch = async (url, init = {}) => {
        url = String(url); const method = (init.method || 'GET').toUpperCase(); let body = null; try { body = init.body ? JSON.parse(init.body) : null; } catch (e) { body = null; }
        if (url.startsWith('https://oauth2.googleapis.com/token')) return js({ access_token: 'T', expires_in: 3600 });
        if (url.startsWith('https://identitytoolkit.googleapis.com/')) { const t = body.idToken || ''; return js(t.startsWith('tok_') ? { users: [{ localId: t.slice(4), email: t.slice(4) + '@x', emailVerified: true }] } : {}); }
        if (url.startsWith('https://pay.example')) { hooks.paymeCalls.push({ url, method, body, headers: init.headers }); return payme(url, method, body, init.headers || {}); }
        if (!url.startsWith(BASE) && hooks.external) return hooks.external(url, init);
        if (!url.startsWith(BASE)) throw new Error('unexpected fetch ' + url);
        const rest = url.slice(BASE.length);
        if (rest === ':commit') {
            if (hooks.beforeCommit) { const h = hooks.beforeCommit; hooks.beforeCommit = null; h(); }
            for (const w of body.writes) {                       // all-or-nothing: check preconditions first
                if (!w.update && !w.transform) continue;
                const path = (w.update ? w.update.name : w.transform.document).split('/documents/')[1]; const cur = docs.get(path); const c = w.currentDocument;
                if (c && c.exists === false && cur) return js({ error: { message: 'already exists', status: 'ALREADY_EXISTS' } }, 409);
                if (c && c.updateTime && (!cur || cur.t !== c.updateTime)) return js({ error: { message: 'precondition failed', status: 'FAILED_PRECONDITION' } }, 400);
            }
            body.writes.forEach(w => applyWrite(w)); return js({ writeResults: [] });
        }
        if (rest === ':runAggregationQuery') {                      // COUNT / SUM / AVG over the same filters as :runQuery
            const sq = body.structuredAggregationQuery, q = sq.structuredQuery, col = q.from[0].collectionId, hit = [];
            for (const [p, d] of docs) if (p.split('/').length === 2 && p.startsWith(col + '/') && matches(d, q.where)) hit.push(d);
            const aggregateFields = {};
            for (const a of sq.aggregations) {
                if (a.count) aggregateFields[a.alias] = { integerValue: String(hit.length) };
                else if (a.sum) { const t = hit.reduce((n, d) => n + (d.fields[a.sum.field.fieldPath] ? Number(raw(d.fields[a.sum.field.fieldPath])) : 0), 0); aggregateFields[a.alias] = { doubleValue: t }; }
            }
            return js([{ result: { aggregateFields } }]);
        }
        if (rest === ':batchGet') {                                  // several documents in one request
            return js(body.documents.map((name) => { const d = fsdoc(name.split('/documents/')[1]); return d ? { found: d } : { missing: name }; }));
        }
        if (rest === ':runQuery') {
            const q = body.structuredQuery, col = q.from[0].collectionId, out = [];
            // `select` is honoured like the real API: only the named fields come back — so a test notices code that reads a field it did not ask for
            const sel = q.select && q.select.fields ? q.select.fields.map((f) => f.fieldPath) : null;
            const project = (doc) => sel ? { ...doc, fields: Object.fromEntries(Object.entries(doc.fields || {}).filter(([k]) => sel.includes(k))) } : doc;
            for (const [p, d] of docs) if (p.split('/').length === 2 && p.startsWith(col + '/') && matches(d, q.where)) out.push({ document: project(fsdoc(p)) });
            return js(out.slice(0, q.limit || 100).concat(out.length ? [] : [{ readTime: 'x' }]));
        }
        const [pathPart, qs] = rest.slice(1).split('?'); const path = decodeURIComponent(pathPart);
        if (method === 'GET') { const d = fsdoc(path); return d ? js(d) : js({ error: { status: 'NOT_FOUND' } }, 404); }
        if (method === 'POST') {                                   // create in collection
            const id = new URLSearchParams(qs || '').get('documentId') || ('auto' + (++tick)); const p = path + '/' + id;
            if (docs.has(p)) return js({ error: { message: 'already exists' } }, 409);
            docs.set(p, { fields: body.fields || {}, t: stamp() }); return js(fsdoc(p));
        }
        if (method === 'PATCH') {
            const masks = new URLSearchParams(qs || '').getAll('updateMask.fieldPaths'); const cur = docs.get(path); let fields = { ...(cur ? cur.fields : {}) };
            if (masks.length) { for (const k of masks) { if (k in (body.fields || {})) fields[k] = body.fields[k]; else delete fields[k]; } } else fields = body.fields || {};
            docs.set(path, { fields, t: stamp() }); return js(fsdoc(path));
        }
        if (method === 'DELETE') { docs.delete(path); return js({}); }
        throw new Error('unhandled ' + method + ' ' + url);
    };
    const get = path => { const d = docs.get(path); if (!d) return null; const o = {}; for (const [k, v] of Object.entries(d.fields)) o[k] = raw(v); return o; };
    const seed = (path, o) => docs.set(path, { fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, val(v)])), t: stamp() });
    const bump = (path, field, n) => { const d = docs.get(path); d.fields[field] = val((raw(d.fields[field]) || 0) + n); d.t = stamp(); };
    return { env, docs, get, seed, bump, hooks, count: col => [...docs.keys()].filter(p => p.startsWith(col + '/')).length };
}
