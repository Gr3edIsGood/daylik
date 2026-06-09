/**
 * Registers the service worker and wires update detection to usePwa().
 *
 * @vite-pwa/nuxt generates sw.js (injectManifest strategy) but skips its own
 * registration plugin in Nuxt 4 SPA mode, so we handle it here.
 *
 * Flow:
 *   1. SW registers (or reuses existing)
 *   2. On `updatefound` → new SW installs in background
 *   3. When new SW reaches `installed` + there's an existing controller
 *      → call _swUpdateAvailable() → PwaBanner shows up
 *   4. User clicks "Update" → banner calls update() → SKIP_WAITING + reload
 */
import { _swUpdateAvailable } from '~/composables/usePwa'

export default defineNuxtPlugin(() => {
  if (!('serviceWorker' in navigator)) return

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .then((reg) => {
        console.log('[SW] registered, scope:', reg.scope)

        // ── Case 1: SW was already waiting before this page load ──────────────
        // Happens when the user navigated away before accepting the last update.
        if (reg.waiting && navigator.serviceWorker.controller) {
          _swUpdateAvailable(reg)
        }

        // ── Case 2: New SW found while page is open ───────────────────────────
        reg.addEventListener('updatefound', () => {
          const newSW = reg.installing
          if (!newSW) return

          newSW.addEventListener('statechange', () => {
            if (newSW.state === 'installed' && navigator.serviceWorker.controller) {
              // New version cached and waiting — show the update banner
              _swUpdateAvailable(reg)
            }
          })
        })

        // ── Periodic check: poll every 60 s so long-running sessions catch updates
        setInterval(() => reg.update(), 60_000)
      })
      .catch((err) => console.warn('[SW] registration failed:', err))
  })
})
