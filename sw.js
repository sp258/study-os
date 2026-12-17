const CACHE_PREFIX = 'study-os-';
const CACHE = `${CACHE_PREFIX}v3-alpha-1-9-1-icons2`;
const CORE = ['./', './index.html', './config.js', './styles.css', './app.js', './checkins.js', './repairs.js', './words.js', './math-input.js', './word-assessment.js', './school-schedule.js', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'];
const SCOPE = new URL(self.registration.scope);
const CORE_URLS = CORE.map(path => new URL(path, SCOPE).href);
const CORE_PATHS = new Set(CORE_URLS.map(url => new URL(url).pathname));
const INDEX_URL = new URL('./index.html', SCOPE).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Bypass the browser HTTP cache when preparing a new app version.
    await cache.addAll(CORE_URLS.map(url => new Request(url, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function networkFirst(request, cacheKey, isNavigation) {
  const cache = await caches.open(CACHE);
  try {
    // Revalidate static files on every online visit; cached files are for offline use.
    const response = await fetch(request, { cache: 'no-cache' });
    if (response.ok && (response.type === 'basic' || response.type === 'default')) {
      // Cache writes must not turn a successful request into an offline response.
      try { await cache.put(cacheKey, response.clone()); } catch (error) { console.warn('Offline cache update failed', error); }
    }
    return response;
  } catch (error) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
    if (isNavigation) {
      const index = await cache.match(INDEX_URL);
      if (index) return index;
    }
    // Never return HTML in place of a missing script, stylesheet, or image.
    throw error;
  }
}

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  // Only our own fixed app shell is cached. Supabase, signed storage URLs,
  // CDN libraries and any same-origin API routes use the network directly.
  if (url.origin !== SCOPE.origin || !CORE_PATHS.has(url.pathname)) return;
  const cacheKey = new URL(url.pathname, SCOPE.origin).href;
  event.respondWith(networkFirst(event.request, cacheKey, event.request.mode === 'navigate'));
});
