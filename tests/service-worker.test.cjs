const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const workerSource = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
const CURRENT_CACHE = 'study-os-v3-alpha-1-9-1-icons2';

function workerHarness({ scope = 'https://study.example/', installFails = false, putFails = false } = {}) {
  const handlers = new Map();
  const stores = new Map();
  const actions = [];
  let online = true;
  let networkResponse = new Response('new app');
  const keyOf = key => typeof key === 'string' ? key : key.url;
  const cacheApi = name => ({
    async addAll(requests) {
      actions.push(['addAll', requests.map(request => ({ url: request.url, cache: request.cache }))]);
      if (installFails) throw new Error('install network failure');
      for (const request of requests) stores.get(name).set(keyOf(request), new Response('installed app'));
    },
    async match(key) { return stores.get(name).get(keyOf(key))?.clone(); },
    async put(key, response) {
      if (putFails) throw new Error('storage quota exceeded');
      stores.get(name).set(keyOf(key), response.clone());
      actions.push(['put', keyOf(key)]);
    }
  });
  const context = vm.createContext({
    URL, Request, Response, Set,
    console: { warn() {} },
    self: {
      registration: { scope },
      addEventListener(type, handler) { handlers.set(type, handler); },
      async skipWaiting() { actions.push(['skipWaiting']); },
      clients: { async claim() { actions.push(['claim']); } }
    },
    caches: {
      async open(name) { if (!stores.has(name)) stores.set(name, new Map()); return cacheApi(name); },
      async keys() { return [...stores.keys()]; },
      async delete(name) { actions.push(['delete', name]); return stores.delete(name); }
    },
    async fetch(request, options) {
      actions.push(['fetch', request.url, options]);
      if (!online) throw new Error('offline');
      return networkResponse.clone();
    }
  });
  vm.runInContext(workerSource, context, { filename: 'sw.js' });
  return {
    actions, stores,
    setOffline() { online = false; },
    setNetworkResponse(response) { networkResponse = response; },
    seed(name, url, text) {
      if (!stores.has(name)) stores.set(name, new Map());
      stores.get(name).set(url, new Response(text));
    },
    lifecycle(type) {
      let lifetime;
      handlers.get(type)({ waitUntil(promise) { lifetime = promise; } });
      assert.ok(lifetime, `${type} must extend event lifetime`);
      return lifetime;
    },
    request(url, { method = 'GET', mode = 'cors' } = {}) {
      let response;
      handlers.get('fetch')({ request: { url, method, mode }, respondWith(promise) { response = promise; } });
      return response;
    }
  };
}

test('install refreshes every core asset before skipWaiting', async () => {
  const worker = workerHarness();
  await worker.lifecycle('install');
  const requests = worker.actions[0][1];
  assert.equal(requests.length, 14);
  assert.ok(requests.some(request => request.url.endsWith('/config.js')));
  assert.ok(requests.every(request => request.cache === 'reload'));
  assert.ok(requests.some(request => request.url.endsWith('/checkins.js')));
  assert.ok(requests.some(request => request.url.endsWith('/repairs.js')));
  assert.ok(requests.some(request => request.url.endsWith('/words.js')));
  assert.ok(requests.some(request => request.url.endsWith('/math-input.js')));
  assert.ok(requests.some(request => request.url.endsWith('/word-assessment.js')));
  assert.ok(requests.some(request => request.url.endsWith('/school-schedule.js')));
  assert.equal(worker.actions.at(-1)[0], 'skipWaiting');
  assert.ok(worker.stores.has(CURRENT_CACHE));
});

test('failed install does not replace the working service worker', async () => {
  const worker = workerHarness({ installFails: true });
  await assert.rejects(worker.lifecycle('install'), /install network failure/);
  assert.ok(!worker.actions.some(action => action[0] === 'skipWaiting'));
});

