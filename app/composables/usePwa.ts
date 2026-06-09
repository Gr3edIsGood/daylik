/**
 * usePwa — PWA update detection and offline awareness.
 *
 * Uses @vite-pwa/nuxt's $pwa plugin for update detection, and
 * @vueuse/core's useOnline() for network status.
 */
import { useOnline } from '@vueuse/core'

export function usePwa() {
  const { $pwa } = useNuxtApp()
  const isOnline = useOnline()

  // $pwa is injected by @vite-pwa/nuxt — needRefresh is true when a new
  // service worker is waiting to activate.
  const needRefresh   = computed(() => $pwa?.needRefresh?.value ?? false)
  const offlineReady  = computed(() => $pwa?.offlineReady?.value ?? false)

  async function update() {
    await $pwa?.updateServiceWorker(true)
  }

  function dismissUpdate() {
    if ($pwa?.needRefresh) $pwa.needRefresh.value = false
  }

  return { isOnline, needRefresh, offlineReady, update, dismissUpdate }
}
