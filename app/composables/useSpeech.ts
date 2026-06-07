/**
 * Speech-to-text with automatic strategy selection:
 *   - HTTPS  → browser Web Speech API (instant, no server round-trip)
 *   - HTTP   → MediaRecorder → /api/transcribe (Groq Whisper)
 *
 * Public API is identical for both strategies:
 *   const { isSupported, startRecording, stopRecording } = useSpeech()
 *   const promise = startRecording()   // start mic
 *   stopRecording()                    // stop (only needed for MediaRecorder strategy)
 *   const transcript = await promise
 */

// ── helpers ───────────────────────────────────────────────────────────────────

function isSecureContext(): boolean {
  if (!import.meta.client) return false
  return window.location.protocol === 'https:' || window.location.hostname === 'localhost'
}

function hasSpeechRecognition(): boolean {
  if (!import.meta.client) return false
  return 'SpeechRecognition' in window || 'webkitSpeechRecognition' in window
}

function hasMediaRecorder(): boolean {
  if (!import.meta.client) return false
  return !!(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined')
}

function getSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return ''
  for (const t of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg']) {
    if (MediaRecorder.isTypeSupported(t)) return t
  }
  return ''
}

function mimeToExt(mime: string): string {
  if (mime.startsWith('audio/webm')) return 'webm'
  if (mime.startsWith('audio/mp4'))  return 'mp4'
  if (mime.startsWith('audio/ogg'))  return 'ogg'
  return 'webm'
}

// ── Web Speech strategy ───────────────────────────────────────────────────────

function webSpeechRecord(lang: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const SR = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition
    const rec = new SR()
    rec.lang = lang
    rec.interimResults = false
    rec.maxAlternatives = 1
    rec.continuous = false
    rec.onresult = (e: any) => resolve(e.results[0][0].transcript)
    rec.onerror  = (e: any) => reject(new Error(e.error))
    rec.start()
  })
}

// ── MediaRecorder strategy ────────────────────────────────────────────────────

let _recorder: MediaRecorder | null = null

function mediaRecorderRecord(): Promise<string> {
  return new Promise(async (resolve, reject) => {
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      reject(new Error('Microphone access denied'))
      return
    }

    const mimeType = getSupportedMimeType()
    const chunks: BlobPart[] = []

    try {
      _recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
    } catch {
      _recorder = new MediaRecorder(stream)
    }

    _recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }

    _recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop())
      const actualMime = _recorder?.mimeType || mimeType || 'audio/webm'
      const blob = new Blob(chunks, { type: actualMime })
      const ext  = mimeToExt(actualMime)
      const file = new File([blob], `recording.${ext}`, { type: actualMime })
      const fd   = new FormData()
      fd.append('audio', file)
      try {
        const res = await $fetch<{ transcript: string }>('/api/transcribe', { method: 'POST', body: fd })
        resolve(res.transcript ?? '')
      } catch (e: any) {
        reject(new Error(e?.data?.message ?? 'Transcription failed'))
      }
    }

    _recorder.onerror = (e: any) => {
      stream.getTracks().forEach((t) => t.stop())
      reject(new Error(e?.error?.message ?? 'Recording error'))
    }

    _recorder.start()
  })
}

// ── Public composable ─────────────────────────────────────────────────────────

export function useSpeech() {
  const { locale } = useI18n()

  const useWebSpeech = import.meta.client && isSecureContext() && hasSpeechRecognition()
  const isSupported  = import.meta.client && (useWebSpeech || hasMediaRecorder())

  // Web Speech auto-stops on silence; MediaRecorder needs an explicit stopRecording() call.
  // voice.vue shows the "tap to stop" hint only when strategy === 'mediarecorder'.
  const strategy = useWebSpeech ? 'webspeech' : 'mediarecorder'

  const langMap: Record<string, string> = { en: 'en-US', ru: 'ru-RU' }

  function startRecording(): Promise<string> {
    if (useWebSpeech) {
      return webSpeechRecord(langMap[locale.value] ?? 'en-US')
    }
    return mediaRecorderRecord()
  }

  function stopRecording() {
    if (_recorder?.state === 'recording') _recorder.stop()
  }

  return { isSupported, strategy, startRecording, stopRecording }
}
