export type UiFontId = 'jakarta' | 'inter' | 'geist' | 'dm-sans'

export interface FontPreset {
  id:           UiFontId
  name:         string
  family:       string  // CSS font-family value for --ui-font
  googleQuery:  string | null  // null = already loaded via nuxt.config
}

export const UI_FONTS: FontPreset[] = [
  {
    id: 'jakarta', name: 'Jakarta',
    family: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
    googleQuery: null,  // loaded in nuxt.config.ts
  },
  {
    id: 'inter', name: 'Inter',
    family: '"Inter", ui-sans-serif, system-ui, sans-serif',
    googleQuery: 'Inter:wght@400;500;600;700;800',
  },
  {
    id: 'geist', name: 'Geist',
    family: '"Geist", ui-sans-serif, system-ui, sans-serif',
    googleQuery: 'Geist:wght@400;500;600;700;800',
  },
  {
    id: 'dm-sans', name: 'DM Sans',
    family: '"DM Sans", ui-sans-serif, system-ui, sans-serif',
    googleQuery: 'DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;0,9..40,800',
  },
]

const STORAGE_KEY  = 'daylik:ui-font'
const loadedFonts  = new Set<string>()

function injectFont(query: string) {
  if (loadedFonts.has(query)) return
  loadedFonts.add(query)
  const link = document.createElement('link')
  link.rel  = 'stylesheet'
  link.href = `https://fonts.googleapis.com/css2?family=${query}&display=swap`
  document.head.appendChild(link)
}

/** Pre-load all non-default fonts so previews render instantly in settings. */
export function preloadAllFonts() {
  if (!import.meta.client) return
  for (const f of UI_FONTS) {
    if (f.googleQuery) injectFont(f.googleQuery)
  }
}

export function useUiFont() {
  const currentFont = ref<UiFontId>('jakarta')

  function applyFont(id: UiFontId) {
    if (!import.meta.client) return
    const preset = UI_FONTS.find(f => f.id === id) ?? UI_FONTS[0]
    if (preset.googleQuery) injectFont(preset.googleQuery)
    document.documentElement.style.setProperty('--ui-font', preset.family)
  }

  onMounted(() => {
    const stored = localStorage.getItem(STORAGE_KEY) as UiFontId | null
    if (stored && UI_FONTS.some(f => f.id === stored)) {
      currentFont.value = stored
    }
    applyFont(currentFont.value)
  })

  function setFont(id: UiFontId) {
    currentFont.value = id
    localStorage.setItem(STORAGE_KEY, id)
    applyFont(id)
  }

  return { currentFont, setFont, UI_FONTS }
}
