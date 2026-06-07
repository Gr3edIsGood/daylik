/**
 * Manually registers the service worker.
 * @vite-pwa/nuxt generates sw.js but doesn't inject the registration
 * script in SPA mode with Nuxt 4 — we do it ourselves.
 */
export default defineNuxtPlugin(() => {
  if (!('serviceWorker' in navigator)) return

  // Register after page load so it doesn't compete with initial load
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .then((reg) => {
        console.log('[SW] registered, scope:', reg.scope)

        // Check for updates every 60s
        setInterval(() => reg.update(), 60_000)

        // Notify user when new version is ready (auto-reload in background)
        reg.addEventListener('updatefound', () => {
          const newSW = reg.installing
          if (!newSW) return
          newSW.addEventListener('statechange', () => {
            if (newSW.state === 'installed' && navigator.serviceWorker.controller) {
              // New version available — reload to activate
              newSW.postMessage({ type: 'SKIP_WAITING' })
              window.location.reload()
            }
          })
        })
      })
      .catch((err) => console.warn('[SW] registration failed:', err))
  })
})
