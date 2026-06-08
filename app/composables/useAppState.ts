// Global app state shared between layout and pages
const _showSettings = ref(false)
const _showVoice    = ref(false)

export function useAppState() {
  return {
    showSettings: _showSettings,
    showVoice:    _showVoice,
  }
}
