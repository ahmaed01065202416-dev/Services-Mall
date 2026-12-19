// Every local JS/CSS reference carries a hash of the file's content (scripts/stamp-assets.mjs). The service worker serves such
// URLs straight from cache, so a stale stamp would freeze an old file: this test makes forgetting impossible.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;

test('all page/sw asset stamps match the current file contents', () => {
  const r = spawnSync(process.execPath, ['scripts/stamp-assets.mjs', '--check'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, 'run:  node scripts/stamp-assets.mjs\n' + r.stdout + r.stderr);
});

const pages = [];
(function walk(d) { for (const n of readdirSync(join(root, d))) { const p = d ? d + '/' + n : n; if (statSync(join(root, p)).isDirectory()) { if (!['.git', 'node_modules', 'docs', 'tests', 'dist', 'vendor', 'functions'].includes(n)) walk(p); } else if (n.endsWith('.html')) pages.push(p); } })('');

test('no page loads fonts from Google (fonts are self-hosted in /css/fonts.css)', () => {
  for (const p of pages) assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(readFileSync(join(root, p), 'utf8')), p);
  const css = readFileSync(join(root, 'css/fonts.css'), 'utf8');
  assert.match(css, /font-family:'IBM Plex Sans Arabic'/);
  assert.ok(!/googleapis|gstatic/.test(readFileSync(join(root, 'js/design.js'), 'utf8')));
});

test('every font file named in fonts.css exists', () => {
  const css = readFileSync(join(root, 'css/fonts.css'), 'utf8');
  const urls = [...css.matchAll(/url\((\/vendor\/fonts\/[^)]+)\)/g)].map((m) => m[1]);
  assert.ok(urls.length >= 14);
  for (const u of urls) assert.ok(statSync(join(root, u)).size > 5000, u);
});
