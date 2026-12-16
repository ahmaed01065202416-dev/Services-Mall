// node tests/content-policy.test.mjs — the policy page, the reasons catalog and the admin dialog must never disagree
import fs from 'node:fs';
import vm from 'node:vm';
import { REASONS, CODES } from '../functions/_shared/moderation.js';
import { apply } from '../scripts/build-content-policy.mjs';
let bad = 0;
const ok = (c, m) => { if (!c) { bad++; console.log('FAIL', m); } else console.log('ok  ', m); };
const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const page = rd('content-policy/index.html');

ok(apply(page) === page, 'policy page is up to date with the catalog (run: node scripts/build-content-policy.mjs)');
for (const c of CODES) ok(page.includes(`id="r-${c}"`), `anchor #r-${c}`);
for (const id of ['scope', 'prohibited', 'quality', 'restricted', 'enforcement', 'actions', 'notice', 'evidence', 'report', 'changes']) ok(page.includes(`id="${id}"`), `section #${id}`);
ok(/خلال ١٤ يومًا/.test(page) && /الرقم المرجعي/.test(page), 'appeal window and reference number are stated');
ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(page.replace(/<i class="[^"]*"><\/i>/g, '')), 'no emoji in the policy');
ok(!/paymob|instapay|فواتيرك|kashier/i.test(page), 'no company names');
ok(/\/content-policy\//.test(rd('terms/index.html')) && /رقم مرجعي/.test(rd('terms/index.html')), 'terms point to the policy and the notice/appeal');

// browser mirror (js/moderation.js) = server catalog
const ctx = { window: {}, document: {} }; ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(rd('js/moderation.js'), ctx);
const mirror = ctx.MOD_REASONS;
ok(Array.isArray(mirror) && mirror.length === CODES.length, 'client list has the same number of reasons');
for (const [code, sev, group, ar, en] of mirror) {
    const r = REASONS[code];
    ok(r && r.severity === sev && r.group === group && r.ar === ar && r.en === en, `client mirror matches server: ${code}`);
}
ok(typeof ctx.ModerationUI.open === 'function' && ctx.ModerationUI.isModerated({ moderation: { state: 'hidden' } }) && !ctx.ModerationUI.isModerated({ moderation: { state: 'restored' } }), 'ModerationUI.isModerated');
ok(/ModerationUI\.noticeFor|noticeFor/.test((rd('js/dashboard.js') + rd('admin-tools/admin-dashboard.js'))) && /ModerationUI\.open/.test((rd('js/dashboard.js') + rd('admin-tools/admin-dashboard.js'))), 'admin list + seller list use the moderation UI');
ok(/ModerationUI\.open/.test(rd('js/services.js')) && /content-policy/.test(rd('js/services.js')), 'listing card + detail + publish form wired');
ok(/moderation\.js\?v=/.test(rd('index.html')) && rd('index.html').indexOf('moderation.js') < rd('index.html').indexOf('js/dashboard.js'), 'script loaded before the dashboard');
process.exit(bad ? 1 : 0);
