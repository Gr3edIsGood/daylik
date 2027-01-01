/**
 * Registers the service worker and looks for new versions. This is the only
 * registration: @vite-pwa/nuxt's own plugin is off (nuxt.config.ts), and it
 * never reloads the window — see composables/usePwa.ts for what an update does.
 */
import { checkInstalledUpdate, offerUpdate } from '~/composables/usePwa'
import { dropSecondModelCopy } from '~/lib/httpCacheCleanup'

const UPDATE_CHECK_MS = 60_000

export default defineNuxtPlugin((nuxtApp) => {
  const { buildId } = useRuntimeConfig().app

  // Without a service worker nothing keeps this build's files after a release:
  // a page that can't load any more is a reason to offer the new version.
  nuxtApp.hook('app:chunkError', async () => {
    const latest = await $fetch<{ id: string }>('/_nuxt/builds/latest.json', { cache: 'no-store' }).catch(() => null)
    if (latest && latest.id !== buildId) offerUpdate(latest.id)
  })

  if (!('serviceWorker' in navigator)) return
  const container = navigator.serviceWorker

  // Held for the window's lifetime: public/sw.js keeps the files of builds that are in use.
  navigator.locks.request(`daylik-shell-${buildId}`, { mode: 'shared' }, () => {
    container.controller?.postMessage({ type: 'WINDOW_READY' })
    return new Promise(() => {})
  })

  async function register() {
    const reg = await container.register('/sw.js', { scope: '/' })
    const check = () => checkInstalledUpdate(reg, buildId)
    const watch = (worker: ServiceWorker | null) => worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed') check()
    })

    reg.addEventListener('updatefound', () => watch(reg.installing))
    watch(reg.installing)
    container.addEventListener('controllerchange', check)
    check()

    // Offline or mid-deploy the check fails; the next one will do.
    const lookForUpdate = () => { reg.update().catch(() => {}) }
    setInterval(lookForUpdate, UPDATE_CHECK_MS)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') lookForUpdate()
    })

    // Not done, for example offline: the next launch tries again.
    dropSecondModelCopy().catch(err => console.warn('[SW] HTTP cache not cleared:', err))
  }

  const start = () => register().catch(err => console.warn('[SW] registration failed:', err))
  // The app often starts after 'load' has already fired.
  if (document.readyState === 'complete') start()
  else window.addEventListener('load', start, { once: true })
})
