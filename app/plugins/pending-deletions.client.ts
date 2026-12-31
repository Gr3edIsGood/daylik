import { usePendingDeletions } from '~/stores/pendingDeletions'

/** A page that is hidden or closed may never run its timers again: delete now. */
export default defineNuxtPlugin(() => {
  const pending = usePendingDeletions()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void pending.flush()
  })
  window.addEventListener('pagehide', () => void pending.flush())
})
