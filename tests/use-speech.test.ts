import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FromRecognizer, ToRecognizer } from '../app/lib/recognizer/protocol'

/** One press opens one microphone, and however the recording ends, it is released. */

const ref = <T>(value: T) => ({ value })

// Vue is not a direct dependency; these tests only read state.
vi.mock('vue', () => ({ ref: <T>(value: T) => ({ value }) }))
vi.mock('~/stores/projects', () => ({ useProjectsStore: () => ({ items: [] }) }))
vi.mock('~/stores/contacts', () => ({ useContactsStore: () => ({ items: [] }) }))

class FakeWorker extends EventTarget {
  static current: FakeWorker
  readonly received: ToRecognizer[] = []
  constructor() { super(); FakeWorker.current = this }
  postMessage(message: ToRecognizer) {
    this.received.push(message)
    if (message.type === 'finish') this.reply({ type: 'text', id: message.id, text: 'купить хлеб' })
  }
  reply(data: FromRecognizer) { this.dispatchEvent(Object.assign(new Event('message'), { data })) }
}

class FakeTrack extends EventTarget {
  readyState = 'live'
  stop() { this.readyState = 'ended' }
  /** The browser ended it: permission revoked, device unplugged. */
  revoke() { this.stop(); this.dispatchEvent(new Event('ended')) }
}

const tracks: FakeTrack[] = []
const live = () => tracks.filter(t => t.readyState === 'live').length
const openMic = async () => {
  const track = new FakeTrack()
  tracks.push(track)
  return { getTracks: () => [track] }
}
const getUserMedia = vi.fn<() => Promise<unknown>>()
const addModule = vi.fn<() => Promise<void>>()
let unmount = () => {}

class FakeAudioContext {
  state = 'running'
  sampleRate = 48_000
  destination = {}
  audioWorklet = { addModule }
  createMediaStreamSource() { return new FakeNode() }
  async close() { this.state = 'closed' }
}
class FakeNode {
  port = {}
  connect(next: unknown) { return next }
}

// The first transform can outlast a test's own timeout on a busy machine.
beforeAll(() => import('../app/composables/useSpeech'), 60_000)

