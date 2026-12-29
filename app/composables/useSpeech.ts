import { ASSISTANT_LIMITS } from '#shared/assistant'
import { startAsrRecording, type AsrRecording } from '~/lib/speechRecognizer'
import { useContactsStore } from '~/stores/contacts'
import { useProjectsStore } from '~/stores/projects'

/**
 * Voice recording → on-device transcription (the speech recognizer in a Web Worker).
 *
 * Audio never leaves the device: the microphone feeds raw PCM to the
 * recognizer while the user speaks, and only the text comes back. Press to
 * start, press to stop; `record()` resolves with the transcript. Recording
 * auto-stops at ASSISTANT_LIMITS.maxRecordingSec. The recognizer's model must
 * be on the device first (see ~/lib/speechRecognizer).
 *
 *   const speech = useSpeech()
 *   const text = await speech.record()   // stop() → finish recognition → resolve
 *   speech.cancel()                      // rejects with SpeechError('cancelled')
 */

export type SpeechErrorCode = 'cancelled' | 'mic_denied' | 'mic_unavailable' | 'nothing_heard' | 'transcription_failed'

export class SpeechError extends Error {
  constructor(public readonly code: SpeechErrorCode) {
    super(code)
  }
}

/**
 * The names as context for the recognizer. The separator is a word the
 * recognizer drops, which keeps it from pairing the end of one name with the
 * start of the next.
 */
const joinNames = (names: string[]) => [...new Set(names)].join(' · ')

export function useSpeech() {
  const { locale } = useI18n()
  const projects = useProjectsStore()
  const contacts = useContactsStore()

  // getUserMedia and Cache Storage only exist on secure origins (HTTPS / localhost).
  const isSupported = import.meta.client
    && !!navigator.mediaDevices?.getUserMedia
    && typeof AudioWorkletNode !== 'undefined'
    && typeof WebAssembly !== 'undefined'
    && typeof DecompressionStream !== 'undefined'
    && 'caches' in window

  const recording = ref(false)
  /** Between stop() and the transcript: the recognizer finishes the last words. */
  const recognizing = ref(false)
  const seconds = ref(0)

  let stream: MediaStream | null = null
  let audio: AudioContext | null = null
  let ticker: ReturnType<typeof setInterval> | null = null
  /** Ends the recording phase of the pending record(). */
  let finishRecording: (() => void) | null = null
  let cancelRecognition: (() => void) | null = null
  let cancelled = false

  function release() {
    clearInterval(ticker ?? undefined)
    ticker = null
    stream?.getTracks().forEach(t => t.stop())
    stream = null
    audio?.close().catch(() => {})
    audio = null
    recording.value = false
  }

  async function record(): Promise<string> {
    if (!isSupported) throw new SpeechError('mic_unavailable')
    if (finishRecording || cancelRecognition) throw new SpeechError('cancelled')
    cancelled = false

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    }
    catch (err) {
      release()
      throw new SpeechError(err instanceof DOMException && err.name === 'NotAllowedError' ? 'mic_denied' : 'mic_unavailable')
    }
    if (cancelled) { release(); throw new SpeechError('cancelled') }

    let recognition: AsrRecording
    try {
      // The device's own rate: a 16 kHz context on a 48 kHz microphone records silence on some setups.
      audio = new AudioContext()
      await audio.audioWorklet.addModule('/pcm-worklet.js')
      const capture = new AudioWorkletNode(audio, 'pcm-capture')
      recognition = startAsrRecording({
        lang:       locale.value === 'en' ? 'en' : 'ru',
        hints:      {
          primary:   joinNames(projects.items.map(p => p.name).filter(n => n !== 'Inbox')),
          secondary: joinNames(contacts.items.map(c => c.name)),
        },
        sampleRate: audio.sampleRate,
      })
      capture.port.onmessage = (e: MessageEvent<Float32Array>) => recognition.push(e.data)
      // Connected through to the output (silent) so every browser keeps pulling the capture node.
      audio.createMediaStreamSource(stream).connect(capture).connect(audio.destination)
      if (audio.state === 'suspended') await audio.resume()
    }
    catch {
      release()
      throw new SpeechError('mic_unavailable')
    }
    cancelRecognition = recognition.cancel

    // Not Promise.withResolvers: it needs Safari 17.4, and everything else here works from 16.4.
    const stopped = new Promise<void>((resolve) => { finishRecording = resolve })
    recording.value = true
    seconds.value = 0
    ticker = setInterval(() => {
      seconds.value++
      if (seconds.value >= ASSISTANT_LIMITS.maxRecordingSec) stop()
    }, 1000)

    await stopped
    finishRecording = null
    release()

    recognizing.value = true
    try {
      if (cancelled) throw new SpeechError('cancelled')
      const text = (await recognition.finish().catch(() => {
        throw new SpeechError(cancelled ? 'cancelled' : 'transcription_failed')
      })).trim()
      if (!text) throw new SpeechError('nothing_heard')
      return text
    }
    finally {
      cancelRecognition = null
      recognizing.value = false
    }
  }

  /** Finish recording; the pending record() continues to recognition. */
  function stop() {
    finishRecording?.()
  }

  /** Abort recording or recognition; the pending record() rejects with 'cancelled'. */
  function cancel() {
    cancelled = true
    cancelRecognition?.()
    if (finishRecording) finishRecording()
    else release()
  }

  onBeforeUnmount(cancel)

  return { isSupported, recording: readonly(recording), recognizing: readonly(recognizing), seconds: readonly(seconds), record, stop, cancel }
}
