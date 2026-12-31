// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 the Daylik authors
// Daylik speech recognizer — a separate program from the Daylik app, see README.md.
import manifest from './manifest.json'

/**
 * TinyASR's files (WebAssembly + weights) and their on-device copy: the package.
 * It lives in its own Cache Storage entry, keyed by TinyASR version: app releases
 * must not make the user download the model again (the app's service worker keeps
 * every cache with this prefix). The package counts as present only when every
 * file is there in full, and an older one goes away only for a complete new one.
 */
const CACHE_PREFIX = 'daylik-asr-'
const CACHE = CACHE_PREFIX + manifest.version
const BASE_URL = `/asr/${manifest.version}/`

// Smallest module using a relaxed SIMD instruction: tells which build this browser can run.
const RELAXED_SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0,
  65, 1, 253, 15, 65, 2, 253, 15, 253, 128, 2, 11,
])

interface PackageFile { name: string; bytes: number; sha256: string }
/** Where a needed file is now: `blob` is null when only a download can bring it. */
interface Located { file: PackageFile; blob: Blob | null; saved: boolean }
interface Fetched { file: PackageFile; bytes: ArrayBuffer }

export interface LoadedFiles {
  wasm: ArrayBuffer
  model: ArrayBuffer
  vad: ArrayBuffer
  /** False when the browser refused to keep the files: they work until the app is closed. */
  saved: boolean
}

function neededFiles(): PackageFile[] {
  const { wasm, wasmRelaxed, model, vad } = manifest.files
  return [WebAssembly.validate(RELAXED_SIMD_PROBE) ? wasmRelaxed : wasm, model, vad]
}

export function packageBytes(): number {
  return neededFiles().reduce((sum, file) => sum + file.bytes, 0)
}

/** How much of the package is still to be downloaded; 0 when it's on the device. */
export async function missingBytes(): Promise<number> {
  return sumMissing(await locate())
}

/**
 * Reads the files from the device. What is missing is downloaded only with
 * `download`; without it the result is null. `onProgress` fires only for downloads.
 */
export async function loadFiles(download: boolean, onProgress: (fraction: number) => void): Promise<LoadedFiles | null> {
  const found = await locate()
  if (found.every(({ saved }) => saved)) {
    await dropPackages(await olderPackages())
    return unpack(await Promise.all(found.map(({ blob }) => blob!.arrayBuffer())), true)
  }
  if (!download && sumMissing(found)) return null

  // One window at a time: the next one finds the finished package instead of fetching it again.
  const { buffers, saved } = await navigator.locks.request(CACHE, async () => {
    const located = await locate()
    const buffers = await fetchMissing(located, onProgress)
    const saved = await save(located.flatMap(({ file, saved }, i) => (saved ? [] : [{ file, bytes: buffers[i]! }])))
    if (saved) await dropPackages(await olderPackages())
    return { buffers, saved }
  })
  return unpack(buffers, saved)
}

async function unpack([wasm, model, vad]: ArrayBuffer[], saved: boolean): Promise<LoadedFiles> {
  return { wasm: wasm!, model: await gunzip(model!), vad: await gunzip(vad!), saved }
}

// ── Finding the files on the device ──────────────────────────────────────────

const sumMissing = (located: Located[]) => located.reduce((sum, { file, blob }) => sum + (blob ? 0 : file.bytes), 0)

async function locate(): Promise<Located[]> {
  const packages = await packageNames()
  const own = packages.includes(CACHE) ? await caches.open(CACHE) : null
  const others = await Promise.all(packages.filter(name => name !== CACHE).map(name => caches.open(name)))
  return Promise.all(neededFiles().map(async (file) => {
    const blob = own && await wholeFile(own, BASE_URL + file.name, file)
    if (blob) return { file, blob, saved: true }
    return { file, blob: await sameFile(others, file), saved: false }
  }))
}

async function wholeFile(cache: Cache, key: string | Request, file: PackageFile): Promise<Blob | null> {
  const blob = await (await cache.match(key))?.blob()
  return blob?.size === file.bytes ? blob : null
}

/** A new TinyASR version may ship some files unchanged; those are already here. */
async function sameFile(packages: Cache[], file: PackageFile): Promise<Blob | null> {
  for (const cache of packages) {
    const key = (await cache.keys()).find(({ url }) => url.endsWith(`/${file.name}`))
    const blob = key && await wholeFile(cache, key, file)
    if (blob && await isIntact(await blob.arrayBuffer(), file)) return blob
  }
  return null
}