beforeEach(() => {
  vi.resetModules()
  tracks.length = 0
  getUserMedia.mockReset().mockImplementation(openMic)
  addModule.mockReset().mockResolvedValue()
  vi.stubGlobal('__nuxtClient', true)
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal('window', { caches: {} })
  vi.stubGlobal('AudioContext', FakeAudioContext)
  vi.stubGlobal('AudioWorkletNode', FakeNode)
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('readonly', <T>(value: T) => value)
  vi.stubGlobal('useI18n', () => ({ locale: ref('ru') }))
  vi.stubGlobal('onBeforeUnmount', (hook: () => void) => { unmount = hook })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const settle = () => new Promise(resolve => setTimeout(resolve))

/** `cached: null` leaves the model check unanswered. */
async function setup(cached: boolean | null = true) {
  const { checkAsrModel } = await import('../app/lib/speechRecognizer')
  const { useSpeech } = await import('../app/composables/useSpeech')
  void checkAsrModel()
  const answerCheck = (cached: boolean) => FakeWorker.current.reply({ type: 'status', cached, downloadBytes: 1 })
  if (cached !== null) answerCheck(cached)
  const speech = useSpeech()
  /** What the press came to; undefined while it is pending. */
  const press = (on = speech) => {
    const attempt: { text?: string; code?: string; heard?: string } = {}
    on.record().then(text => { attempt.text = text }, ({ code, heard }) => Object.assign(attempt, { code, heard }))
    return attempt
  }
  const recordOnce = async () => {
    const attempt = press()
    await settle()
    speech.stop()
    await settle()
    return attempt
  }
  return { speech, press, recordOnce, answerCheck, useSpeech }
}

describe('two voice surfaces open at once', () => {
  it('share one microphone: the second neither opens it nor ends the recording of the first', async () => {
    const { speech, press, useSpeech } = await setup()
    const other = useSpeech()
    const first = press()
    await settle()
    const second = press(other)
    await settle()
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(second.code).toBe('cancelled')

    other.cancel()
    other.stop()
    expect(speech.recording.value).toBe(true)
    speech.stop()
    await settle()
    expect(first.text).toBe('купить хлеб')

    const next = press(other)
    await settle()
    expect(other.recording.value).toBe(true)
    other.stop()
    await settle()
    expect(next.text).toBe('купить хлеб')
    expect(live()).toBe(0)
  })

  it('one that opens as the recording one closes can record right away', async () => {
    const { speech, press, useSpeech } = await setup()
    press()
    await settle()
    const other = useSpeech()
    speech.cancel()
    press(other)
    await settle()
    expect(other.recording.value).toBe(true)
    expect(live()).toBe(1)
    other.stop()
    await settle()
    expect(live()).toBe(0)
  })
})

describe('while the model is being checked', () => {
  it('a second press does not open a second microphone', async () => {
    const { speech, press, answerCheck } = await setup(null)
    const first = press()
    const second = press()
    await settle()
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(second.code).toBe('cancelled')

    answerCheck(true)
    await settle()
    press()
    await settle()
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(speech.recording.value).toBe(true)

    speech.stop()
    await settle()
    expect(first.text).toBe('купить хлеб')
    expect(live()).toBe(0)
  })

  it.each(['stop', 'cancel', 'unmount'] as const)('%s ends the press at once and the microphone never opens', async (how) => {
    const { speech, press, answerCheck } = await setup(null)
    const attempt = press()
    await settle()
    how === 'unmount' ? unmount() : speech[how]()
    await settle()
    expect(attempt.code).toBe('cancelled')

    answerCheck(true)
    await settle()
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('a missing model is reported without touching the microphone', async () => {
    const { press } = await setup(false)
    const attempt = press()
    await settle()
    expect(attempt.code).toBe('model_not_ready')
    expect(getUserMedia).not.toHaveBeenCalled()
  })
})

describe('stopped while the microphone is opening', () => {
  it.each(['stop', 'cancel', 'unmount'] as const)('%s releases a stream that arrives later and leaves the next recording alone', async (how) => {
    const { speech, press } = await setup()
    let allow = () => {}
    getUserMedia.mockImplementationOnce(() => new Promise(resolve => { allow = () => resolve(openMic()) }))
    const abandoned = press()
    await settle()
    how === 'unmount' ? unmount() : speech[how]()
    await settle()
    expect(abandoned.code).toBe('cancelled')

    const next = press()
    await settle()
    allow()
    await settle()
    expect(tracks.map(t => t.readyState)).toEqual(['live', 'ended'])
    expect(speech.recording.value).toBe(true)

    speech.stop()
    await settle()
    expect(next.text).toBe('купить хлеб')
    expect(live()).toBe(0)
  })

  it('a cancel while the audio graph loads is a cancel, not a microphone failure', async () => {
    const { speech, press } = await setup()
    let loaded = () => {}
    addModule.mockImplementationOnce(() => new Promise(resolve => { loaded = resolve }))
    const attempt = press()
    await settle()
    speech.cancel()
    expect(live()).toBe(0)
    loaded()
    await settle()
    expect(attempt.code).toBe('cancelled')
    expect(speech.recording.value).toBe(false)
    expect(FakeWorker.current.received.some(m => m.type === 'start')).toBe(false)
  })
})

describe('the microphone is refused or taken away', () => {
  it.each([['NotAllowedError', 'mic_denied'], ['NotFoundError', 'mic_unavailable']])('%s is reported as %s and the next press tries again', async (name, code) => {
    const { speech, press, recordOnce } = await setup()
    getUserMedia.mockRejectedValueOnce(new DOMException('', name))
    const refused = press()
    await settle()
    expect(refused.code).toBe(code)
    expect(speech.recording.value).toBe(false)

    expect((await recordOnce()).text).toBe('купить хлеб')
    expect(getUserMedia).toHaveBeenCalledTimes(2)
    expect(live()).toBe(0)
  })

  it('revoked while recording: ends by itself, keeps what was heard, can start again', async () => {
    const { speech, press, recordOnce } = await setup()
    const attempt = press()
    await settle()
    tracks[0]!.revoke()
    await settle()
    expect(attempt).toEqual({ code: 'mic_lost', heard: 'купить хлеб' })
    expect(speech.recording.value).toBe(false)
    expect(speech.recognizing.value).toBe(false)

    expect((await recordOnce()).text).toBe('купить хлеб')
    expect(live()).toBe(0)
  })

  it('revoked between recordings: the next press reports it, the one after works', async () => {
    const { press, recordOnce } = await setup()
    await recordOnce()
    getUserMedia.mockRejectedValueOnce(new DOMException('', 'NotAllowedError'))
    const refused = press()
    await settle()
    expect(refused.code).toBe('mic_denied')
    expect((await recordOnce()).text).toBe('купить хлеб')
    expect(live()).toBe(0)
  })
})
