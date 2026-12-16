// Internal docs / tooling must never be downloadable from the public site.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const routes = JSON.parse(rd('_routes.json')).include;

test('docs/ and dev folders are blocked by the middleware and routed through it', () => {
    const m = rd('functions/_middleware.js');
    for (const p of ['/docs/', '/.claude/', '/.github/', '/.desloppify/']) assert.ok(m.includes(`'${p}'`), p);
    for (const r of ['/docs/*', '/.claude/*', '/.github/*', '/eslint.config.mjs', '/.gitignore']) assert.ok(routes.includes(r), r);
});
test('the only markdown file left at the site root is README.md (which is blocked)', () => {
    const rootMd = fs.readdirSync(new URL('../', import.meta.url)).filter((f) => f.endsWith('.md'));
    assert.deepEqual(rootMd, ['README.md']);
    assert.ok(rd('functions/_middleware.js').includes("'/README.md'"));
});
test('the dist build leaves docs and tooling out', () => {
    const b = rd('scripts/build-dist.mjs');
    assert.ok(/docs\|\\\.claude\|\\\.github/.test(b) && b.includes('eslint.config.mjs'));
});
test('.gitignore covers secrets and build output', () => {
    const g = rd('.gitignore');
    for (const w of ['.env', '.dev.vars', 'node_modules/', 'dist/', '.wrangler/']) assert.ok(g.includes(w), w);
});
