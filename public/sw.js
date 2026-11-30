/* ETABS Web — BS 8110 · offline-first service worker.
 * `PRECACHE` is injected at build time by scripts/precache.ts (list of every built file + content-hash version).
 * In `vite dev` it stays null: the worker then caches only the app shell and never intercepts module requests,
 * so the dev server's HMR is not served stale. */
const PRECACHE = /*__PRECACHE_MANIFEST__*/ null
const PREFIX = 'etabs-web-bs8110-'
const CACHE = PREFIX + (PRECACHE ? PRECACHE.version : 'dev')
const SHELL = ['/', '/index.html', '/manifest.json', '/icon.svg', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png']
const URLS = PRECACHE ? ['/'].concat(PRECACHE.files) : SHELL

self.addEventListener('install', event => {
  // addAll is atomic: if any built file fails to download the install fails and is retried — never a half-cached app.
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(URLS)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', event => {
  const req = event.request
  if (req.method !== 'GET' || !PRECACHE) return // dev build: let the network handle everything
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  if (req.mode === 'navigate') {
    // App shell: network first (fresh deploys), cached index.html when offline.
    event.respondWith(
      fetch(req).then(res => {
        const copy = res.clone()
        caches.open(CACHE).then(c => c.put('/index.html', copy))
        return res
      }).catch(() => caches.match('/index.html').then(r => r || caches.match('/'))),
    )
    return
  }
  event.respondWith(
    caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res && res.status === 200 && res.type === 'basic') {
        const copy = res.clone()
        caches.open(CACHE).then(c => c.put(req, copy))
      }
      return res
    })),
  )
})
