// Custom service worker — injected by @vite-pwa/nuxt (injectManifest strategy).
// The build replaces the injection point below with the list of the app's files.
//
// A new version only waits: it takes over when the user presses «Update»
// (SKIP_WAITING from composables/usePwa.ts), or by the browser's own rules once
// no window of the app is open. This file never reloads a window.

const PRECACHE = self.__WB_MANIFEST || []
// Asks the server which build is the latest, so it must always reach the network.
const FILES = PRECACHE.filter((e) => !e.url.endsWith('/builds/latest.json'))
// Absent in `nuxt dev`, where nothing is cached.
const BUILD_ID = PRECACHE.map((e) => e.url.match(/\/builds\/meta\/(.+)\.json$/)?.[1]).find(Boolean)

// Every build keeps its files in its own cache. An open window holds a shared
// lock with the name of its build's cache (plugins/pwa-register.client.ts):
// files the window may still load have already left the server.
const SHELL_PREFIX = 'daylik-shell-'
const SHELL = SHELL_PREFIX + BUILD_ID
// The speech model (~36 MB) has its own versioned cache, managed by the speech
// recognizer (app/lib/recognizer/files.ts): an app release must not touch it.
const ASR_CACHE_PREFIX = 'daylik-asr-'

// ── Install: store this build's page and files, all or nothing ───────────────
self.addEventListener('install', (event) => {
  if (BUILD_ID) event.waitUntil(storeShell())
})

async function storeShell() {
  try {
    // The server renders the page, so it isn't in the list. A deploy can land
    // between this script and the page; then the next update check starts over.
    const page = await fetch('/', { cache: 'no-store' })
    if (!page.ok || !(await page.clone().text()).includes(BUILD_ID)) throw new Error('The page belongs to another build')
    const cache = await caches.open(SHELL)
    // A file without a revision has a content hash in its name.
    const requests = new Map(FILES.map((e) => [e.url, new Request(e.url, { cache: e.revision ? 'no-cache' : 'default' })]))
    await cache.addAll([...requests.values()])
    await cache.put('/', page)
  } catch (err) {
    await caches.delete(SHELL)
    throw err
  }
}

// ── Activate: drop builds no window uses + take control of open windows ──────
self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all([self.clients.claim(), dropOldShells()]))
})

async function dropOldShells() {
  // In creation order: a cache made after ours belongs to a newer build that is still waiting.
  const names = (await caches.keys()).filter((name) => !name.startsWith(ASR_CACHE_PREFIX))
  const older = names.slice(0, Math.max(0, names.indexOf(SHELL)))
  const { held } = await navigator.locks.query()
  const inUse = new Set(held.map((lock) => lock.name))
  await Promise.all(older.filter((name) => !inUse.has(name)).map((name) => caches.delete(name)))
}

// ── Fetch: the app from this build's cache, network for everything else ──────
self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/asr/')) return
  // Every route is the same page; a name with a dot is a file, such as /robots.txt.
  const isPage = request.mode === 'navigate' && !url.pathname.split('/').pop().includes('.')
  event.respondWith(respond(isPage ? '/' : request, request))
})

async function respond(key, request) {
  const own = await caches.match(key, { cacheName: SHELL })
  if (own) return own
  // A window of an earlier build, still open, asks for that build's files.
  return (key === request && await caches.match(request)) || fetch(request)
}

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

// ── Messages from the app's windows ──────────────────────────────────────────
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting()
  if (event.data?.type === 'GET_BUILD') event.ports[0].postMessage(BUILD_ID)
  if (event.data?.type === 'COUNT_WINDOWS') {
    event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then((list) => event.ports[0].postMessage(list.length)))
  }
  // A window has just opened; the one it replaced may have been the last on an old build.
  if (event.data?.type === 'WINDOW_READY') event.waitUntil(dropOldShells())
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
