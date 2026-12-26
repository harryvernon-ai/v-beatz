// Only the player shell belongs in Cache Storage. Local audio stays in IndexedDB.
const scope = self.registration.scope;
const prefix = 'vbeatz:' + encodeURIComponent(scope) + ':v';
const cacheName = prefix + '10';
const home = new URL('./', scope).href;
const index = new URL('index.html', scope).href;
const assets = ['manifest.json', 'v-beatz-192.png', 'v-beatz-512.png'].map(file => new URL(file, scope).href);

function shellKey(url) {
  const u = new URL(url);
  u.search = '';
  u.hash = '';
  if (u.href === index || u.href === home) return index;
  return assets.includes(u.href) ? u.href : null;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.add(new Request(index, {cache: 'reload'}));
    // A missing icon should not stop playback offline.
    await Promise.allSettled(assets.map(url => cache.add(new Request(url, {cache: 'reload'}))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName)
      .map(name => caches.delete(name)));
    // v2 used one cache across all installations on this origin.
    if (names.includes('vbeatz-v2')) {
      const old = await caches.open('vbeatz-v2');
      const keys = await old.keys();
      await Promise.all(keys.filter(req => shellKey(req.url) || ['icon-192.png','icon-512.png'].some(oldIcon => req.url === new URL(oldIcon,scope).href)).map(req => old.delete(req)));
      if (!(await old.keys()).length) await caches.delete('vbeatz-v2');
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const key = shellKey(request.url);
  if (!key || (key === index && request.mode !== 'navigate')) return;

  // Open instantly from the saved copy, then refresh it in the background. Waiting for the
  // network first left the app stuck on a weak signal (the Tube) instead of opening offline.
  const update = (async () => {
    try {
      const response = await fetch(request, {cache: 'no-cache'});
      // Never store URL parameters, partial downloads or redirected pages.
      if (response.status === 200 && !response.redirected && !new URL(request.url).search &&
          !/no-store/i.test(response.headers.get('cache-control') || '')) {
        const cache = await caches.open(cacheName);
        await cache.put(key, response.clone());
      }
      return response;
    } catch {
      return null;
    }
  })();
  event.waitUntil(update.catch(() => {}));
  event.respondWith((async () => {
    const cached = await caches.match(key, {cacheName});
    if (cached) return cached;
    // Nothing saved yet (first visit): wait for the network, but not forever.
    const timeout = new Promise(resolve => setTimeout(() => resolve(null), 8000));
    return (await Promise.race([update, timeout])) || Response.error();
  })());
});
