// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 the Daylik authors
// Daylik speech recognizer — a separate program from the Daylik app, see README.md.
import { ASR_SAMPLE_RATE, AsrEngine, type AsrTranscription } from './engine'
import { loadFiles, missingBytes, packageBytes, replaceOlder } from './files'
import type { FromRecognizer, ToRecognizer } from './protocol'
import { Resampler } from './resampler'

/** The recognizer's entry point. Audio enters this worker and only text leaves it. */

const reply = (message: FromRecognizer) => postMessage(message)

let engine: AsrEngine | null = null
let current: { id: number; transcription: AsrTranscription; resampler: Resampler } | null = null

async function replyStatus() {
  // Cache Storage can be unavailable (private mode, blocked storage): then the model isn't on the device.
  const bytes = await missingBytes().catch(packageBytes)
  reply({ type: 'status', cached: bytes === 0, downloadBytes: bytes })
}

/** Null when files are missing and `download` doesn't allow fetching them. */
async function loadEngine(download: boolean): Promise<AsrEngine | null> {
  if (engine) return engine
  let reason: 'download' | 'engine' = download ? 'download' : 'engine'
  try {
    const files = await loadFiles(download, fraction => reply({ type: 'progress', fraction }))
    if (!files) {
      await replyStatus()
      return null
    }
    reason = 'engine'
    engine = await AsrEngine.create(files.wasm, files.model, files.vad)
    reply({ type: 'loaded', saved: files.saved, olderBytes: files.olderBytes })
    return engine
  }
  catch (err) {
    reply({ type: 'load_failed', reason })
    throw err
  }
}

function drop() {
  current?.transcription.free()
  current = null
}

async function handle(message: ToRecognizer) {
  if (message.type === 'status') {
    await replyStatus()
    return
  }
  if (message.type === 'load' || message.type === 'download') {
    await loadEngine(message.type === 'download')
    return
  }
  if (message.type === 'replace_older') {
    reply({ type: 'loaded', ...await replaceOlder() })
    return
  }
  if (message.type === 'start') {
    const ready = await loadEngine(false)
    if (!ready) throw new Error('The model is not on the device')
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
