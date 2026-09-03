export interface NavConfig {
  showPeople:  boolean
  showLibrary: boolean
  showFinance: boolean
}

const STORAGE_KEY = 'daylik:nav'

const state = ref<NavConfig>({ showPeople: false, showLibrary: false, showFinance: false })
let initialized = false

export function useNavConfig() {
  if (import.meta.client && !initialized) {
    initialized = true
    try {
      const stored = localStorage.getItem(STORAGE_KEY)
      if (stored) Object.assign(state.value, JSON.parse(stored))
    } catch {}
  }

  function toggle(key: keyof NavConfig) {
    state.value[key] = !state.value[key]
    if (import.meta.client) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.value))
    }
  }

  return { navConfig: state, toggle }
}
