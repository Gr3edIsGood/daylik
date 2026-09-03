/**
 * Registers the service worker and wires update detection to usePwa().
 *
 * @vite-pwa/nuxt generates sw.js (injectManifest strategy) but skips its own
 * registration plugin in Nuxt 4 SPA mode, so we handle it here.
 *
 * Flow (new — automatic):
 *   1. SW registers (or reuses existing)
 *   2. On `updatefound` → new SW installs, immediately calls skipWaiting()
 *   3. New SW activates → claims clients → sends SW_UPDATED postMessage
 *   4. This plugin receives SW_UPDATED → reloads the page automatically
 *
 * The manual "Update" banner (PwaBanner) is still wired up as a fallback.
 */
import { _swUpdateAvailable } from '~/composables/usePwa'

export default defineNuxtPlugin(() => {
  if (!('serviceWorker' in navigator)) return

  // ── Auto-reload when the active SW signals it has updated ─────────────────
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type === 'SW_UPDATED') {
      window.location.reload()
    }
  })

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .then((reg) => {
        console.log('[SW] registered, scope:', reg.scope)

        // ── Fallback Case 1: SW was already waiting before this page load ─────
        if (reg.waiting && navigator.serviceWorker.controller) {
          _swUpdateAvailable(reg)
        }

        // ── Fallback Case 2: New SW found while page is open ──────────────────
        reg.addEventListener('updatefound', () => {
          const newSW = reg.installing
          if (!newSW) return

          newSW.addEventListener('statechange', () => {
            if (newSW.state === 'installed' && navigator.serviceWorker.controller) {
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
