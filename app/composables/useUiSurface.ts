export type UiSurfaceId = 'flat' | 'default' | 'raised'

export interface SurfacePreset {
  id:         UiSurfaceId
  shadowCard: string
  shadowPop:  string
}

export const UI_SURFACES: SurfacePreset[] = [
  {
    id: 'flat',
    shadowCard: 'none',
    shadowPop:  '0 2px 12px oklch(0.2 0.02 260 / 0.10)',
  },
  {
    id: 'default',
    shadowCard: '0 1px 2px oklch(0.2 0.02 260 / 0.04), 0 6px 20px oklch(0.2 0.02 260 / 0.05)',
    shadowPop:  '0 10px 40px oklch(0.2 0.02 260 / 0.18)',
  },
  {
    id: 'raised',
    shadowCard: '0 2px 6px oklch(0.2 0.02 260 / 0.07), 0 14px 36px oklch(0.2 0.02 260 / 0.13)',
    shadowPop:  '0 16px 56px oklch(0.2 0.02 260 / 0.28)',
  },
]

const STORAGE_KEY = 'daylik:ui-surface'

export function useUiSurface() {
  const currentSurface = ref<UiSurfaceId>('default')

  function applySurface(id: UiSurfaceId) {
    if (!import.meta.client) return
    const preset = UI_SURFACES.find(s => s.id === id) ?? UI_SURFACES[1]
    document.documentElement.style.setProperty('--shadow-card', preset.shadowCard)
    document.documentElement.style.setProperty('--shadow-pop',  preset.shadowPop)
  }

  onMounted(() => {
    const stored = localStorage.getItem(STORAGE_KEY) as UiSurfaceId | null
    if (stored && UI_SURFACES.some(s => s.id === stored)) {
      currentSurface.value = stored
    }
    applySurface(currentSurface.value)
  })

  function setSurface(id: UiSurfaceId) {
    currentSurface.value = id
    localStorage.setItem(STORAGE_KEY, id)
    applySurface(id)
  }

  return { currentSurface, setSurface, UI_SURFACES }
}
