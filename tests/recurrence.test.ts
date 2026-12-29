import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTasksStore } from '../app/stores/tasks'
import type { Task } from '../app/types'

type Call = { url: string; body: Record<string, unknown> }

let calls: Call[]

beforeEach(() => {
  setActivePinia(createPinia())
  calls = []
  vi.stubGlobal('$fetch', async (url: string, opts?: { body?: Record<string, unknown> }) => {
    calls.push({ url, body: opts?.body ?? {} })
    return { ...opts?.body, id: `new-${calls.length}` }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** Marks a task done through the store and returns the tasks it created. */
async function complete(task: Pick<Task, 'dueDate' | 'recurrence'>) {
  const store = useTasksStore()
  store.items = [{
    id: 'old', projectId: 'p', title: 'Оплатить аренду', status: 'todo', priority: 'medium',
    labels: [], dueTime: '09:00', createdAt: '', updatedAt: '', ...task,
  }]
  await store.updateStatus('old', 'done')
  return calls.filter(c => c.body._action === undefined).map(c => c.body)
}

describe('updateStatus — next occurrence of a recurring task', () => {
  it.each([
    ['2026-01-31', 'monthly', '2026-02-28'],
    ['2028-01-31', 'monthly', '2028-02-29'],
    ['2026-03-31', 'monthly', '2026-04-30'],
    ['2026-05-31', 'monthly', '2026-06-30'],
    ['2026-12-31', 'monthly', '2027-01-31'],
    ['2026-01-28', 'monthly', '2026-02-28'],
    ['2028-02-29', 'yearly', '2029-02-28'],
    ['2026-01-31', 'daily', '2026-02-01'],
    ['2026-12-31', 'daily', '2027-01-01'],
    ['2026-01-28', 'weekly', '2026-02-04'],
  ] as const)('%s %s → exactly one task due %s', async (dueDate, recurrence, next) => {
    const created = await complete({ dueDate, recurrence })
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ dueDate: next, status: 'todo', recurrence, dueTime: '09:00' })
  })

  it.each([
    ['monthly', '2026-02-28'],
    ['daily', '2026-02-01'],
    ['weekly', '2026-02-07'],
  ] as const)('without a due date counts %s from the local today', async (recurrence, next) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 0, 31, 23, 30) })
    const created = await complete({ recurrence })
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ dueDate: next })
  })

  it('creates nothing for a task without recurrence', async () => {
    expect(await complete({ dueDate: '2026-01-31', recurrence: null })).toEqual([])
  })
})
