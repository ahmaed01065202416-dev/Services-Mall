// Checklist item 31 — test like a real visitor: a weak phone on a slow connection, not your own fast device.
//   node scripts/lighthouse-mobile.mjs [url]        (default: https://mall-services.pages.dev/)
// Lighthouse's default MOBILE profile already is that visitor: a mid/low-range phone (4× CPU slowdown) on a slow 4G link.
// Needs Chrome/Chromium installed on the machine running it; `npx` downloads Lighthouse itself on first use.
// Prints the numbers that matter and exits 1 when one of them misses the budget below (so it can run in CI after a deploy).
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';

const url = process.argv[2] || 'https://mall-services.pages.dev/';
const BUDGET = { 'largest-contentful-paint': 2500, 'total-blocking-time': 300, 'cumulative-layout-shift': 0.1, 'server-response-time': 600 };
mkdirSync('dist-reports', { recursive: true });
const out = 'dist-reports/lighthouse-mobile.json';
execFileSync('npx', ['--yes', 'lighthouse', url, '--only-categories=performance', '--form-factor=mobile', '--output=json', `--output-path=${out}`,
    '--chrome-flags=--headless=new --no-sandbox', '--quiet'], { stdio: 'inherit' });
const r = JSON.parse(readFileSync(out, 'utf8'));
let bad = 0;
console.log(`\nMobile (slow 4G, 4x CPU) — ${url}   performance score: ${Math.round(r.categories.performance.score * 100)}`);
for (const [id, max] of Object.entries(BUDGET)) {
    const a = r.audits[id]; if (!a) continue;
    const ok = a.numericValue <= max; if (!ok) bad++;
    console.log(`${ok ? 'OK  ' : 'SLOW'}  ${a.title.padEnd(34)} ${a.displayValue || a.numericValue}   (budget ${id === 'cumulative-layout-shift' ? max : max + ' ms'})`);
}
process.exit(bad ? 1 : 0);
