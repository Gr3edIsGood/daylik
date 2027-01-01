import { ref } from 'vue'
import type { FromRecognizer, SpeechHints, ToRecognizer } from './recognizer/protocol'

/**
 * The app's side of speech recognition. The recognizer itself is a separate
 * program (./recognizer, GPL-3.0-or-later) running in a Web Worker; Daylik only
 * starts it and exchanges the messages of ./recognizer/protocol.ts with it —
 * never import its code here (see docs/legal/tinyasr-licensing.md).
 *
 * The worker outlives the capture sheet: the model takes a moment to load, so
 * it stays in memory between recordings.
 */

/**
 * `missing`: needs a download the user hasn't agreed to yet.
 * `unavailable`: the recognizer didn't start, which says nothing about the model; checkAsrModel() tries again.
 */
export type AsrModelState = 'checking' | 'missing' | 'downloading' | 'ready' | 'unavailable'

export const asrModelState = ref<AsrModelState>('checking')
/** Size of the model download; known when the state is 'missing'. */
export const asrDownloadBytes = ref(0)
/** 0..1 while downloading. */
export const asrProgress = ref(0)
export const asrDownloadFailed = ref(false)
/** False when the browser refused to store the model: it works until the app is closed. */
export const asrModelSaved = ref(true)
/** Above 0 when the model wasn't saved because an older one, of this size, takes up the space. */
export const asrOlderBytes = ref(0)
/** The older model is being replaced: the only saved copy is incomplete until this ends. */
export const asrReplacing = ref(false)

let worker: Worker | null = null
let recordingSeq = 0
const pending = new Map<number, { resolve: (text: string) => void; reject: (err: Error) => void }>()
let statusCheck: Promise<void> | null = null
let statusDone: (() => void) | null = null

function send(message: ToRecognizer, transfer: Transferable[] = []) {
  worker ??= createWorker()
  worker.postMessage(message, transfer)
}

const startWorker = () => new Worker(new URL('./recognizer/worker.ts', import.meta.url), { type: 'module' })

/** Is the whole model on the device? Asks on the side, without loading it or touching the state above. */
export function isAsrModelSaved(): Promise<boolean> {
  const asked = startWorker()
  return new Promise<boolean>((resolve) => {
    asked.addEventListener('message', ({ data }: MessageEvent<FromRecognizer>) => resolve(data.type === 'status' && data.cached))
    asked.addEventListener('error', () => resolve(false))
    asked.postMessage({ type: 'status' } satisfies ToRecognizer)
  }).finally(() => asked.terminate())
}

function createWorker(): Worker {
  const created = startWorker()
  created.addEventListener('message', (event: MessageEvent<FromRecognizer>) => {
    const message = event.data
    switch (message.type) {
      case 'status':
        asrDownloadBytes.value = message.downloadBytes
        // Also comes in reply to 'load', when the browser evicted the model after we saw it.
        finishCheck(message.cached ? 'ready' : 'missing')
        // A model already on the device starts loading so the first recording doesn't wait.
        if (message.cached) send({ type: 'load' })
        break
      case 'progress':
        asrProgress.value = message.fraction
        break
      case 'loaded':
        asrModelState.value = 'ready'
        asrModelSaved.value = message.saved
        asrOlderBytes.value = message.olderBytes
        asrReplacing.value = false
        break
      case 'load_failed':
        if (message.reason === 'engine') {
          stopUnavailable()
          break
        }
        asrModelState.value = 'missing'
        asrDownloadFailed.value = true
        break
      case 'text':
        pending.get(message.id)?.resolve(message.text)
        pending.delete(message.id)
        break
      case 'failed':
        pending.get(message.id)?.reject(new Error('Recognition failed'))
        pending.delete(message.id)
    }
  })
  // The worker script failed to load or crashed outside a message: start over next time.
  created.addEventListener('error', () => {
    if (worker === created) stopUnavailable()
  })
  return created
}

function finishCheck(state: AsrModelState) {
  asrModelState.value = state
  statusDone?.()
  statusDone = null
  statusCheck = null
}

function stopUnavailable() {
  dropWorker()
  finishCheck('unavailable')
}

function dropWorker() {
  worker?.terminate()
  worker = null
  asrReplacing.value = false
  for (const { reject } of pending.values()) reject(new Error('Recognition stopped'))
  pending.clear()
}

/** Finds out whether the model is on the device; after a failed start, tries again. Safe to call repeatedly. */
export function checkAsrModel(): Promise<void> {
  if (asrModelState.value !== 'checking' && asrModelState.value !== 'unavailable') return Promise.resolve()
  statusCheck ??= new Promise<void>((resolve) => {
    statusDone = resolve
    send({ type: 'status' })
  })
  return statusCheck
}

export function downloadAsrModel() {
  asrDownloadFailed.value = false
  asrProgress.value = 0
  asrModelState.value = 'downloading'
  // Otherwise the browser may evict the model when the disk fills up. It may
  // refuse: the model is stored all the same, and is offered again if evicted.
  navigator.storage?.persist?.().catch(err => console.warn('[speech] persistent storage:', err))
  send({ type: 'download' })
}

/** The user agreed to delete the older model so that the new one can be saved. */
export function replaceOlderAsrModel() {
  asrReplacing.value = true
  send({ type: 'replace_older' })
}

export function cancelAsrDownload() {
  dropWorker()
  asrModelState.value = 'missing'
}

export interface AsrRecording {
  push(pcm: Float32Array): void
  finish(): Promise<string>
  cancel(): void
}

export function startAsrRecording(options: { lang: 'ru' | 'en'; hints: SpeechHints; sampleRate: number }): AsrRecording {
  const id = ++recordingSeq
  // Not Promise.withResolvers: it needs Safari 17.4, and everything else here works from 16.4.
  const result = new Promise<string>((resolve, reject) => pending.set(id, { resolve, reject }))
  // A failure during recording is reported by finish(); until then nobody is listening.
  result.catch(() => {})
  send({ type: 'start', id, ...options })
  return {
    push: pcm => send({ type: 'audio', id, pcm }, [pcm.buffer]),
    finish: () => {
      send({ type: 'finish', id })
      return result
    },
    cancel: () => {
      pending.get(id)?.reject(new Error('Cancelled'))
      pending.delete(id)
      send({ type: 'cancel', id })
    },
  }
}
