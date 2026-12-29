/** What the assistant sheet should do as soon as it opens. */
export interface VoiceIntent {
  /** Send this text right away. */
  text?: string
  /** Start recording right away. */
  listen?: boolean
}

// Global app state shared between layout and pages
const _showSettings = ref(false)
const _showVoice    = ref(false)
const _showNewTask  = ref(false)
let voiceIntent: VoiceIntent | null = null

export function useAppState() {
  function openVoice(intent: VoiceIntent) {
    voiceIntent = intent
    _showVoice.value = true
  }

  /** Hands the intent over once, so a later mount does not repeat it. */
  function takeVoiceIntent() {
    const intent = voiceIntent
    voiceIntent = null
    return intent
  }

  return {
    showSettings: _showSettings,
    showVoice:    _showVoice,
    showNewTask:  _showNewTask,
    openVoice,
    takeVoiceIntent,
  }
}
