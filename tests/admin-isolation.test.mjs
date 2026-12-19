// Admin tools are not in the public HTML/JS and are served only after the server verified an admin.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeTicket, checkTicket, FILES, onRequest } from '../functions/api/admin-tool.js';
const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('public HTML and scripts contain none of the admin tools or their wording', () => {
    const pub = ['index.html', 'blog/index.html', 'js/p/a69fd080.js', 'js/blog-engine.js'].map(rd).join('\n');
    for (const w of ['توليد مقال', 'بنك المواضيع', 'أدوات SEO', 'قائمة تدقيق', 'seo-checklist', 'tab-seo-btn', 'admin-tab-seo', 'يُنشر تلقائياً بالذكاء الاصطناعي', 'مقالات SEO يومية', 'مقال SEO جديد كل يوم', 'togglePublish'])
        assert.ok(!pub.includes(w), w);
    assert.ok(!rd('index.html').includes('js/seo-admin.js'));
    assert.ok(/id="page-admin"[^>]*><\/div>/.test(rd('index.html')));
    assert.ok(rd('admin-tools/blog-admin.html').includes('توليد مقال') && rd('admin-tools/admin-ai.js').includes('window.AdminAI'));
    assert.ok(rd('js/p/a69fd080.js').includes('/api/admin-tool'));
});
test('direct access to the tool files is blocked and the old public script path is gone', () => {
    const m = rd('functions/_middleware.js'); const r = JSON.parse(rd('_routes.json'));
    assert.ok(m.includes("'/admin-tools/'") && m.includes("'/js/seo-admin.js'"));
    assert.ok(r.include.includes('/admin-tools/*') && r.include.includes('/js/seo-admin.js'));
});
const env = { ADMIN_TOOL_SECRET: 's3cret' };
test('tickets: valid, expired, tampered, and no-secret all behave', async () => {
    const t = await makeTicket(env, 'u1', 1000);
    assert.equal(await checkTicket(env, t.ticket, 1000 + 1000), true);
    assert.equal(await checkTicket(env, t.ticket, 1000 + 3 * 60 * 1000), false);
    assert.equal(await checkTicket(env, t.ticket.slice(0, -2) + 'xx', 2000), false);
    assert.equal(await checkTicket({ ADMIN_TOOL_SECRET: 'other' }, t.ticket, 2000), false);
    assert.equal(await makeTicket({}, 'u1'), null);
});
test('endpoint: no ticket / unknown file / wrong method → denied', async () => {
    const mk = (u, method = 'GET', headers = {}) => ({ request: new Request('https://x.test' + u, { method, headers }), env: { ...env, ASSETS: { fetch: async () => new Response('x') } } });
    for (const c of [mk('/api/admin-tool?name=admin-ai.js'), mk('/api/admin-tool?name=../firestore.rules&ticket=x'), mk('/api/admin-tool', 'PUT'), mk('/api/admin-tool', 'POST')])
        assert.ok([403, 405].includes((await onRequest(c)).status));
    const t = await makeTicket(env, 'u1');
    const ok = await onRequest(mk('/api/admin-tool?name=admin-ai.js&ticket=' + encodeURIComponent(t.ticket)));
    assert.equal(ok.status, 200); assert.equal(ok.headers.get('Cache-Control'), 'private, no-store');
    assert.deepEqual(Object.keys(FILES).sort(), ['admin-ai.js', 'admin-dashboard.js', 'admin-users.js', 'blog-admin.html', 'seo-admin.js']);
});

test('the admin console is not in the public dashboard.js; it only loads through the verified admin loader', () => {
    const d = rd('js/dashboard.js'), a = rd('admin-tools/admin-dashboard.js');
    for (const w of ['async function adminTab', "adminTab_orders", 'adminDeleteOrderOrChat', 'AdminArchive = ', '_loadAdminStats(', 'cfg_legacy_escrow', 'order_archive']) assert.ok(!d.includes(w), w);
    for (const w of ['async function adminTab', 'cfg_legacy_escrow', 'AdminArchive']) assert.ok(a.includes(w), w);
    assert.ok(d.includes('window.AdminTools.ensureDashboard()') && rd('js/p/a69fd080.js').includes('ensureDashboard'));
});
