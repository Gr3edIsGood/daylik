import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UNDO_LIMIT_MS, usePendingDeletions } from '../app/stores/pendingDeletions'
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

function seedTask(task: Partial<Task>) {
  const store = useTasksStore()
  store.all = [{
    id: 'old', projectId: 'p', title: 'Оплатить аренду', status: 'todo', priority: 'medium',
    labels: [], dueTime: '09:00', createdAt: '', updatedAt: '', ...task,
  }]
  return store
}

function createdTasks() {
  return calls.filter(c => c.body._action === undefined).map(c => c.body)
}

/** Marks a task done through the store and returns the tasks it created. */
async function complete(task: Partial<Task>) {
  await seedTask(task).updateStatus('old', 'done')
  return createdTasks()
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

  it.each([
    ['2026-01-30', 'daily', 3, '2026-02-02'],
    ['2028-02-27', 'daily', 3, '2028-03-01'],
    ['2027-02-27', 'daily', 3, '2027-03-02'],
    ['2026-12-30', 'daily', 3, '2027-01-02'],
    ['2026-03-28', 'daily', 3, '2026-03-31'],
    ['2026-10-24', 'daily', 3, '2026-10-27'],
    ['2026-01-01', 'daily', 365, '2027-01-01'],
    ['2026-02-20', 'weekly', 2, '2026-03-06'],
    ['2026-12-31', 'monthly', 2, '2027-02-28'],
    ['2027-12-31', 'monthly', 2, '2028-02-29'],
    ['2026-01-31', 'monthly', 3, '2026-04-30'],
    ['2028-02-29', 'yearly', 4, '2032-02-29'],
  ] as const)('%s %s, every %i → %s', async (dueDate, recurrence, recurrenceInterval, next) => {
    const created = await complete({ dueDate, recurrence, recurrenceInterval, notifyTimes: [30] })
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ dueDate: next, recurrence, recurrenceInterval, dueTime: '09:00', notifyTimes: [30] })
  })

  it('keeps to the schedule when an interval task is completed late', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 5, 20, 23, 30) })
    expect(await complete({ dueDate: '2026-06-01', recurrence: 'daily', recurrenceInterval: 3 }))
      .toMatchObject([{ dueDate: '2026-06-04' }])
  })

  it('without a due date counts the interval from the local today', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 0, 31, 0, 30) })
    expect(await complete({ recurrence: 'daily', recurrenceInterval: 3 })).toMatchObject([{ dueDate: '2026-02-03' }])
  })

  it.each(['deleted', 'deleted, then restored'] as const)('creates nothing when an interval task is %s', async (outcome) => {
    vi.useFakeTimers()
    const store = seedTask({ dueDate: '2026-06-01', recurrence: 'daily', recurrenceInterval: 3 })
    const pending = usePendingDeletions()
    store.remove('old')
    if (outcome === 'deleted, then restored') pending.undo(pending.entries[0]!)
    await vi.advanceTimersByTimeAsync(UNDO_LIMIT_MS)
    expect(createdTasks()).toEqual([])
    if (outcome === 'deleted') return expect(store.all).toEqual([])
    await store.updateStatus('old', 'done')
    expect(createdTasks()).toMatchObject([{ dueDate: '2026-06-04', recurrenceInterval: 3 }])
  })

  it('creates nothing when the task is deleted while its completion is on its way', async () => {
    vi.useFakeTimers()
    const answer = Promise.withResolvers<object>()
    vi.stubGlobal('$fetch', async (url: string, opts?: { body?: Record<string, unknown> }) => {
      calls.push({ url, body: opts?.body ?? {} })
      return opts?.body?._action === 'update' ? answer.promise : {}
    })
    const store = seedTask({ dueDate: '2026-06-01', recurrence: 'daily', recurrenceInterval: 3 })
    const completing = store.updateStatus('old', 'done')
    store.remove('old')
    answer.resolve({ ok: true, applied: true, writeSeq: 1 })
    await completing
    await vi.advanceTimersByTimeAsync(UNDO_LIMIT_MS)
    expect(calls.map(c => c.body._action)).toEqual(['update', 'delete'])
  })

  it.each([
    ['daily', 3, '2026-06-04'],
    ['monthly', undefined, '2026-07-01'],
  ] as const)('creates the next occurrence of a %s task when its deletion is undone after the completion came back', async (recurrence, recurrenceInterval, next) => {
    vi.useFakeTimers()
    const answer = Promise.withResolvers<object>()
    vi.stubGlobal('$fetch', async (url: string, opts?: { body?: Record<string, unknown> }) => {
      calls.push({ url, body: opts?.body ?? {} })
      return opts?.body?._action === 'update' ? answer.promise : {}
    })
    const store = seedTask({ dueDate: '2026-06-01', recurrence, recurrenceInterval })
    const pending = usePendingDeletions()
    const completing = store.updateStatus('old', 'done')
    store.remove('old')
    answer.resolve({ ok: true, applied: true, writeSeq: 1 })
    await completing
    // Hidden for deletion: nothing is created while the deletion can still be undone.
    expect(createdTasks()).toEqual([])
    pending.undo(pending.entries[0]!)
    expect(createdTasks()).toMatchObject([{ dueDate: next, status: 'todo', recurrence, ...(recurrenceInterval ? { recurrenceInterval } : {}) }])
    expect(store.byId('old')).toMatchObject({ status: 'done', dueDate: '2026-06-01' })
    await vi.advanceTimersByTimeAsync(UNDO_LIMIT_MS)
    expect(calls.some(c => c.body._action === 'delete')).toBe(false)
  })

  it('creates nothing when the completion comes back while the deletion request is on its way', async () => {
    vi.useFakeTimers()
    const deleting = Promise.withResolvers<object>()
    vi.stubGlobal('$fetch', async (url: string, opts?: { body?: Record<string, unknown> }) => {
      calls.push({ url, body: opts?.body ?? {} })
      return opts?.body?._action === 'delete' ? deleting.promise : { ok: true, applied: true, writeSeq: 1 }
    })
    const store = seedTask({ dueDate: '2026-06-01', recurrence: 'daily', recurrenceInterval: 3 })
    const pending = usePendingDeletions()
    store.remove('old')
    await vi.advanceTimersByTimeAsync(UNDO_LIMIT_MS)
    expect(pending.entries[0]).toMatchObject({ sending: true })
    await store.updateStatus('old', 'done')
    // The deletion can no longer be undone.
    pending.undo(pending.entries[0]!)
    expect(createdTasks()).toEqual([])
    deleting.resolve({ ok: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(store.all).toEqual([])
  })

  it('creates the next occurrence when the deletion request is rejected and the task is still there', async () => {
    vi.useFakeTimers()
    const answer = Promise.withResolvers<object>()
    const saved: Task = {
      id: 'old', projectId: 'p', title: 'Оплатить аренду', status: 'done', priority: 'medium', labels: [],
      dueDate: '2026-06-01', dueTime: '09:00', recurrence: 'daily', recurrenceInterval: 3, createdAt: '', updatedAt: '',
    }
    vi.stubGlobal('$fetch', async (url: string, opts?: { body?: Record<string, unknown> }) => {
      // The list after the failed deletion: the server still has the task.
      if (!opts?.body) return [saved]
      calls.push({ url, body: opts.body })
      if (opts.body._action === 'update') return answer.promise
      if (opts.body._action === 'delete') throw new Error('offline')
      return {}
    })
    const store = seedTask({ dueDate: '2026-06-01', recurrence: 'daily', recurrenceInterval: 3 })
    const pending = usePendingDeletions()
    const completing = store.updateStatus('old', 'done')
    store.remove('old')
    answer.resolve({ ok: true, applied: true, writeSeq: 1 })
    await completing
    await vi.advanceTimersByTimeAsync(UNDO_LIMIT_MS)
    expect(pending.notices).toMatchObject([{ kind: 'error', message: 'undo.delete_failed' }])
    expect(createdTasks()).toMatchObject([{ dueDate: '2026-06-04', recurrence: 'daily', recurrenceInterval: 3 }])
    expect(store.byId('old')).toMatchObject({ status: 'done', dueDate: '2026-06-01' })
  })

  it('creates nothing when the completion comes back after the deletion went through', async () => {
    vi.useFakeTimers()
    const store = seedTask({ dueDate: '2026-06-01', recurrence: 'daily', recurrenceInterval: 3 })
    store.remove('old')
    await vi.advanceTimersByTimeAsync(UNDO_LIMIT_MS)
    expect(store.all).toEqual([])
    await store.updateStatus('old', 'done')
    expect(createdTasks()).toEqual([])
  })

  it('creates nothing when the completion of an interval task is undone', async () => {
    const store = seedTask({ dueDate: '2026-06-01', recurrence: 'daily', recurrenceInterval: 3, status: 'done' })
    await store.updateStatus('old', 'todo')
    expect(createdTasks()).toEqual([])
    expect(store.byId('old')).toMatchObject({ status: 'todo', dueDate: '2026-06-01', recurrenceInterval: 3 })
  })

  it('creates nothing for a task without recurrence', async () => {
    expect(await complete({ dueDate: '2026-01-31', recurrence: null })).toEqual([])
  })
})

