export type UiPresetId = 'default' | 'nova' | 'sharp' | 'mono'

export interface UiPreset {
  id:              UiPresetId
  // font
  fontFamily:      string        // --ui-font
  googleFontQuery: string | null // null = already loaded (Jakarta)
  // shape
  radius:          string        // --ui-radius  (drives all rounded-* via @theme inline)
  cardRadius:      string        // --radius-card
  // surface
  shadowCard:      string        // --shadow-card
  shadowPop:       string        // --shadow-pop
  // button press
  pressDepth:      string        // --btn-press-depth (0px = flat, no effect)
}

export const UI_PRESETS: UiPreset[] = [
  {
    id:              'default',
    fontFamily:      '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
    googleFontQuery: null,
    radius:          '12px',
    cardRadius:      '20px',
    shadowCard:      '0 1px 2px oklch(0.2 0.02 260 / 0.04), 0 6px 20px oklch(0.2 0.02 260 / 0.05)',
    shadowPop:       '0 10px 40px oklch(0.2 0.02 260 / 0.18)',
    pressDepth:      '3px',
  },
  {
    id:              'nova',
    fontFamily:      '"DM Sans", ui-sans-serif, system-ui, sans-serif',
    googleFontQuery: 'DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;0,9..40,800',
    radius:          '18px',
    cardRadius:      '26px',
    shadowCard:      '0 2px 6px oklch(0.2 0.02 260 / 0.06), 0 12px 32px oklch(0.2 0.02 260 / 0.10)',
    shadowPop:       '0 14px 50px oklch(0.2 0.02 260 / 0.22)',
    pressDepth:      '3px',
  },
  {
    id:              'sharp',
    fontFamily:      '"Inter", ui-sans-serif, system-ui, sans-serif',
    googleFontQuery: 'Inter:wght@400;500;600;700;800',
    radius:          '6px',
    cardRadius:      '10px',
    shadowCard:      'none',
    shadowPop:       '0 4px 16px oklch(0.2 0.02 260 / 0.12)',
    pressDepth:      '0px',
  },
  {
    id:              'mono',
    fontFamily:      '"Geist", ui-sans-serif, system-ui, sans-serif',
    googleFontQuery: 'Geist:wght@400;500;600;700;800',
    radius:          '4px',
    cardRadius:      '6px',
    shadowCard:      'none',
    shadowPop:       '0 2px 12px oklch(0.2 0.02 260 / 0.10)',
    pressDepth:      '0px',
  },
]

const STORAGE_KEY  = 'daylik:ui-preset'
const loadedFonts  = new Set<string>()

function injectFont(query: string) {
  if (loadedFonts.has(query) || !import.meta.client) return
  loadedFonts.add(query)
  const link = document.createElement('link')
  link.rel  = 'stylesheet'
  link.href = `https://fonts.googleapis.com/css2?family=${query}&display=swap`
  document.head.appendChild(link)
}

/** Call when settings panel opens so all font previews render immediately. */
export function preloadPresetFonts() {
  for (const p of UI_PRESETS) {
    if (p.googleFontQuery) injectFont(p.googleFontQuery)
  }
}

function applyPreset(p: UiPreset) {
  if (!import.meta.client) return
  if (p.googleFontQuery) injectFont(p.googleFontQuery)
  const r = document.documentElement
  r.style.setProperty('--ui-font',         p.fontFamily)
  r.style.setProperty('--ui-radius',        p.radius)
  r.style.setProperty('--radius-card',      p.cardRadius)
  r.style.setProperty('--shadow-card',      p.shadowCard)
  r.style.setProperty('--shadow-pop',       p.shadowPop)
  r.style.setProperty('--btn-press-depth',  p.pressDepth)
}

export function useUiPreset() {
  const currentPreset = ref<UiPresetId>('default')

  onMounted(() => {
    const stored = localStorage.getItem(STORAGE_KEY) as UiPresetId | null
    if (stored && UI_PRESETS.some(p => p.id === stored)) {
      currentPreset.value = stored
    }
    applyPreset(UI_PRESETS.find(p => p.id === currentPreset.value)!)
  })

  function setPreset(id: UiPresetId) {
    currentPreset.value = id
    localStorage.setItem(STORAGE_KEY, id)
    applyPreset(UI_PRESETS.find(p => p.id === id)!)
  }

  return { currentPreset, setPreset, UI_PRESETS }
}
