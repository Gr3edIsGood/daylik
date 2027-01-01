import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { dropSecondModelCopy } from '../app/lib/httpCacheCleanup'

/** The second copy of the speech model goes once, and only when nothing needs it any more. */

const device = { modelSaved: true, windows: 1 as number | null }
vi.mock('~/lib/speechRecognizer', () => ({ isAsrModelSaved: async () => device.modelSaved }))
vi.mock('~/composables/usePwa', () => ({ askWorker: async () => device.windows }))

const request = vi.fn()
let cacheNames: string[]
let controller: object | null

beforeEach(() => {
  Object.assign(device, { modelSaved: true, windows: 1 })
  cacheNames = ['daylik-shell-r1', 'daylik-asr-v1']
  controller = {}
  request.mockReset().mockResolvedValue(undefined)
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) })
  vi.stubGlobal('caches', { keys: async () => cacheNames })
  vi.stubGlobal('navigator', { serviceWorker: { get controller() { return controller } } })
  vi.stubGlobal('$fetch', request)
})

afterEach(() => { vi.unstubAllGlobals() })

it('clears the HTTP cache once per installation', async () => {
  await dropSecondModelCopy()
  await dropSecondModelCopy()
  expect(request.mock.calls).toEqual([['/api/http-cache', { method: 'DELETE' }]])
})

it('tries again at the next launch when the request failed', async () => {
  request.mockRejectedValueOnce(new Error('offline'))
  await expect(dropSecondModelCopy()).rejects.toThrow('offline')
  await dropSecondModelCopy()
  expect(request).toHaveBeenCalledTimes(2)
})

it.each([
  ['there is no saved model', () => { cacheNames = ['daylik-shell-r1'] }],
  ['the saved model is incomplete', () => { device.modelSaved = false }],
  ['another window is open', () => { device.windows = 2 }],
  ['a worker from an earlier release is in charge', () => { device.windows = null }],
  ['no worker is in charge yet', () => { controller = null }],
])('waits while %s', async (_case, arrange) => {
  arrange()
  await dropSecondModelCopy()
  expect(request).not.toHaveBeenCalled()
})
