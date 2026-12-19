// Stamps every local JS/CSS reference with a short hash of the file's CONTENT:  /js/stores.js?v=1a2b3c4d
//   node scripts/stamp-assets.mjs           rewrite the pages + sw.js
//   node scripts/stamp-assets.mjs --check   change nothing, exit 1 if a stamp is missing/stale (used by the tests)
// Why: the URL changes exactly when the file changes, so the service worker can serve it straight from its cache
// (no network round-trip per file on repeat visits) and can never serve an old file under a new name.
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';

const ROOT = new URL('..', import.meta.url).pathname;
const CHECK = process.argv.includes('--check');
const SKIP_DIRS = new Set(['.git', 'node_modules', 'docs', 'tests', 'dist', 'vendor', 'functions', 'scripts', 'cron-worker', '.github', '.claude']);

const walk = (dir, out = []) => {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) { if (!SKIP_DIRS.has(n)) walk(p, out); } else if (n.endsWith('.html')) out.push(p);
  }
  return out;
};
const hashOf = (rel) => createHash('sha1').update(readFileSync(join(ROOT, rel))).digest('hex').slice(0, 8);

const missing = [];
// (src|href|a quoted path in sw.js) → "/js/x.js" or "css/x.css", optional old query
const REF = /((?:src|href)=")(\/?(?:js|css)\/[^"?#]+\.(?:js|css))(\?[^"#]*)?(")/g;
const SW_REF = /(')(\/(?:js|css)\/[^'?]+\.(?:js|css))(\?[^']*)?(')/g;

const stampText = (text, re, where) => text.replace(re, (all, a, path, _q, z) => {
  const rel = path.replace(/^\//, '');
  if (!existsSync(join(ROOT, rel))) { missing.push(where + ' → ' + path); return all; }
  return a + path + '?v=' + hashOf(rel) + z;
});

let stale = 0, changed = 0;
const write = (file, next, prev) => { if (next === prev) return; stale++; if (!CHECK) { writeFileSync(file, next); changed++; } console.log((CHECK ? 'stale: ' : 'stamped: ') + relative(ROOT, file)); };

for (const f of walk(ROOT)) { const t = readFileSync(f, 'utf8'); write(f, stampText(t, REF, relative(ROOT, f)), t); }

// sw.js: stamp the precache list, then derive the cache name from its content (any asset change → new SW → fresh precache)
const swPath = join(ROOT, 'sw.js');
let sw = readFileSync(swPath, 'utf8');
let nextSw = stampText(sw, SW_REF, 'sw.js');
const NAME = /const LOCAL_CACHE = 'mall-local-[^']*';[^\n]*/;
const body = nextSw.replace(NAME, 'const LOCAL_CACHE = @@;');
nextSw = nextSw.replace(NAME, `const LOCAL_CACHE = 'mall-local-${createHash('sha1').update(body).digest('hex').slice(0, 8)}'; // set by scripts/stamp-assets.mjs — do not edit by hand`);
write(swPath, nextSw, sw);

if (missing.length) { console.error('Referenced files that do not exist:\n  ' + missing.join('\n  ')); process.exit(1); }
if (CHECK && stale) { console.error(`${stale} file(s) have stale asset stamps — run: node scripts/stamp-assets.mjs`); process.exit(1); }
console.log(CHECK ? 'asset stamps are up to date' : `done — ${changed} file(s) updated`);
