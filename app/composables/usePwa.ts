/**
 * usePwa — PWA update detection and offline awareness.
 *
 * Update state is driven by pwa-register.client.ts, which calls
 * _swUpdateAvailable() when a new SW enters the "waiting" state.
 * We deliberately don't use @vite-pwa/nuxt's $pwa.needRefresh here
 * because in Nuxt 4 SPA mode the module's own registration plugin is
 * bypassed — we register the SW manually to keep control.
 */
import { useOnline } from '@vueuse/core'

// Module-level — safe in SPA (no server-side request sharing)
const _needRefresh   = ref(false)
const _offlineReady  = ref(false)
let   _registration: ServiceWorkerRegistration | null = null

/** Called by pwa-register.client.ts when a waiting SW is detected. */
export function _swUpdateAvailable(reg: ServiceWorkerRegistration) {
  _registration = reg
  _needRefresh.value = true
}

export function usePwa() {
  const isOnline = useOnline()

  function update() {
    // Tell the waiting SW to take over, then reload to activate new assets
    _registration?.waiting?.postMessage({ type: 'SKIP_WAITING' })
    window.location.reload()
  }

  function dismissUpdate() {
    _needRefresh.value = false
  }

  return {
    isOnline,
    needRefresh:  readonly(_needRefresh),
    offlineReady: readonly(_offlineReady),
    update,
    dismissUpdate,
  }
}
