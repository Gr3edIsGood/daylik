import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FromRecognizer, ToRecognizer } from '../app/lib/recognizer/protocol'
import { FakeCaches, FakeLocks } from './fixtures/browser-storage'

/**
 * The speech model on the device, seen through the recognizer's messages: one
 * complete copy, kept across releases, never downloaded without consent.
 */

const createEngine = vi.fn()
vi.mock('../app/lib/recognizer/engine', () => ({ ASR_SAMPLE_RATE: 16_000, AsrEngine: { create: createEngine } }))

const MODEL = 'model.bin'
type Files = Record<'wasm' | 'wasmRelaxed' | 'model' | 'vad', { name: string; data: Buffer }>

const files = (model: string): Files => ({
  wasm: { name: 'plain.wasm', data: Buffer.from('wasm') },
  wasmRelaxed: { name: 'relaxed.wasm', data: Buffer.from('wasm') },
  // Stored uncompressed, so sizes are predictable: about 1000 bytes.
  model: { name: MODEL, data: gzipSync(model.repeat(1000 / model.length), { level: 0 }) },
  vad: { name: 'vad.bin', data: gzipSync('vad') },
})
const V1 = files('a')
const V2 = files('b')
const size = (...of: { data: Buffer }[]) => of.reduce((sum, { data }) => sum + data.length, 0)
const fullSize = (f: Files) => size(f.wasm, f.model, f.vad)

let caches: FakeCaches
let locks: FakeLocks
let httpCache: Map<string, Buffer>
/** Files the server was really asked for. */
let network: string[]
let broken: Set<string>

function serve(url: string): Buffer {
  const [version, name] = url.split('/').slice(-2)
  return Object.values(version === 'v2' ? V2 : V1).find(file => file.name === name)!.data
}

/** fetch() with the browser's HTTP cache in front of an 'immutable' server. */
const browserFetch = async (url: string, { cache = 'default' }: RequestInit = {}) => {
  const kept = cache === 'no-store' ? undefined : httpCache.get(url)
  if (kept) return new Response(new Uint8Array(kept))
  if (cache === 'only-if-cached') throw new TypeError('Failed to fetch')
  network.push(url.split('/').at(-1)!)
  if (broken.has(url.split('/').at(-1)!)) throw new TypeError('Connection lost')
  const data = serve(url)
  if (cache !== 'no-store') httpCache.set(url, data)
  return new Response(new Uint8Array(data))
}

