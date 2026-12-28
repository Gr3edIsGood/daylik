// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 the Daylik authors
// Daylik speech recognizer — a separate program from the Daylik app, see README.md.
import type { SpeechHints } from './protocol'

/**
 * Minimal binding to TinyASR's C API (include/tinyasr.h) compiled to WebAssembly.
 * Synchronous and heavy: runs inside worker.ts, never on the main thread.
 */

/** The model hears 16 kHz mono. */
export const ASR_SAMPLE_RATE = 16_000

/** 0 = the library's default beam width (4), the accurate setting. */
const DEFAULT_BEAM = 0
/** 0 = the library's default boost for context phrases. */
const DEFAULT_CONTEXT_SCORE = 0
const ERROR_BYTES = 512

interface Exports {
  memory: WebAssembly.Memory
  tinyasr_alloc(bytes: number): number
  tinyasr_dealloc(ptr: number, bytes: number): void
  tinyasr_load(asr: number, asrLen: number, vad: number, vadLen: number, err: number, errLen: number): number
  tinyasr_file_new(models: number, lang: number, beam: number, err: number, errLen: number): number
  tinyasr_file_set_context(file: number, title: number, description: number, caption: number, score: number): void
  tinyasr_file_push(file: number, pcm: number, samples: number): void
  tinyasr_file_finish(file: number): void
  tinyasr_file_next(file: number): number
  tinyasr_file_free(file: number): void
}

export class AsrEngine {
  private constructor(private readonly x: Exports, private readonly models: number) {}

  static async create(wasm: ArrayBuffer, model: ArrayBuffer, vad: ArrayBuffer): Promise<AsrEngine> {
    const { instance } = await WebAssembly.instantiate(wasm, { env: { now: () => performance.now() / 1000 } })
    const x = instance.exports as unknown as Exports
    const models = withBytes(x, new Uint8Array(model), (asr, asrLen) =>
      withBytes(x, new Uint8Array(vad), (vadPtr, vadLen) =>
        orThrow(x, (err, errLen) => x.tinyasr_load(asr, asrLen, vadPtr, vadLen, err, errLen))))
    return new AsrEngine(x, models)
  }

  start(lang: 'ru' | 'en', hints: SpeechHints): AsrTranscription {
    const { x } = this
    const file = withString(x, lang, langPtr =>
      orThrow(x, (err, errLen) => x.tinyasr_file_new(this.models, langPtr, DEFAULT_BEAM, err, errLen)))
    withString(x, hints.primary, title =>
      withString(x, hints.secondary, description =>
        x.tinyasr_file_set_context(file, title, description, 0, DEFAULT_CONTEXT_SCORE)))
    return new AsrTranscription(x, file)
  }
}

/** One recording. Audio is recognized as it is pushed, so little is left to do at finish(). */
export class AsrTranscription {
  private readonly words: string[] = []

  constructor(private readonly x: Exports, private readonly file: number) {}

  push(pcm: Float32Array) {
    if (!pcm.length) return
    const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
    withBytes(this.x, bytes, ptr => this.x.tinyasr_file_push(this.file, ptr, pcm.length))
    this.drain()
  }

  finish(): string {
    this.x.tinyasr_file_finish(this.file)
    this.drain()
    return this.words.join(' ')
  }

  free() {
    this.x.tinyasr_file_free(this.file)
  }

  private drain() {
    for (let ptr = this.x.tinyasr_file_next(this.file); ptr; ptr = this.x.tinyasr_file_next(this.file)) {
      for (const word of JSON.parse(readString(this.x, ptr)) as { text: string }[]) this.words.push(word.text)
    }
  }
}

function withBytes<T>(x: Exports, bytes: Uint8Array, use: (ptr: number, length: number) => T): T {
  const ptr = x.tinyasr_alloc(bytes.length)
  if (!ptr) throw new Error('TinyASR: out of memory')
  // A fresh view each time: the memory's buffer is replaced whenever it grows.
  new Uint8Array(x.memory.buffer, ptr, bytes.length).set(bytes)
  try {
    return use(ptr, bytes.length)
  }
  finally {
    x.tinyasr_dealloc(ptr, bytes.length)
  }
}

function withString<T>(x: Exports, text: string, use: (ptr: number) => T): T {
  return withBytes(x, new TextEncoder().encode(`${text}\0`), use)
}

function readString(x: Exports, ptr: number): string {
  const memory = new Uint8Array(x.memory.buffer)
  return new TextDecoder().decode(memory.subarray(ptr, memory.indexOf(0, ptr)))
}

/** Calls a constructor that returns NULL and fills `err` on failure. */
function orThrow(x: Exports, make: (err: number, errLen: number) => number): number {
  return withBytes(x, new Uint8Array(ERROR_BYTES), (err, errLen) => {
    const ptr = make(err, errLen)
    if (!ptr) throw new Error(`TinyASR: ${readString(x, err)}`)
    return ptr
  })
}
