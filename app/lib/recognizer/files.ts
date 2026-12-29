// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 the Daylik authors
// Daylik speech recognizer — a separate program from the Daylik app, see README.md.
import manifest from './manifest.json'

/**
 * TinyASR's files (WebAssembly + weights) and their on-device copy. They live
 * in their own Cache Storage entry, keyed by TinyASR version: app releases must
 * not make the user download the model again (the app's service worker keeps
 * every cache with this prefix).
 */
const CACHE_PREFIX = 'daylik-asr-'
const CACHE = CACHE_PREFIX + manifest.version
const BASE_URL = `/asr/${manifest.version}/`

// Smallest module using a relaxed SIMD instruction: tells which build this browser can run.
const RELAXED_SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0,
  65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11,
])

function neededFiles() {
  const { wasm, wasmRelaxed, model, vad } = manifest.files
  return [WebAssembly.validate(RELAXED_SIMD_PROBE) ? wasmRelaxed : wasm, model, vad] as const
}

export function downloadBytes(): number {
  return neededFiles().reduce((sum, file) => sum + file.bytes, 0)
}

export async function isCached(): Promise<boolean> {
  if (!await caches.has(CACHE)) return false
  const cache = await caches.open(CACHE)
  const hits = await Promise.all(neededFiles().map(file => cache.match(BASE_URL + file.name)))
  return hits.every(Boolean)
}

/** Reads the files from the device, downloading what is missing. `onProgress` fires only for downloads. */
export async function loadFiles(onProgress: (fraction: number) => void): Promise<{ wasm: ArrayBuffer; model: ArrayBuffer; vad: ArrayBuffer }> {
  const cache = await caches.open(CACHE)
  const total = downloadBytes()
  let loaded = 0

  const [wasm, model, vad] = await Promise.all(neededFiles().map(async (file) => {
    const url = BASE_URL + file.name
    const cached = await cache.match(url)
    if (cached) {
      loaded += file.bytes
      return cached.arrayBuffer()
    }
    const bytes = await download(url, file.bytes, (n) => { loaded += n; onProgress(loaded / total) })
    // A full disk or private mode must not stop this session from working.
    await cache.put(url, new Response(bytes)).catch(err => console.warn('[recognizer] model not cached:', err))
    return bytes
  }))

  const stale = (await caches.keys()).filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE)
  await Promise.all(stale.map(key => caches.delete(key)))

  return { wasm: wasm!, model: await gunzip(model!), vad: await gunzip(vad!) }
}

async function download(url: string, size: number, onChunk: (bytes: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`)
  const out = new Uint8Array(size)
  let offset = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (offset + value.length > size) throw new Error(`${url}: larger than expected`)
    out.set(value, offset)
    offset += value.length
    onChunk(value.length)
  }
  if (offset !== size) throw new Error(`${url}: ${offset} of ${size} bytes`)
  return out.buffer
}

function gunzip(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}