/** Starts the recognizer's worker as release code with this package version would. */
async function startWorker(version: 'v1' | 'v2' = 'v1') {
  const package_ = version === 'v2' ? V2 : V1
  vi.resetModules()
  vi.doMock('../app/lib/recognizer/manifest.json', () => ({
    default: {
      version,
      files: Object.fromEntries(Object.entries(package_).map(([key, { name, data }]) =>
        [key, { name, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') }])),
    },
  }))
  const replies: FromRecognizer[] = []
  let receive!: (event: { data: ToRecognizer }) => void
  vi.stubGlobal('postMessage', (message: FromRecognizer) => replies.push(message))
  vi.stubGlobal('addEventListener', (_type: string, listener: typeof receive) => { receive = listener })
  await import('../app/lib/recognizer/worker')
  const send = (data: ToRecognizer) => receive({ data })
  const ask = async (message: ToRecognizer, answer: FromRecognizer['type'][]) => {
    const from = replies.length
    send(message)
    return vi.waitFor(() => {
      const reply = replies.slice(from).find(r => answer.includes(r.type))
      if (!reply) throw new Error(`no ${answer} in reply to ${message.type}`)
      return reply
    })
  }
  return {
    send, replies,
    status: () => ask({ type: 'status' }, ['status']),
    load: () => ask({ type: 'load' }, ['loaded', 'load_failed', 'status']),
    download: () => ask({ type: 'download' }, ['loaded', 'load_failed']),
    replaceOlder: () => ask({ type: 'replace_older' }, ['loaded']),
  }
}

const packagePaths = (version: string) => ['model.bin', 'relaxed.wasm', 'vad.bin'].map(name => `/asr/${version}/${name}`)

/** A complete package as releases before this change left it. */
async function storeEarlierPackage(version = 'v1', skip?: string) {
  const cache = await caches.open(`daylik-asr-${version}`)
  const package_ = version === 'v2' ? V2 : V1
  for (const { name, data } of [package_.wasmRelaxed, package_.model, package_.vad]) {
    if (name !== skip) await cache.put(`/asr/${version}/${name}`, new Response(new Uint8Array(data)))
  }
}

beforeEach(() => {
  caches = new FakeCaches(async () => new Response())
  locks = new FakeLocks()
  httpCache = new Map()
  network = []
  broken = new Set()
  createEngine.mockReset().mockResolvedValue({})
  vi.stubGlobal('caches', caches)
  vi.stubGlobal('fetch', browserFetch)
  // As in Chrome: the reported quota is not the real one.
  vi.stubGlobal('navigator', { locks, storage: { estimate: async () => ({ quota: caches.usage() + 10 * 2 ** 30, usage: caches.usage() }) } })
  vi.spyOn(WebAssembly, 'validate').mockReturnValue(true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a new installation', () => {
  it('keeps one complete copy and nothing in the HTTP cache', async () => {
    const worker = await startWorker()
    expect(await worker.status()).toEqual({ type: 'status', cached: false, downloadBytes: fullSize(V1) })
    expect(await worker.download()).toMatchObject({ type: 'loaded' })

    expect(caches.paths('daylik-asr-v1')).toEqual(packagePaths('v1'))
    expect([...httpCache.keys()]).toEqual([])
    expect(await (await startWorker()).status()).toEqual({ type: 'status', cached: true, downloadBytes: 0 })
  })

  it('says the model is not saved when the browser refuses, and leaves nothing behind', async () => {
    caches.quota = 500
    expect(await (await startWorker()).download()).toEqual({ type: 'loaded', saved: false, olderBytes: 0 })
    expect(caches.usage()).toBe(0)
  })

  it('counts an interrupted download as missing and leaves nothing behind', async () => {
    broken.add(MODEL)
    const worker = await startWorker()
    expect(await worker.download()).toEqual({ type: 'load_failed', reason: 'download' })
    expect(caches.usage()).toBe(0)

    broken.clear()
    expect(await worker.download()).toMatchObject({ type: 'loaded', saved: true })
  })

  it('downloads once when two windows ask at the same time', async () => {
    const first = await startWorker()
    // Replies of both arrive here: the workers share this test's postMessage.
    const second = await startWorker()
    first.send({ type: 'download' })
    second.send({ type: 'download' })
    await vi.waitFor(() => expect(second.replies.filter(({ type }) => type === 'loaded')).toHaveLength(2))
    expect(network.filter(name => name === MODEL)).toHaveLength(1)
    expect(caches.paths('daylik-asr-v1')).toEqual(packagePaths('v1'))
  })
})

describe('a model from an earlier release', () => {
  it('is used as it is, without the network', async () => {
    await storeEarlierPackage()
    const worker = await startWorker()
    expect(await worker.status()).toMatchObject({ cached: true })
    expect(await worker.load()).toMatchObject({ type: 'loaded' })
    expect(network).toEqual([])
  })

  it('needs only the file that never got saved', async () => {
    await storeEarlierPackage('v1', MODEL)
    const worker = await startWorker()
    expect(await worker.status()).toEqual({ type: 'status', cached: false, downloadBytes: size(V1.model) })
    await worker.download()
    expect(network).toEqual([MODEL])
  })

  it('takes the copy left in the HTTP cache instead of downloading', async () => {
    await storeEarlierPackage('v1', MODEL)
    httpCache.set(`/asr/v1/${MODEL}`, V1.model.data)
    expect(await (await startWorker()).download()).toMatchObject({ type: 'loaded', saved: true })
    expect(network).toEqual([])
  })

  it('does not count a truncated file as the model', async () => {
    await storeEarlierPackage()
    await (await caches.open('daylik-asr-v1')).put(`/asr/v1/${MODEL}`, new Response('half'))
    expect(await (await startWorker()).status()).toMatchObject({ cached: false })
  })

  it('stays when recognition fails to start, so another try needs no download', async () => {
    await storeEarlierPackage()
    createEngine.mockRejectedValueOnce(new Error('out of memory'))
    const worker = await startWorker()
    expect(await worker.load()).toEqual({ type: 'load_failed', reason: 'engine' })
    expect(await worker.load()).toMatchObject({ type: 'loaded', saved: true })
    expect(network).toEqual([])
  })
})

describe('a release with a new package version', () => {
  beforeEach(() => storeEarlierPackage('v1'))

  it('downloads only on request and only what changed, then drops the old package', async () => {
    const worker = await startWorker('v2')
    expect(await worker.status()).toEqual({ type: 'status', cached: false, downloadBytes: size(V2.model) })
    expect(await worker.load()).toMatchObject({ type: 'status', cached: false })
    expect(network).toEqual([])

    expect(await worker.download()).toEqual({ type: 'loaded', saved: true, olderBytes: 0 })
    expect(network).toEqual([MODEL])
    expect(await caches.keys()).toEqual(['daylik-asr-v2'])
    expect(caches.paths('daylik-asr-v2')).toEqual(packagePaths('v2'))
  })

  it('keeps the old package when the download fails', async () => {
    broken.add(MODEL)
    expect(await (await startWorker('v2')).download()).toMatchObject({ type: 'load_failed' })
    expect(await caches.keys()).toEqual(['daylik-asr-v1'])
    expect(await (await startWorker('v1')).status()).toMatchObject({ cached: true })
  })

  it.each([
    ['even one package no longer fits', () => 500],
    ['only one package fits', () => fullSize(V2) + 100],
  ])('keeps the old package when the new one could not be saved: %s', async (_case, quota) => {
    caches.quota = quota()
    const reply = await (await startWorker('v2')).download()
    expect(await caches.keys()).toEqual(['daylik-asr-v1'])
    expect(caches.paths('daylik-asr-v1')).toEqual(packagePaths('v1'))
    expect(reply).toEqual({ type: 'loaded', saved: false, olderBytes: fullSize(V1) })
    expect(await (await startWorker('v1')).status()).toMatchObject({ cached: true })
  })

  it('gives up the old package on request and saves the new one without another download', async () => {
    caches.quota = fullSize(V2) + 100
    const worker = await startWorker('v2')
    await worker.download()
    expect(await worker.replaceOlder()).toEqual({ type: 'loaded', saved: true, olderBytes: 0 })
    expect(network).toEqual([MODEL])
    expect(await caches.keys()).toEqual(['daylik-asr-v2'])
    expect(await (await startWorker('v2')).status()).toMatchObject({ cached: true })
  })

  it('still says the model is not saved when giving up the old package was not enough', async () => {
    caches.quota = 500
    const worker = await startWorker('v2')
    await worker.download()
    expect(await worker.replaceOlder()).toEqual({ type: 'loaded', saved: false, olderBytes: 0 })
    expect(caches.usage()).toBe(0)
  })

  it('does not offer to give up the old package when space is not the problem', async () => {
    const open = caches.open.bind(caches)
    vi.spyOn(caches, 'open').mockImplementation(async (name) => {
      const cache = await open(name)
      return name === 'daylik-asr-v2' ? { ...cache, put: async () => { throw new DOMException('disk error', 'UnknownError') } } : cache
    })
    expect(await (await startWorker('v2')).download()).toEqual({ type: 'loaded', saved: false, olderBytes: 0 })
    expect(await caches.keys()).toEqual(['daylik-asr-v1'])
  })

  it('keeps the old package when the saved copy of the new one reads back damaged', async () => {
    const open = caches.open.bind(caches)
    vi.spyOn(caches, 'open').mockImplementation(async (name) => {
      const cache = await open(name)
      if (name !== 'daylik-asr-v2') return cache
      return { ...cache, put: async (key, response) => cache.put(key, new Response(new Uint8Array((await response.arrayBuffer()).byteLength))) }
    })
    expect(await (await startWorker('v2')).download()).toMatchObject({ type: 'loaded', saved: false })
    expect(await caches.keys()).toEqual(['daylik-asr-v1'])
  })

  it('survives a window still open on the earlier release', async () => {
    await storeEarlierPackage('v2')
    expect(await (await startWorker('v1')).load()).toMatchObject({ type: 'loaded' })
    expect(caches.paths('daylik-asr-v2')).toEqual(packagePaths('v2'))
  })
})
