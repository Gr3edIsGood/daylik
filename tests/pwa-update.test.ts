import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The app's side of an update: a new version is offered, and only the window
 * where the user pressed «Update» reloads — once, after the new worker is in charge.
 */

// Vue is not a direct dependency; plain boxes stand in for its reactivity, as in useAssistant.test.ts.
const { ref } = vi.hoisted(() => ({ ref: <T>(value: T) => ({ value }) }))
vi.mock('vue', () => ({ ref }))
vi.mock('@vueuse/core', () => ({ useOnline: () => ref(true) }))

class FakeWorker extends EventTarget {
  readonly received: string[] = []
  constructor(readonly build: string | null, public state = 'installed') { super() }

  postMessage(message: { type: string }, ports: MessagePort[] = []) {
    this.received.push(message.type)
    if (message.type === 'GET_BUILD' && this.build) ports[0]!.postMessage(this.build)
  }

  become(state: string) {
    this.state = state
    this.dispatchEvent(new Event('statechange'))
  }
}

class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null
  waiting: FakeWorker | null = null
  update = vi.fn(async () => {})
}

const reload = vi.fn()
const fetchLatest = vi.fn()
let container: EventTarget & { controller: FakeWorker | null; register: ReturnType<typeof vi.fn> }
let registration: FakeRegistration
let hooks: Map<string, () => Promise<void>>

/** Opens a window running `build` and returns what its update banner works with. */
async function openWindow(build = 'r1', readyState = 'complete') {
  vi.resetModules()
  vi.stubGlobal('document', Object.assign(new EventTarget(), { readyState, visibilityState: 'visible' }))
  vi.stubGlobal('useRuntimeConfig', () => ({ app: { buildId: build } }))
  const pwa = await import('../app/composables/usePwa')
  const speech = await import('../app/lib/speechRecognizer')
  const { default: plugin } = await import('../app/plugins/pwa-register.client')
  ;(plugin as unknown as (app: object) => void)({ hook: (name: string, fn: () => Promise<void>) => hooks.set(name, fn) })
  await settle()
  return { ...pwa.usePwa(), duringRecording: pwa.duringRecording, asrModelState: speech.asrModelState, asrReplacing: speech.asrReplacing }
}

/** Lets promises and message channels run; timers in these tests are real. */
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

async function installUpdate(build = 'r2') {
  const next = new FakeWorker(build, 'installing')
  registration.installing = next
  registration.dispatchEvent(new Event('updatefound'))
  registration.installing = null
  registration.waiting = next
  next.become('installed')
  await settle()
  return next
}

beforeEach(() => {
  reload.mockReset()
  fetchLatest.mockReset()
  hooks = new Map()
  registration = new FakeRegistration()
  container = Object.assign(new EventTarget(), {
    controller: new FakeWorker('r1', 'activated') as FakeWorker | null,
    register: vi.fn(async () => registration),
  })
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { reload } }))
  vi.stubGlobal('navigator', { serviceWorker: container, locks: { request: vi.fn((_name, _options, hold) => hold()) } })
  // The HTTP cache cleanup is done; http-cache-cleanup.test.ts covers it.
  vi.stubGlobal('localStorage', { getItem: () => '1' })
  vi.stubGlobal('defineNuxtPlugin', (setup: unknown) => setup)
  vi.stubGlobal('$fetch', fetchLatest)
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('readonly', <T>(value: T) => value)
  vi.stubGlobal('computed', <T>(get: () => T) => ({ get value() { return get() } }))
  vi.stubGlobal('setInterval', vi.fn())
})

afterEach(() => { vi.unstubAllGlobals() })

