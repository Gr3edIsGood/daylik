// Shared reactive desktop breakpoint (≥900px)
// Singleton — safe for SPA (ssr: false)
const _isDesktop = ref(false)
let _initialized = false

export function useIsDesktop() {
  if (import.meta.client && !_initialized) {
    _initialized = true
    const mq = window.matchMedia('(min-width: 900px)')
    _isDesktop.value = mq.matches
    mq.addEventListener('change', (e) => { _isDesktop.value = e.matches })
  }
  return _isDesktop
}