test('activate removes only old app caches, then claims clients', async () => {
  const worker = workerHarness();
  worker.seed('study-os-v3-alpha-1-8', 'https://study.example/app.js', 'old');
  worker.seed('study-os-v3-alpha-1-8-1', 'https://study.example/styles.css', 'old detail UI');
  worker.seed('study-os-v3-alpha-1-8-1-detail-ui-1', 'https://study.example/styles.css', 'previous PR preview');
  worker.seed('study-os-v3-alpha-1-8-2', 'https://study.example/app.js', 'last released app');
  worker.seed('study-os-v3-alpha-1-9', 'https://study.example/app.js', 'first v1.9 preview');
  worker.seed('study-os-v3-alpha-1-9-word-ui', 'https://study.example/app.js', 'word-management preview');
  worker.seed('study-os-v3-alpha-1-9-math-tools', 'https://study.example/app.js', 'previous release');
  worker.seed('study-os-v3-alpha-1-9-1', 'https://study.example/icons/icon-192.png', 'previous icon');
  worker.seed(CURRENT_CACHE, 'https://study.example/app.js', 'current');
  worker.seed('other-app-assets', 'https://study.example/other.js', 'other');
  await worker.lifecycle('activate');
  assert.ok(!worker.stores.has('study-os-v3-alpha-1-8'));
  assert.ok(!worker.stores.has('study-os-v3-alpha-1-8-1'));
  assert.ok(!worker.stores.has('study-os-v3-alpha-1-8-1-detail-ui-1'));
  assert.ok(!worker.stores.has('study-os-v3-alpha-1-8-2'));
  assert.ok(!worker.stores.has('study-os-v3-alpha-1-9'));
  assert.ok(!worker.stores.has('study-os-v3-alpha-1-9-math-tools'));
  assert.ok(!worker.stores.has('study-os-v3-alpha-1-9-word-ui'));
  assert.ok(worker.stores.has(CURRENT_CACHE));
  assert.ok(!worker.stores.has('study-os-v3-alpha-1-9-1'));
  assert.ok(worker.stores.has('other-app-assets'));
  assert.equal(worker.actions.at(-1)[0], 'claim');
});

test('online core requests prefer fresh assets and update the offline copy', async () => {
  const worker = workerHarness();
  worker.seed(CURRENT_CACHE, 'https://study.example/app.js', 'old app');
  const response = await worker.request('https://study.example/app.js?v=1.9');
  assert.equal(await response.text(), 'new app');
  assert.equal(worker.actions.find(action => action[0] === 'fetch')[2].cache, 'no-cache');
  assert.equal(await worker.stores.get(CURRENT_CACHE).get('https://study.example/app.js').text(), 'new app');
  assert.ok(!worker.stores.get(CURRENT_CACHE).has('https://study.example/app.js?v=1.9'));
});

test('offline static assets use cached copies and navigation can fall back to index', async () => {
  const worker = workerHarness();
  worker.seed(CURRENT_CACHE, 'https://study.example/app.js', 'offline script');
  worker.seed(CURRENT_CACHE, 'https://study.example/index.html', '<main>offline app</main>');
  worker.setOffline();
  assert.equal(await (await worker.request('https://study.example/app.js')).text(), 'offline script');
  assert.equal(await (await worker.request('https://study.example/', { mode: 'navigate' })).text(), '<main>offline app</main>');
  await assert.rejects(worker.request('https://study.example/styles.css'), /offline/);
});

test('API, signed storage, CDN and non-GET requests bypass the worker', () => {
  const worker = workerHarness();
  for (const url of [
    'https://example.supabase.co/rest/v1/mistakes',
    'https://example.supabase.co/storage/v1/object/sign/questions/photo.png?token=secret',
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1',
    'https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-chtml.js',
    'https://study.example/api/mistakes',
    'https://study.example/storage/v1/object/sign/questions/photo.png?token=secret'
  ]) assert.equal(worker.request(url), undefined, url);
  assert.equal(worker.request('https://study.example/app.js', { method: 'POST' }), undefined);
  assert.equal(worker.actions.length, 0);
  assert.equal(worker.stores.size, 0);
});

test('HTTP errors and cache write failures do not poison successful offline copies', async () => {
  const worker = workerHarness();
  worker.seed(CURRENT_CACHE, 'https://study.example/app.js', 'working app');
  worker.setNetworkResponse(new Response('server error', { status: 503 }));
  assert.equal((await worker.request('https://study.example/app.js')).status, 503);
  assert.equal(await worker.stores.get(CURRENT_CACHE).get('https://study.example/app.js').text(), 'working app');
  const fullCache = workerHarness({ putFails: true });
  assert.equal(await (await fullCache.request('https://study.example/app.js')).text(), 'new app');
});

test('app shell allowlist and offline fallback respect a subdirectory deployment', async () => {
  const worker = workerHarness({ scope: 'https://study.example/study/' });
  await worker.lifecycle('install');
  assert.equal(worker.request('https://study.example/app.js'), undefined);
  worker.setOffline();
  assert.equal(await (await worker.request('https://study.example/study/app.js')).text(), 'installed app');
  worker.stores.get(CURRENT_CACHE).delete('https://study.example/study/');
  assert.equal(await (await worker.request('https://study.example/study/', { mode: 'navigate' })).text(), 'installed app');
});
