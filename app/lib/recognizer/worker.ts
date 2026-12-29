// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 the Daylik authors
// Daylik speech recognizer — a separate program from the Daylik app, see README.md.
import { ASR_SAMPLE_RATE, AsrEngine, type AsrTranscription } from './engine'
import { downloadBytes, isCached, loadFiles } from './files'
import type { FromRecognizer, ToRecognizer } from './protocol'
import { Resampler } from './resampler'

/** The recognizer's entry point. Audio enters this worker and only text leaves it. */

const reply = (message: FromRecognizer) => postMessage(message)

let engine: Promise<AsrEngine> | null = null
let current: { id: number; transcription: AsrTranscription; resampler: Resampler } | null = null

function loadEngine(): Promise<AsrEngine> {
  engine ??= loadFiles(fraction => reply({ type: 'progress', fraction }))
    .then(files => AsrEngine.create(files.wasm, files.model, files.vad))
    .then((ready) => { reply({ type: 'loaded' }); return ready })
    .catch((err) => { engine = null; reply({ type: 'load_failed' }); throw err })
  return engine
}

function drop() {
  current?.transcription.free()
  current = null
}

async function handle(message: ToRecognizer) {
  if (message.type === 'status') {
    // Cache Storage can be unavailable (private mode, blocked storage): then the model isn't on the device.
    reply({ type: 'status', cached: await isCached().catch(() => false), downloadBytes: downloadBytes() })
    return
  }
  if (message.type === 'load') {
    await loadEngine()
    return
  }
  if (message.type === 'start') {
    const ready = await loadEngine()
    drop()
    current = {
      id: message.id,
      transcription: ready.start(message.lang, message.hints),
      resampler: new Resampler(message.sampleRate, ASR_SAMPLE_RATE),
    }
    return
  }
  // The recording already failed or was cancelled; its queued audio is moot.
  if (current?.id !== message.id) return

  if (message.type === 'audio') {
    current.transcription.push(current.resampler.push(message.pcm))
  }
  else if (message.type === 'finish') {
    const text = current.transcription.finish()
    drop()
    reply({ type: 'text', id: message.id, text })
  }
  else {
    drop()
  }
}

// One message at a time: audio that arrives while the model loads waits its turn.
let queue = Promise.resolve()
addEventListener('message', (event: MessageEvent<ToRecognizer>) => {
  const message = event.data
  queue = queue.then(() => handle(message)).catch((err) => {
    console.error('[recognizer]', err)
    if (!('id' in message)) return
    current = null
    reply({ type: 'failed', id: message.id })
  })
})
