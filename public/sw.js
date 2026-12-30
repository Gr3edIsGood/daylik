// Custom service worker — injected by @vite-pwa/nuxt (injectManifest strategy)
// The precache injection point below is replaced at build time with the precache list

const PRECACHE = __WB_MANIFEST || []
const CACHE = 'daylik-v5'
// The speech model (~35 MB) has its own versioned cache, managed by the app
// (app/lib/asr/assets.ts): an app release must not make users download it again.
const ASR_CACHE_PREFIX = 'daylik-asr-'

// ── Install: precache app shell + take over immediately ──────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => {
      const urls = PRECACHE.map((e) => (typeof e === 'string' ? e : e.url))
      return cache.addAll(urls).catch(() => {})
    })
  )
  // Skip waiting so the new SW activates immediately without user interaction
  self.skipWaiting()
})

// ── Activate: clear old caches + claim clients + signal reload ────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && !k.startsWith(ASR_CACHE_PREFIX)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(() =>
        // Tell all open tabs to reload so they pick up the fresh JS/CSS
        self.clients.matchAll({ type: 'window', includeUncontrolled: true })
          .then((clients) => clients.forEach((c) => c.postMessage({ type: 'SW_UPDATED' })))
      )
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

// ── Push subscription rotation (Android/FCM rotates endpoints) ───────────────
// Without this, a rotated endpoint silently dies: permission stays granted,
// UI shows "enabled", but the server keeps pushing to a dead endpoint.
function urlBase64ToUint8Array(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4)
  const b64 = (base64 + pad).replace(/-/g, '+').replace(/_/g, '/')
  const raw = atob(b64)
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)))
}

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const res = await fetch('/api/push/vapid-key')
      const { publicKey } = await res.json()
      const sub = await self.registration.pushManager.subscribe({
        userVisibleOnly:      true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      })
      await fetch('/api/push/subscribe', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ subscription: sub.toJSON() }),
      })
    } catch (e) {
      // Session may be missing in SW context — the mount re-sync in
      // usePushNotifications will heal it on next app open.
    }
  })())
})
