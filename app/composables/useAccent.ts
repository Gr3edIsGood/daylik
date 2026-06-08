export type AccentColor = 'blue' | 'violet' | 'teal' | 'green' | 'orange' | 'rose' | 'neutral'

export const ACCENT_COLORS: { id: AccentColor; preview: string; label: string }[] = [
  { id: 'blue',    preview: 'oklch(0.62 0.16 256)', label: 'Blue' },
  { id: 'violet',  preview: 'oklch(0.60 0.18 300)', label: 'Violet' },
  { id: 'teal',    preview: 'oklch(0.58 0.11 195)', label: 'Teal' },
  { id: 'green',   preview: 'oklch(0.58 0.14 150)', label: 'Green' },
  { id: 'orange',  preview: 'oklch(0.64 0.16 55)',  label: 'Orange' },
  { id: 'rose',    preview: 'oklch(0.61 0.18 12)',  label: 'Rose' },
  { id: 'neutral', preview: 'oklch(0.42 0.02 265)', label: 'Neutral' },
]

const STORAGE_KEY = 'daylik:accent'

export function useAccent() {
  const accent = ref<AccentColor>('blue')

  onMounted(() => {
    const stored = localStorage.getItem(STORAGE_KEY) as AccentColor | null
    if (stored && ACCENT_COLORS.some(a => a.id === stored)) {
      accent.value = stored
    }
    applyAccent(accent.value)
  })

  function setAccent(id: AccentColor) {
    accent.value = id
    localStorage.setItem(STORAGE_KEY, id)
    applyAccent(id)
  }

  function applyAccent(id: AccentColor) {
    if (import.meta.client) {
      document.documentElement.setAttribute('data-accent', id)
    }
  }

  return { accent, setAccent, ACCENT_COLORS }
}
