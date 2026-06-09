// Custom service worker — injected by @vite-pwa/nuxt (injectManifest strategy)
// __WB_MANIFEST is replaced at build time with the precache list

const PRECACHE = __WB_MANIFEST || []
const CACHE = 'daylik-v1'

// ── Install: precache app shell ───────────────────────────────────────────────
// Do NOT call skipWaiting() here — we let the new SW stay in "waiting" state
// so the client can detect it, show an update prompt, and only activate when
// the user confirms (via the SKIP_WAITING message below).
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => {
      const urls = PRECACHE.map((e) => (typeof e === 'string' ? e : e.url))
      return cache.addAll(urls).catch(() => {})
    })
  )
})

// ── Activate: clear old caches ────────────────────────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

// ── Fetch: cache-first for static assets, network for API ────────────────────
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  const url = new URL(event.request.url)
  if (url.pathname.startsWith('/api/') || url.origin !== location.origin) return
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  )
})

// ── Push: show notification ───────────────────────────────────────────────────
self.addEventListener('push', (event) => {
  if (!event.data) return
  let data = {}
  try { data = event.data.json() } catch { data = { title: event.data.text() } }

  event.waitUntil(
    self.registration.showNotification(data.title || 'Daylik', {
      body:    data.body  || '',
      icon:    '/icons/icon-192.png',
      badge:   '/icons/icon-192.png',
      tag:     data.tag   || 'daylik',
      renotify: true,
      data:    { url: data.url || '/' },
    })
  )
})

// ── Notification click: focus or open app ────────────────────────────────────
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = event.notification.data?.url || '/'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) return client.focus()
      }
      return self.clients.openWindow(url)
    })
  )
})

// ── Skip waiting (triggered by app after update detected) ────────────────────
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting()
})
