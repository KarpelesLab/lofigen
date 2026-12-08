// lofigen service worker (template). The build (vite.config.ts) fills in the
// version and the precache list of hashed assets, and writes it to dist/sw.js.
//
// Strategy: everything the app needs is precached on install, then served
// cache-first, so the radio works offline after the first visit. A new build
// changes this file; the browser installs it in the background, it takes over
// right away (skipWaiting) and the next page load runs the new version.
/* global self, caches, fetch, URL, Request */
const VERSION = '__VERSION__'
const PRECACHE = __PRECACHE__
const CACHE = `lofigen-${VERSION}`
const INDEX = new URL('index.html', self.registration.scope).href

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((u) => new Request(new URL(u, self.registration.scope), { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('lofigen-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  if (req.mode === 'navigate' && (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html'))) {
    // app shell: the cached index.html (whatever the query), network as fallback
    event.respondWith(caches.match(INDEX).then((hit) => hit || fetch(req)))
    return
  }
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          // runtime-cache anything else same-origin (e.g. files added after this build)
          if (res.ok && res.type === 'basic') {
            const copy = res.clone()
            caches.open(CACHE).then((c) => c.put(req, copy))
          }
          return res
        }),
    ),
  )
})