async function isIntact(bytes: ArrayBuffer, file: PackageFile): Promise<boolean> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') === file.sha256
}

// ── Downloading ──────────────────────────────────────────────────────────────

async function fetchMissing(located: Located[], onProgress: (fraction: number) => void): Promise<ArrayBuffer[]> {
  const total = sumMissing(located)
  let loaded = 0
  const onChunk = (bytes: number) => { loaded += bytes; onProgress(loaded / total) }
  // One failure ends the attempt: the other downloads must not go on in the background.
  const abort = new AbortController()
  try {
    return await Promise.all(located.map(async ({ file, blob }) => {
      if (blob) return blob.arrayBuffer()
      return await fromHttpCache(file, onChunk) ?? fromNetwork(file, onChunk, abort.signal)
    }))
  }
  catch (err) {
    abort.abort()
    throw err
  }
}

/** Earlier app releases left a copy in the browser's HTTP cache as well. Never touches the network. */
async function fromHttpCache(file: PackageFile, onChunk: (bytes: number) => void): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(BASE_URL + file.name, { cache: 'only-if-cached', mode: 'same-origin' })
    const bytes = res.ok ? await res.arrayBuffer() : null
    if (bytes?.byteLength !== file.bytes || !await isIntact(bytes, file)) return null
    onChunk(file.bytes)
    return bytes
  }
  catch {
    return null
  }
}

async function fromNetwork(file: PackageFile, onChunk: (bytes: number) => void, signal: AbortSignal): Promise<ArrayBuffer> {
  const url = BASE_URL + file.name
  // The response is 'immutable' for the CDN; the browser would keep a second copy of it next to Cache Storage.
  const res = await fetch(url, { cache: 'no-store', signal })
  if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`)
  const out = new Uint8Array(file.bytes)
  let offset = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (offset + value.length > file.bytes) throw new Error(`${url}: larger than expected`)
    out.set(value, offset)
    offset += value.length
    onChunk(value.length)
  }
  if (offset !== file.bytes) throw new Error(`${url}: ${offset} of ${file.bytes} bytes`)
  if (!await isIntact(out.buffer, file)) throw new Error(`${url}: SHA-256 mismatch`)
  return out.buffer
}

// ── Saving ───────────────────────────────────────────────────────────────────

/** Completes the package on the device, or takes back what it wrote and returns false. */
async function save(files: Fetched[]): Promise<boolean> {
  if (!files.length) return true
  const cache = await caches.open(CACHE)
  // The largest first: if it doesn't fit, nothing else needs writing.
  const queue = files.toSorted((a, b) => b.file.bytes - a.file.bytes)
  const write = async () => {
    for (const { file, bytes } of queue) await cache.put(BASE_URL + file.name, new Response(bytes))
  }
  try {
    await write().catch(async (err) => {
      // This version can't run an older package. With the new one complete in
      // memory the old one may give way, but only when that frees enough space.
      if (err.name !== 'QuotaExceededError' || !await fitsWithoutOlder(files)) throw err
      await dropPackages(await olderPackages())
      await write()
    })
    return true
  }
  catch (err) {
    // A full disk or private mode must not stop this session from working.
    console.warn('[recognizer] model not saved:', err)
    await Promise.all(files.map(({ file }) => cache.delete(BASE_URL + file.name)))
    if (!(await cache.keys()).length) await caches.delete(CACHE)
    return false
  }
}

async function fitsWithoutOlder(files: Fetched[]): Promise<boolean> {
  let freed = 0
  for (const name of await olderPackages()) {
    const cache = await caches.open(name)
    for (const key of await cache.keys()) freed += (await (await cache.match(key))!.blob()).size
  }
  const { quota = 0, usage = 0 } = await navigator.storage.estimate()
  const needed = files.reduce((sum, { file }) => sum + file.bytes, 0)
  return freed > 0 && usage - freed + needed <= quota
}

async function packageNames(): Promise<string[]> {
  return (await caches.keys()).filter(name => name.startsWith(CACHE_PREFIX))
}

/** Created before ours: a window still open on an earlier release must not delete a newer package. */
async function olderPackages(): Promise<string[]> {
  const names = await packageNames()
  return names.slice(0, Math.max(0, names.indexOf(CACHE)))
}

function dropPackages(names: string[]) {
  return Promise.all(names.map(name => caches.delete(name)))
}

function gunzip(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}
