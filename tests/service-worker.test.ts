import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeCaches, FakeLocks } from './fixtures/browser-storage'

/**
 * public/sw.js: a new version only waits, a window keeps working on the build
 * it was opened with, and old builds don't pile up on the device.
 */

const source = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8')
const buildId = (n: number) => `${n}`.repeat(8)
const shell = (n: number) => `daylik-shell-${buildId(n)}`

/** The files the server has right now: one release at a time, like the container. */
let server: Map<string, string>
let caches: FakeCaches
let locks: FakeLocks

const fetchFile = vi.fn(async (request: Request | string) => {
  const path = new URL(typeof request === 'string' ? request : request.url, 'https://app.test').pathname
  const body = server.get(path)
  return body === undefined ? new Response('', { status: 404 }) : new Response(body)
})

function release(n: number) {
  server = new Map([
    ['/', `<html>page ${n} buildId:"${buildId(n)}"</html>`],
    [`/_nuxt/page-${n}.js`, `chunk ${n}`],
    ['/pcm-worklet.js', `worklet ${n}`],
    ['/_nuxt/builds/latest.json', buildId(n)],
    [`/_nuxt/builds/meta/${buildId(n)}.json`, '{}'],
    ['/robots.txt', `robots ${n}`],
  ])
}

/** The worker of release `n`, as the build writes it. */
function worker(n: number) {
  const listeners = new Map<string, (event: unknown) => void>()
  const windows = [{ postMessage: vi.fn() }]
  const meta = { url: `_nuxt/builds/meta/${buildId(n)}.json`, revision: null }
  const manifest = [
    { url: `_nuxt/page-${n}.js`, revision: null },
    { url: 'pcm-worklet.js', revision: String(n) },
    { url: '_nuxt/builds/latest.json', revision: String(n) },
    meta, meta,
  ]
  const self = {
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => {}), matchAll: async () => windows },
  }
  const RequestAt = function (url: string, init: RequestInit) { return new Request(new URL(url, 'https://app.test'), init) }
  runInNewContext(source.replace(/(self\.)?__WB_MANIFEST/, JSON.stringify(manifest)), {
    self, caches, URL, Request: RequestAt, Promise, fetch: fetchFile, navigator: { locks }, location: { origin: 'https://app.test' },
  })
  const dispatch = async (type: string, event: object = {}) => {
    let work: Promise<unknown> | undefined
    listeners.get(type)!({ ...event, waitUntil: (p: Promise<unknown>) => { work = p } })
    await work
  }
  return {
    self, windows,
    install: () => dispatch('install'),
    activate: () => dispatch('activate'),
    message: (data: object, ports: unknown[] = []) => dispatch('message', { data, ports }),
    /** Null when the worker leaves the request to the browser. */
    async get(path: string, mode = 'cors') {
      let response: Promise<Response> | null = null
      listeners.get('fetch')!({
        request: { url: `https://app.test${path}`, method: 'GET', mode },
        respondWith: (r: Promise<Response>) => { response = r },
      })
      return response && (await (response as Promise<Response>)).text()
    },
  }
}

beforeEach(() => {
  caches = new FakeCaches(fetchFile)
  locks = new FakeLocks()
  release(1)
})

describe('installing a version', () => {
  it('stores the page and every file, even when the list repeats an entry', async () => {
    await worker(1).install()

    const stored = [...caches.stores.keys()].flatMap(name => caches.paths(name)!)
    expect(stored).toEqual(expect.arrayContaining(['/', '/_nuxt/page-1.js', '/pcm-worklet.js']))
    expect(stored).not.toContain('/_nuxt/builds/latest.json')
  })

  it('waits for the user: takes over only on request and never tells windows to reload', async () => {
    const next = worker(1)
    await next.install()
    expect(next.self.skipWaiting).not.toHaveBeenCalled()

    await next.message({ type: 'SKIP_WAITING' })
    expect(next.self.skipWaiting).toHaveBeenCalledTimes(1)

    await next.activate()
    expect(next.windows[0]!.postMessage).not.toHaveBeenCalled()
  })

  it('fails as a whole when a file is missing, leaving the previous version intact', async () => {
    await worker(1).install()
    release(2)
    server.delete('/_nuxt/page-2.js')

    await expect(worker(2).install()).rejects.toThrow()
    expect(await caches.keys()).toEqual([shell(1)])
  })

  it('fails when the server already answers with the page of another release', async () => {
    release(2)
    await expect(worker(1).install()).rejects.toThrow('another build')
    expect(await caches.keys()).toEqual([])
  })
})

describe('serving the app', () => {
  it('opens every route from the installed build after the server moved on, offline too', async () => {
    const current = worker(1)
    await current.install()
    release(2)
    expect(await current.get('/projects/abc', 'navigate')).toContain('page 1')

    server.clear()
    expect(await current.get('/?source=pwa', 'navigate')).toContain('page 1')
    expect(await current.get('/_nuxt/page-1.js')).toBe('chunk 1')
  })

  it('leaves the API, the speech model and plain files to the network', async () => {
    const current = worker(1)
    await current.install()
    release(2)
    expect(await current.get('/api/db/tasks')).toBeNull()
    expect(await current.get('/asr/39021c5/en-ru-uk.tzf.gz.bin')).toBeNull()
    expect(await current.get('/robots.txt', 'navigate')).toBe('robots 2')
    expect(await current.get('/_nuxt/builds/latest.json?1')).toBe(buildId(2))
  })
})

describe('builds kept on the device', () => {
  it('keeps the files of a window still open on the old build, then drops them', async () => {
    await worker(1).install()
    locks.held.add(shell(1))
    release(2)
    const next = worker(2)
    await next.install()
    await next.activate()

    expect(await next.get('/_nuxt/page-1.js')).toBe('chunk 1')
    expect(await next.get('/', 'navigate')).toContain('page 2')
    expect(await next.get('/pcm-worklet.js')).toBe('worklet 2')

    locks.held.clear()
    await next.message({ type: 'WINDOW_READY' })
    expect(await caches.keys()).toEqual([shell(2)])
  })

  it('leaves alone the speech model and a newer build that is still waiting', async () => {
    await caches.open('daylik-v5')
    await caches.open('daylik-asr-39021c5')
    const current = worker(1)
    await current.install()
    release(2)
    await worker(2).install()

    await current.activate()
    expect(await caches.keys()).toEqual(['daylik-asr-39021c5', shell(1), shell(2)])
  })
})
