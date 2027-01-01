import { ASSISTANT_LIMITS } from '#shared/assistant'
import { asrModelState, checkAsrModel, startAsrRecording, type AsrRecording } from '~/lib/speechRecognizer'
import { useContactsStore } from '~/stores/contacts'
import { useProjectsStore } from '~/stores/projects'

/**
 * Voice recording → on-device transcription (the speech recognizer in a Web Worker).
 *
 * Audio never leaves the device: the microphone feeds raw PCM to the
 * recognizer while the user speaks, and only the text comes back. Press to
 * start, press to stop; `record()` resolves with the transcript. Recording
 * auto-stops at ASSISTANT_LIMITS.maxRecordingSec. Without the recognizer's model
 * on the device (see ~/lib/speechRecognizer) it rejects with 'model_not_ready'
 * before touching the microphone.
 *
 *   const speech = useSpeech()
 *   const text = await speech.record()   // stop() → finish recognition → resolve
 *   speech.cancel()                      // rejects with SpeechError('cancelled')
 */

export type SpeechErrorCode = 'cancelled' | 'model_not_ready' | 'mic_denied' | 'mic_unavailable' | 'mic_lost' | 'nothing_heard' | 'transcription_failed'

export class SpeechError extends Error {
  /** `heard`: what was recognized before the microphone went away ('mic_lost'). */
  constructor(public readonly code: SpeechErrorCode, public readonly heard = '') {
    super(code)
  }
}

/**
 * The names as context for the recognizer. The separator is a word the
 * recognizer drops, which keeps it from pairing the end of one name with the
 * start of the next.
 */
const joinNames = (names: string[]) => [...new Set(names)].join(' · ')

/** The recording that holds the microphone: the docked panel and the /voice page can be open together. */
let active: AbortController | null = null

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

  /**
   * This caller's pending record(), from the press to the transcript; aborted by
   * cancel(). There is never a second one in the app (see `active`): each opens
   * its own microphone and releases it.
   */
  let session: AbortController | null = null
  /** Ends the recording phase of the session. */
  let finishRecording: (() => void) | null = null

  async function record(): Promise<string> {
    if (!isSupported) throw new SpeechError('mic_unavailable')
    if (session || (active && !active.signal.aborted)) throw new SpeechError('cancelled')
    const own = session = active = new AbortController()
    const { signal } = own
    try {
      // Cancelling doesn't wait for the permission prompt or the recognizer: capture() cleans up when they answer.
      return await new Promise<string>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new SpeechError('cancelled')))
        capture(signal).then(resolve, reject)
      })
    }
    finally {
      session = null
      if (active === own) active = null
      finishRecording = null
      recording.value = false
      recognizing.value = false
    }
  }

  /** Once aborted, record() has already rejected: only what this call opened may be touched. */
  async function capture(signal: AbortSignal): Promise<string> {
    await checkAsrModel()
    signal.throwIfAborted()
    if (asrModelState.value !== 'ready') throw new SpeechError('model_not_ready')

    const stream = await navigator.mediaDevices
      .getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      .catch((err) => {
        throw new SpeechError(err instanceof DOMException && err.name === 'NotAllowedError' ? 'mic_denied' : 'mic_unavailable')
      })
    let audio: AudioContext | null = null
    let recognition: AsrRecording | null = null
    let ticker: ReturnType<typeof setInterval> | undefined
    let lost = false

    function release() {
      clearInterval(ticker)
      stream.getTracks().forEach(t => t.stop())
      audio?.close().catch(() => {})
      audio = null
    }
    function abandon() {
      release()
      recognition?.cancel()
    }
    if (signal.aborted) release()
    signal.throwIfAborted()
    signal.addEventListener('abort', abandon)

    // Not Promise.withResolvers: it needs Safari 17.4, and everything else here works from 16.4.
    const stopped = new Promise<void>((resolve) => {
      finishRecording = resolve
      // Permission revoked or the device unplugged; our own stop() doesn't fire this.
      stream.getTracks().forEach(t => t.addEventListener('ended', () => { lost = true; resolve() }))
    })

    try {
      // The device's own rate: a 16 kHz context on a 48 kHz microphone records silence on some setups.
      const context = audio = new AudioContext()
      await context.audioWorklet.addModule('/pcm-worklet.js')
      signal.throwIfAborted()
      const node = new AudioWorkletNode(context, 'pcm-capture')
      const input = recognition = startAsrRecording({
        lang:       locale.value === 'en' ? 'en' : 'ru',
        hints:      {
          primary:   joinNames(projects.items.map(p => p.name).filter(n => n !== 'Inbox')),
          secondary: joinNames(contacts.items.map(c => c.name)),
        },
        sampleRate: context.sampleRate,
      })
      node.port.onmessage = (e: MessageEvent<Float32Array>) => input.push(e.data)
      // Connected through to the output (silent) so every browser keeps pulling the capture node.
      context.createMediaStreamSource(stream).connect(node).connect(context.destination)
      if (context.state === 'suspended') await context.resume()
      signal.throwIfAborted()
    }
    catch {
      abandon()
      throw new SpeechError('mic_unavailable')
    }

    recording.value = true
    seconds.value = 0
    ticker = setInterval(() => {
      seconds.value++
      if (seconds.value >= ASSISTANT_LIMITS.maxRecordingSec) stop()
    }, 1000)

    await stopped
    signal.throwIfAborted()
    release()

    recording.value = false
    recognizing.value = true
    const text = (await recognition.finish().catch(() => {
      throw new SpeechError(lost ? 'mic_lost' : 'transcription_failed')
    })).trim()
    if (lost) throw new SpeechError('mic_lost', text)
    if (!text) throw new SpeechError('nothing_heard')
    return text
  }

  /** Finish recording; the pending record() continues to recognition. While the microphone is still opening, same as cancel(). */
  function stop() {
    if (recording.value) finishRecording?.()
    else if (!recognizing.value) cancel()
  }

  /** Abort at any point; the pending record() rejects with 'cancelled'. */
  function cancel() {
    session?.abort()
  }

  onBeforeUnmount(cancel)

  return { isSupported, recording: readonly(recording), recognizing: readonly(recognizing), seconds: readonly(seconds), record, stop, cancel }
}
