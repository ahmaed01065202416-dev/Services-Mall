// css/tailwind.css is a COMPILED file (npm run build:css). If someone adds a Tailwind class in js/ or index.html and forgets to rebuild,
// the class simply doesn't exist in the browser — "my edit doesn't show up". This test rebuilds into a temp file and fails if any
// class the sources use is missing from the committed css/tailwind.css. Skipped when the tailwind CLI isn't installed (npm install first).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const bin = path.join(root, 'node_modules', '.bin', 'tailwindcss');
const cls = (t) => new Set([...t.matchAll(/\.((?:\\.|[A-Za-z0-9_-])+)\s*[{,:>\s]/g)].map(m => m[1]));

test('css/tailwind.css contains every class the sources use', { skip: !fs.existsSync(bin) && 'tailwindcss CLI not installed' }, () => {
    const out = path.join(os.tmpdir(), 'tw-fresh-' + process.pid + '.css');
    const r = spawnSync(bin, ['-i', './css/tailwind-input.css', '-o', out, '--minify'], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const missing = [...cls(fs.readFileSync(out, 'utf8'))].filter(c => !cls(fs.readFileSync(path.join(root, 'css/tailwind.css'), 'utf8')).has(c));
    assert.deepEqual(missing, [], 'run `npm run build` — these classes are used but missing from css/tailwind.css: ' + missing.slice(0, 15).join(', '));
});
