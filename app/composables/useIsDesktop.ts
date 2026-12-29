// Shared reactive breakpoints
// Singletons — safe for SPA (ssr: false)
function sharedMinWidth(px: number) {
  const matches = ref(false)
  let initialized = false
  return () => {
    if (import.meta.client && !initialized) {
      initialized = true
      const mq = window.matchMedia(`(min-width: ${px}px)`)
      matches.value = mq.matches
      mq.addEventListener('change', (e) => { matches.value = e.matches })
    }
    return matches
  }
}

/** ≥900px: side navigation instead of the bottom bar. */
export const useIsDesktop = sharedMinWidth(900)
/** ≥1200px: room for a second column next to the navigation. */
export const useIsWide = sharedMinWidth(1200)
