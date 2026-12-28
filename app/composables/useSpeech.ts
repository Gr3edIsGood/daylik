import { ASSISTANT_LIMITS } from '#shared/assistant'

/**
 * Voice recording → server transcription (Whisper via /api/transcribe).
 *
 * One strategy on every device: the browser's Web Speech API was dropped
 * because its quality varied by browser/OS and it silently decided what the
 * assistant heard. Press to start, press to stop; `record()` resolves with
 * the transcript. Recording auto-stops at ASSISTANT_LIMITS.maxRecordingSec.
 *
 *   const speech = useSpeech()
 *   const text = await speech.record()   // stop() → transcribe → resolve
 *   speech.cancel()                      // rejects with SpeechError('cancelled')
 */

export type SpeechErrorCode = 'cancelled' | 'mic_denied' | 'mic_unavailable' | 'nothing_heard' | 'busy' | 'transcription_failed'

export class SpeechError extends Error {
  constructor(public readonly code: SpeechErrorCode) {
    super(code)
  }
}

const MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg']
/** Below this a blob is container headers, not speech — don't pay for a transcription. */
const MIN_AUDIO_BYTES = 2000

function extensionFor(mime: string): string {
  if (mime.startsWith('audio/mp4')) return 'mp4'
  if (mime.startsWith('audio/ogg')) return 'ogg'
  return 'webm'
}

export function useSpeech() {
  const { locale } = useI18n()

  // getUserMedia only exists on secure origins (HTTPS / localhost).
  const isSupported = import.meta.client
    && !!navigator.mediaDevices?.getUserMedia
    && typeof MediaRecorder !== 'undefined'

  const recording = ref(false)
  const seconds = ref(0)

  let recorder: MediaRecorder | null = null
  let stream: MediaStream | null = null
  let ticker: ReturnType<typeof setInterval> | null = null
  let upload: AbortController | null = null
  let cancelled = false

  function release() {
    if (ticker) { clearInterval(ticker); ticker = null }
    stream?.getTracks().forEach(t => t.stop())
    stream = null
    recorder = null
    recording.value = false
  }

  async function record(): Promise<string> {
    if (!isSupported) throw new SpeechError('mic_unavailable')
    if (recorder) throw new SpeechError('cancelled')
    cancelled = false

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    }
    catch (err) {
      release()
      throw new SpeechError(err instanceof DOMException && err.name === 'NotAllowedError' ? 'mic_denied' : 'mic_unavailable')
    }
    if (cancelled) { release(); throw new SpeechError('cancelled') }

    const mimeType = MIME_TYPES.find(t => MediaRecorder.isTypeSupported(t))
    const chunks: Blob[] = []
    const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
    recorder = rec

    const audio = await new Promise<Blob>((resolve, reject) => {
      rec.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
      rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType || mimeType || 'audio/webm' }))
      rec.onerror = () => reject(new SpeechError('mic_unavailable'))
      rec.start()
      recording.value = true
      seconds.value = 0
      ticker = setInterval(() => {
        seconds.value++
        if (seconds.value >= ASSISTANT_LIMITS.maxRecordingSec) stop()
      }, 1000)
    }).finally(release)

    if (cancelled) throw new SpeechError('cancelled')
    if (audio.size < MIN_AUDIO_BYTES) throw new SpeechError('nothing_heard')

    const form = new FormData()
    form.append('audio', new File([audio], `recording.${extensionFor(audio.type)}`, { type: audio.type }))
    form.append('language', locale.value === 'en' ? 'en' : 'ru')
    upload = new AbortController()
    try {
      const res = await $fetch<{ transcript: string }>('/api/transcribe', { method: 'POST', body: form, signal: upload.signal })
      if (!res.transcript.trim()) throw new SpeechError('nothing_heard')
      return res.transcript.trim()
    }
    catch (err) {
      if (err instanceof SpeechError) throw err
      if (cancelled) throw new SpeechError('cancelled')
      const rateLimited = typeof err === 'object' && err !== null && 'statusCode' in err && err.statusCode === 429
      throw new SpeechError(rateLimited ? 'busy' : 'transcription_failed')
    }
    finally {
      upload = null
    }
  }

  /** Finish recording; the pending record() continues to transcription. */
  function stop() {
    if (recorder?.state === 'recording') recorder.stop()
  }

  /** Abort recording or transcription; the pending record() rejects with 'cancelled'. */
  function cancel() {
    cancelled = true
    upload?.abort()
    if (recorder?.state === 'recording') recorder.stop()
    else release()
  }

  onBeforeUnmount(cancel)

  return { isSupported, recording: readonly(recording), seconds: readonly(seconds), record, stop, cancel }
}
