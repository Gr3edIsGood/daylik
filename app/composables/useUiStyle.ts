export type UiStyleId = 'smooth' | 'rounded' | 'compact' | 'sharp'

interface StylePreset {
  id:            UiStyleId
  radius:        string  // --ui-radius  (drives all rounded-* utilities)
  cardRadius:    string  // --radius-card (page-level cards)
}

export const UI_STYLES: StylePreset[] = [
  { id: 'smooth',  radius: '18px', cardRadius: '26px' },
  { id: 'rounded', radius: '12px', cardRadius: '20px' },
  { id: 'compact', radius: '7px',  cardRadius: '12px' },
  { id: 'sharp',   radius: '2px',  cardRadius: '6px'  },
]

const STORAGE_KEY = 'daylik:ui-style'

export function useUiStyle() {
  const currentStyle = ref<UiStyleId>('rounded')

  function applyStyle(id: UiStyleId) {
    if (!import.meta.client) return
    const preset = UI_STYLES.find(s => s.id === id) ?? UI_STYLES[1]
    document.documentElement.style.setProperty('--ui-radius',   preset.radius)
    document.documentElement.style.setProperty('--radius-card', preset.cardRadius)
  }

  onMounted(() => {
    const stored = localStorage.getItem(STORAGE_KEY) as UiStyleId | null
    if (stored && UI_STYLES.some(s => s.id === stored)) {
      currentStyle.value = stored
    }
    applyStyle(currentStyle.value)
  })

  function setStyle(id: UiStyleId) {
    currentStyle.value = id
    localStorage.setItem(STORAGE_KEY, id)
    applyStyle(id)
  }

  return { currentStyle, setStyle, UI_STYLES }
}
