import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTasksStore } from '../app/stores/tasks'
import type { Task } from '../app/types'

/**
 * Task updates from one tab: the request carries the optional write number and
 * idempotency key, a newer update of the same task aborts the older request,
 * and an edit the server reports as outdated is never merged locally — the
 * actual value is pulled instead of being overwritten.
 */

const task = (over: Partial<Task> = {}): Task => ({
  id: 't1', projectId: 'p1', title: 'T', status: 'todo', priority: 'medium',
  labels: [], createdAt: '', updatedAt: '', ...over,
})

const fetchMock = vi.fn()

beforeEach(() => {
  setActivePinia(createPinia())
  fetchMock.mockReset()
  vi.stubGlobal('$fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('task store updates', () => {
  it('sends the write number and idempotency key with the update body', async () => {
    const store = useTasksStore()
    store.items = [task()]
    fetchMock.mockResolvedValue({ ok: true, applied: true })

    const outcome = await store.update('t1', { title: 'X' }, { idempotencyKey: 'card-key', writeSeq: 3 })

    expect(outcome).toBe(true)
    const [url, options] = fetchMock.mock.calls[0]!
    expect(url).toBe('/api/db/tasks')
    expect(options.method).toBe('POST')
    expect(options.body).toMatchObject({ _action: 'update', id: 't1', title: 'X', writeSeq: 3, idempotencyKey: 'card-key' })
    expect(options.signal).toBeInstanceOf(AbortSignal)
    expect(store.items[0]!.title).toBe('X')
  })

  it('aborts the older update when the same task is updated again in this tab', async () => {
    const store = useTasksStore()
    store.items = [task()]
    let firstSignal!: AbortSignal
    fetchMock.mockImplementationOnce((_url: string, options: { signal: AbortSignal }) => {
      firstSignal = options.signal
      const { promise, reject } = Promise.withResolvers<never>()
      firstSignal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
      return promise
    })
    fetchMock.mockResolvedValue({ ok: true, applied: true })

    const first = store.update('t1', { title: 'A' })
    const second = store.update('t1', { title: 'B' }, { writeSeq: 2 })
    expect(await first).toBe(false)
    expect(firstSignal.aborted).toBe(true)
    expect(await second).toBe(true)
    expect(store.items[0]!.title).toBe('B')
  })

  it('does not merge a stale edit and pulls the actual task instead', async () => {
    const store = useTasksStore()
    store.items = [task()]
    const actual = task({ title: 'Renamed elsewhere', status: 'in_progress' })
    fetchMock.mockResolvedValueOnce({ ok: true, applied: false })
    fetchMock.mockResolvedValueOnce([actual])

    const outcome = await store.update('t1', { title: 'Stale edit' }, { writeSeq: 1 })

    expect(outcome).toBe('stale')
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/db/tasks')
    expect(store.items[0]).toEqual(actual)
    expect(store.loaded).toBe(true)
  })

  it('keeps the plain update path for status toggles', async () => {
    const store = useTasksStore()
    store.items = [task()]
    fetchMock.mockResolvedValue({ ok: true, applied: true })

    expect(await store.updateStatus('t1', 'done')).toBe(true)
    const [, options] = fetchMock.mock.calls[0]!
    expect(options.body).toEqual({ _action: 'update', id: 't1', status: 'done' })
  })
})
