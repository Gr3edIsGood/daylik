import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FromRecognizer, ToRecognizer } from '../app/lib/recognizer/protocol'

/** What the app makes of the recognizer: a worker that didn't start is not a missing model. */

// Vue is not a direct dependency; these tests only read state.
vi.mock('vue', () => ({ ref: <T>(value: T) => ({ value }) }))

class FakeWorker extends EventTarget {
  static all: FakeWorker[] = []
  readonly received: ToRecognizer[] = []
  terminated = false
  constructor() { super(); FakeWorker.all.push(this) }
  postMessage(message: ToRecognizer) { this.received.push(message) }
  terminate() { this.terminated = true }
  reply(data: FromRecognizer) { this.dispatchEvent(Object.assign(new Event('message'), { data })) }
}

const worker = () => FakeWorker.all.at(-1)!
const persist = vi.fn()

beforeEach(() => {
  vi.resetModules()
  FakeWorker.all = []
  persist.mockReset().mockResolvedValue(true)
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('navigator', { storage: { persist } })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const load = () => import('../app/lib/speechRecognizer')

describe('the recognizer does not start', () => {
  it('is not taken for a missing model, and the next check starts it again', async () => {
    const speech = await load()
    const check = speech.checkAsrModel()
    worker().dispatchEvent(new Event('error'))
    await check
    expect(speech.asrModelState.value).toBe('unavailable')

    const retry = speech.checkAsrModel()
    expect(FakeWorker.all).toHaveLength(2)
    worker().reply({ type: 'status', cached: true, downloadBytes: 0 })
    await retry
    expect(speech.asrModelState.value).toBe('ready')
    expect(worker().received).toEqual([{ type: 'status' }, { type: 'load' }])
  })

  it('keeps a crash during a recording apart from the model as well', async () => {
    const speech = await load()
    const check = speech.checkAsrModel()
    worker().reply({ type: 'status', cached: true, downloadBytes: 0 })
    await check
    const recording = speech.startAsrRecording({ lang: 'ru', hints: { primary: '', secondary: '' }, sampleRate: 48_000 })
    worker().dispatchEvent(new Event('error'))
    await expect(recording.finish()).rejects.toThrow('stopped')
    expect(speech.asrModelState.value).toBe('unavailable')
  })

  it('tells a failed engine from a failed download', async () => {
    const speech = await load()
    speech.checkAsrModel()
    worker().reply({ type: 'status', cached: false, downloadBytes: 36 })
    speech.downloadAsrModel()
    worker().reply({ type: 'load_failed', reason: 'download' })
    expect([speech.asrModelState.value, speech.asrDownloadFailed.value]).toEqual(['missing', true])

    speech.downloadAsrModel()
    worker().reply({ type: 'load_failed', reason: 'engine' })
    expect([speech.asrModelState.value, speech.asrDownloadFailed.value]).toEqual(['unavailable', false])
    expect(worker().terminated).toBe(true)
  })
})

describe('downloading the model', () => {
  it('asks for lasting storage and goes on when the browser refuses', async () => {
    persist.mockRejectedValue(new Error('refused'))
    const speech = await load()
    speech.downloadAsrModel()
    expect(persist).toHaveBeenCalledTimes(1)
    expect(worker().received).toEqual([{ type: 'download' }])

    worker().reply({ type: 'loaded', saved: false, olderBytes: 0 })
    expect(speech.asrModelState.value).toBe('ready')
    expect(speech.asrModelSaved.value).toBe(false)
  })

  it('replaces the older model only when asked, and is done even if the recognizer crashes', async () => {
    const speech = await load()
    speech.downloadAsrModel()
    worker().reply({ type: 'loaded', saved: false, olderBytes: 36 })
    expect([speech.asrModelSaved.value, speech.asrOlderBytes.value]).toEqual([false, 36])
    expect(worker().received).toEqual([{ type: 'download' }])

    speech.replaceOlderAsrModel()
    expect(worker().received.at(-1)).toEqual({ type: 'replace_older' })
    expect(speech.asrReplacing.value).toBe(true)
    worker().reply({ type: 'loaded', saved: true, olderBytes: 0 })
    expect([speech.asrModelSaved.value, speech.asrOlderBytes.value, speech.asrReplacing.value]).toEqual([true, 0, false])

    speech.replaceOlderAsrModel()
    worker().dispatchEvent(new Event('error'))
    expect(speech.asrReplacing.value).toBe(false)
  })

  it('offers the download again when the browser evicted the model', async () => {
    const speech = await load()
    const check = speech.checkAsrModel()
    worker().reply({ type: 'status', cached: true, downloadBytes: 0 })
    await check
    worker().reply({ type: 'status', cached: false, downloadBytes: 36 })
    expect(speech.asrModelState.value).toBe('missing')
    expect(speech.asrDownloadBytes.value).toBe(36)
    expect(worker().received).toEqual([{ type: 'status' }, { type: 'load' }])
  })
})
