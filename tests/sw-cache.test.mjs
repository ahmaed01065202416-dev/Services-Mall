// Service worker: content-stamped JS/CSS are cache-first; everything else keeps its old behaviour.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const ORIGIN = 'https://x.test';
const src = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const basic = (body) => { const r = new Response(body, { status: 200 }); Object.defineProperty(r, 'type', { value: 'basic' }); return r; };

function setup() {
  const stores = new Map(); const handlers = {}; let fetchCalls = []; let net = async (u) => basic('net:' + u);
  const abs = (k) => (typeof k === 'string' ? new URL(k, ORIGIN).href : k.url);
  const mk = (name) => { if (!stores.has(name)) stores.set(name, new Map()); const s = stores.get(name);
    return { async put(k, v) { s.set(abs(k), v); }, async match(k, o = {}) { let h = s.get(abs(k)); if (!h && o.ignoreSearch) { const b = abs(k).split('?')[0]; for (const [kk, v] of s) if (kk.split('?')[0] === b) h = v; } return h ? h.clone() : undefined; },
      async keys() { return [...s.keys()].map((url) => ({ url })); }, async delete(k) { return s.delete(k.url); } }; };
  const caches = { open: async (n) => mk(n), keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n),
    async match(k, o) { for (const n of stores.keys()) { const h = await mk(n).match(k, o); if (h) return h; } return undefined; } };
  class Req extends Request { constructor(u, i) { super(new URL(u, ORIGIN).href, i); } }
  const ctx = { self: { location: { origin: ORIGIN }, registration: { navigationPreload: { enable: async () => {} } }, clients: { claim: async () => {} }, skipWaiting() {}, addEventListener: (t, f) => { handlers[t] = f; } },
    console: { warn() {}, log() {} }, URL, Response, Headers, Promise, Request: Req, caches, setTimeout: (f, ms) => setTimeout(f, ms / 100), clearTimeout,
    fetch: async (r) => { const u = typeof r === 'string' ? r : r.url; fetchCalls.push(u); return net(u); } };
  vm.createContext(ctx); vm.runInContext(src, ctx);
  return { handlers, stores, calls: () => fetchCalls, setNet: (f) => { net = f; } };
}
async function fire(env, path) {
  const waits = []; let p;
  env.handlers.fetch({ request: { method: 'GET', url: ORIGIN + path, mode: 'no-cors', headers: new Headers() }, respondWith: (x) => { p = x; }, waitUntil: (x) => waits.push(x) });
  const res = p ? await p : null; await Promise.all(waits); return res;
}

test('stamped asset: first request hits the network once, every later one is served from cache', async () => {
  const env = setup(); const url = '/js/stores.js?v=0123abcd';
  assert.equal(await (await fire(env, url)).text(), 'net:' + ORIGIN + url);
  assert.equal(env.calls().length, 1);
  assert.equal(await (await fire(env, url)).text(), 'net:' + ORIGIN + url);
  assert.equal(await (await fire(env, url)).text(), 'net:' + ORIGIN + url);
  assert.equal(env.calls().length, 1, 'no network after the first time');
});

test('a changed file has a new stamp, so it is fetched fresh (never the old copy)', async () => {
  const env = setup();
  await fire(env, '/css/a.css?v=aaaaaaaa'); env.setNet(async () => basic('NEW'));
  assert.equal(await (await fire(env, '/css/a.css?v=bbbbbbbb')).text(), 'NEW');
  assert.equal(env.calls().length, 2);
});

test('assets without a content stamp keep the old network-first behaviour', async () => {
  const env = setup();
  await fire(env, '/js/x.js?v=1'); await fire(env, '/js/x.js?v=1'); await fire(env, '/img/logo.png');
  assert.equal(env.calls().length, 3, 'manual versions / plain files always ask the network');
});

test('offline: stamped file missing from cache falls back to an older copy, else a plain 503', async () => {
  const env = setup(); await fire(env, '/js/y.js?v=11111111');
  env.setNet(async () => { throw new Error('offline'); });
  assert.equal((await fire(env, '/js/y.js?v=22222222')).status, 200, 'older copy of the same file');
  assert.equal((await fire(env, '/js/never.js?v=33333333')).status, 503);
});

test('server functions and other origins are never touched', async () => {
  const env = setup(); let called = false;
  env.handlers.fetch({ request: { method: 'GET', url: ORIGIN + '/api/x?v=0123abcd', mode: 'no-cors', headers: new Headers() }, respondWith: () => { called = true; }, waitUntil() {} });
  assert.equal(called, false);
});

test('the asset cache survives releases (activate only deletes unknown caches)', () => {
  assert.match(src, /k !== LOCAL_CACHE && k !== ASSET_CACHE/);
});