describe('saving a recurring task', () => {
  it('creates one monthly occurrence when the form marks the task done', async () => {
    const store = seedTask({ dueDate: '2026-01-15', recurrence: 'monthly' })
    await store.update('old', { title: 'Оплатить аренду', dueDate: '2026-01-15', recurrence: 'monthly', status: 'done' })
    expect(createdTasks()).toMatchObject([{ dueDate: '2026-02-15', status: 'todo' }])
  })

  it.each(['form', 'voice'] as const)('uses all newly saved fields through the %s path', async (path) => {
    const store = seedTask({ dueDate: '2026-01-15', recurrence: 'monthly' })
    const fields = { dueDate: '2026-01-22', recurrence: 'weekly', title: 'Новая задача', projectId: 'new-project' } as const
    if (path === 'form') {
      await store.update('old', { ...fields, status: 'done' })
    } else {
      await store.update('old', fields)
      expect(createdTasks()).toEqual([])
      await store.updateStatus('old', 'done')
    }
    expect(createdTasks()).toMatchObject([{ ...fields, dueDate: '2026-01-29', status: 'todo' }])
  })

  it('uses an interval changed in the same save that completes the task', async () => {
    const store = seedTask({ dueDate: '2026-01-15', recurrence: 'daily', recurrenceInterval: 3 })
    await store.update('old', { recurrence: 'weekly', recurrenceInterval: 2, status: 'done' })
    expect(createdTasks()).toMatchObject([{ dueDate: '2026-01-29', recurrence: 'weekly', recurrenceInterval: 2 }])
  })

  it('does not create an occurrence when recurrence is cleared on completion', async () => {
    const store = seedTask({ dueDate: '2026-01-15', recurrence: 'monthly' })
    await store.update('old', { recurrence: null, status: 'done' })
    expect(createdTasks()).toEqual([])
  })

  it('does not create an occurrence when saving or reapplying done to a completed task', async () => {
    const store = seedTask({ dueDate: '2026-01-15', recurrence: 'monthly', status: 'done' })
    await store.update('old', { title: 'Новое название' })
    await store.update('old', { status: 'done' })
    await store.updateStatus('old', 'done')
    expect(createdTasks()).toEqual([])
  })
})