describe('looking for a new version', () => {
  it('starts in a window that has already finished loading', async () => {
    await openWindow('r1', 'complete')
    expect(container.register).toHaveBeenCalledTimes(1)
    expect(setInterval).toHaveBeenCalledTimes(1)
  })

  it('offers the version that is ready without touching the window', async () => {
    const app = await openWindow()
    expect(app.needRefresh.value).toBe(false)

    const next = await installUpdate()
    container.dispatchEvent(Object.assign(new Event('message'), { data: { type: 'SW_UPDATED' } }))

    expect(app.needRefresh.value).toBe(true)
    expect(next.received).not.toContain('SKIP_WAITING')
    expect(reload).not.toHaveBeenCalled()
  })

  it('offers a version that was waiting before the window opened', async () => {
    registration.waiting = new FakeWorker('r2')
    expect((await openWindow()).needRefresh.value).toBe(true)
  })

  it('offers nothing when the waiting worker is the version already on screen', async () => {
    // A window opened under a worker from before the offer gets the new page straight from the server.
    container.controller = new FakeWorker(null, 'activated')
    registration.waiting = new FakeWorker('r2')
    expect((await openWindow('r2')).needRefresh.value).toBe(false)
  })

  it('stays quiet about a version the user put off, until the next one', async () => {
    const app = await openWindow()
    await installUpdate('r2')
    app.dismissUpdate()
    container.dispatchEvent(new Event('controllerchange'))
    await settle()
    expect(app.needRefresh.value).toBe(false)

    await installUpdate('r3')
    expect(app.needRefresh.value).toBe(true)
  })

  it('offers the new version when a page of the old one is gone from the server', async () => {
    const app = await openWindow()
    fetchLatest.mockResolvedValue({ id: 'r1' })
    await hooks.get('app:chunkError')!()
    expect(app.needRefresh.value).toBe(false)

    fetchLatest.mockResolvedValue({ id: 'r2' })
    await hooks.get('app:chunkError')!()
    expect(app.needRefresh.value).toBe(true)
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('pressing «Update»', () => {
  it('reloads once, after the new worker took over, however often it is pressed', async () => {
    const app = await openWindow()
    const next = await installUpdate()
    app.update()
    app.update()
    await settle()
    expect(next.received.filter(type => type === 'SKIP_WAITING')).toHaveLength(1)
    expect(reload).not.toHaveBeenCalled()

    next.become('activating')
    container.dispatchEvent(new Event('controllerchange'))
    next.become('activated')
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('does nothing during a recording or a model download, and does not reload later by itself', async () => {
    const app = await openWindow()
    const next = await installUpdate()
    let stop!: (text: string) => void
    const recording = app.duringRecording(new Promise<string>((resolve) => { stop = resolve }))
    await app.update()
    expect(app.updateBlocked.value).toBe(true)

    stop('text')
    expect(await recording).toBe('text')
    app.asrModelState.value = 'downloading'
    await app.update()
    app.asrModelState.value = 'ready'
    app.asrReplacing.value = true
    await app.update()
    app.asrReplacing.value = false
    await settle()
    expect(app.updateBlocked.value).toBe(false)
    expect(next.received).not.toContain('SKIP_WAITING')
    expect(reload).not.toHaveBeenCalled()

    app.update()
    next.become('activated')
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('spares a recording started while the worker was taking over', async () => {
    const app = await openWindow()
    const next = await installUpdate()
    app.update()
    app.duringRecording(new Promise(() => {}))
    next.become('activated')
    await settle()
    expect(reload).not.toHaveBeenCalled()
    expect(app.updateBlocked.value).toBe(true)
  })

  it('can be pressed again when a newer version replaced the waiting one', async () => {
    const app = await openWindow()
    const replaced = await installUpdate('r2')
    app.update()
    replaced.become('redundant')
    await settle()
    expect(app.updateFailed.value).toBe(true)
    expect(reload).not.toHaveBeenCalled()

    const next = await installUpdate('r3')
    app.update()
    next.become('activated')
    await settle()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('leaves other windows alone: they get the offer and reload on their own press', async () => {
    const app = await openWindow()
    // Accepted in another window: the new worker now controls this one as well.
    container.controller = new FakeWorker('r2', 'activated')
    container.dispatchEvent(new Event('controllerchange'))
    await settle()
    expect(reload).not.toHaveBeenCalled()
    expect(app.needRefresh.value).toBe(true)

    await app.update()
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
