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

/** `missing`: needs a download the user hasn't agreed to yet. */
export type AsrModelState = 'checking' | 'missing' | 'downloading' | 'ready'

export const asrModelState = ref<AsrModelState>('checking')
/** Size of the model download; known once the state leaves 'checking'. */
export const asrDownloadBytes = ref(0)
/** 0..1 while downloading. */
export const asrProgress = ref(0)
export const asrDownloadFailed = ref(false)

let worker: Worker | null = null
let recordingSeq = 0
const pending = new Map<number, { resolve: (text: string) => void; reject: (err: Error) => void }>()
let statusCheck: Promise<void> | null = null
let statusDone: (() => void) | null = null

function send(message: ToRecognizer, transfer: Transferable[] = []) {
  worker ??= createWorker()
  worker.postMessage(message, transfer)
}

function createWorker(): Worker {
  const created = new Worker(new URL('./recognizer/worker.ts', import.meta.url), { type: 'module' })
  created.addEventListener('message', (event: MessageEvent<FromRecognizer>) => {
    const message = event.data
    switch (message.type) {
      case 'status':
        asrDownloadBytes.value = message.downloadBytes
        finishCheck(message.cached ? 'ready' : 'missing')
        // A model already on the device starts loading so the first recording doesn't wait.
        if (message.cached) send({ type: 'load' })
        break
      case 'progress':
        // Also covers a model the browser evicted after we saw it.
        asrModelState.value = 'downloading'
        asrProgress.value = message.fraction
        break
      case 'loaded':
        asrModelState.value = 'ready'
        break
      case 'load_failed':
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
    dropWorker()
    if (asrModelState.value === 'downloading') {
      asrModelState.value = 'missing'
      asrDownloadFailed.value = true
    }
    if (asrModelState.value === 'checking') {
      finishCheck('missing')
      statusCheck = null
    }
  })
  return created
}

function finishCheck(state: AsrModelState) {
  if (asrModelState.value === 'checking') asrModelState.value = state
  statusDone?.()
  statusDone = null
}

function dropWorker() {
  worker?.terminate()
  worker = null
  for (const { reject } of pending.values()) reject(new Error('Recognition stopped'))
  pending.clear()
}

/** Resolves the initial state (is the model on the device?). Safe to call repeatedly. */
export function checkAsrModel(): Promise<void> {
  if (asrModelState.value !== 'checking') return Promise.resolve()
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
  // Otherwise the browser may evict the model when the disk fills up.
  navigator.storage?.persist?.()
  send({ type: 'load' })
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
