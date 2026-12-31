import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useTasksStore } from '../app/stores/tasks'
import { useProjectsStore } from '../app/stores/projects'
import { useFinanceStore } from '../app/stores/finance'
import type { Task } from '../app/types'

/**
 * Optimistic deletes with undo: the row leaves the list at once, a failed
 * request puts it back at its index, a restore re-reads the server and puts
 * the row back at its old place even when the server could not keep the
 * rowid.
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

describe('optimistic delete with undo', () => {
  it('removes the task at once, returns the undoId and rolls back at its index on failure', async () => {
    const store = useTasksStore()
    store.items = [task({ id: 'a', title: 'A' }), task({ id: 'b', title: 'B' }), task({ id: 'c', title: 'C' })]

    // A failed delete first: the row is back at its old index.
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await expect(store.remove('b')).rejects.toThrow('offline')
    expect(store.items.map(t => t.id)).toEqual(['a', 'b', 'c'])

    fetchMock.mockResolvedValueOnce({ ok: true, undoId: 'u1' })
    const res = await store.remove('b')
    expect(res).toMatchObject({ undoId: 'u1' })
    expect(store.items.map(t => t.id)).toEqual(['a', 'c'])
    const [url, options] = fetchMock.mock.calls[0]!
    expect(url).toBe('/api/db/tasks')
    expect(options.body).toMatchObject({ _action: 'delete', id: 'b' })
  })

  it('restores the task and puts it back at its old index after a refetch', async () => {
    const store = useTasksStore()
    store.items = [task({ id: 'a', title: 'A' }), task({ id: 'b', title: 'B' }), task({ id: 'c', title: 'C' })]
    fetchMock.mockResolvedValueOnce({ ok: true, undoId: 'u2' })
    await store.remove('a')
    expect(store.items.map(t => t.id)).toEqual(['b', 'c'])

    // The refetched server list lost the rowid (a new task took it), so the
    // task arrives last — the store moves it back to index 0.
    fetchMock.mockResolvedValueOnce({ ok: true })
    fetchMock.mockResolvedValueOnce([task({ id: 'b' }), task({ id: 'c' }), task({ id: 'a' })] as never)
    await store.restore('u2')
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/undo/u2')
    expect(store.items.map(t => t.id)).toEqual(['a', 'b', 'c'])
    expect(store.loaded).toBe(true)
  })

  it('restores a project and re-reads the task list with it', async () => {
    const projects = useProjectsStore()
    const tasks = useTasksStore()
    projects.items = [
      { id: 'inbox-x', userId: 'u', name: 'Inbox', color: '', icon: '', status: 'active', type: 'project', createdAt: '', updatedAt: '' },
      { id: 'p1', userId: 'u', name: 'P', color: '', icon: '', status: 'active', type: 'project', createdAt: '', updatedAt: '' },
    ] as never
    fetchMock.mockResolvedValueOnce({ ok: true, undoId: 'u3' })
    await projects.remove('p1')
    expect(projects.items.map(p => p.id)).toEqual(['inbox-x'])

    fetchMock.mockResolvedValueOnce({ ok: true })
    fetchMock.mockResolvedValueOnce([{ id: 'p1' }] as never)   // GET /api/db/projects
    fetchMock.mockResolvedValueOnce([{ id: 't1' }] as never)   // GET /api/db/tasks
    await projects.restore('u3')
    // The refetched server list carries only real rows (the server
    // materializes Inbox on its own GET).
    expect(projects.items.map(p => p.id)).toEqual(['p1'])
    expect(tasks.items).toEqual([{ id: 't1' }])
    expect(tasks.loaded).toBe(true)
  })

  it('rolls a failed transaction delete back at its index', async () => {
    const store = useFinanceStore()
    const tx = { id: 'tx1', kind: 'expense', amountMinor: 100, date: '2026-06-01' } as never
    store.transactions = [{ id: 'tx0' }, tx, { id: 'tx2' }] as never

    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await expect(store.removeTransaction('tx1')).rejects.toThrow('offline')
    expect(store.transactions.map(t => t.id)).toEqual(['tx0', 'tx1', 'tx2'])
  })

  it('refuses to undo an Inbox project', async () => {
    const projects = useProjectsStore()
    fetchMock.mockResolvedValue({ ok: true })
    expect(await projects.remove('inbox-u')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
