import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { restoreBackup } from '../app/lib/backups'
import { useContactsStore } from '../app/stores/contacts'
import { useFinanceStore } from '../app/stores/finance'
import { useLibraryStore } from '../app/stores/library'
import { UNDO_LIMIT_MS, UNDO_WINDOW_MS, usePendingDeletions } from '../app/stores/pendingDeletions'
import { useProjectsStore } from '../app/stores/projects'
import { useRoutinesStore } from '../app/stores/routines'
import { useTasksStore } from '../app/stores/tasks'

/**
 * Deletions wait 10 s on the client: nothing is sent before that, the item is
 * hidden everywhere meanwhile, and undo or a failed request shows it again in
 * its own place.
 */

const fetchMock = vi.fn()

/** The delete requests sent so far. */
const sent = () => fetchMock.mock.calls
  .filter(([, options]) => options?.keepalive)
  .map(([url, options]) => ({ url, method: options.method, body: options.body }))

const ids = (items: Array<{ id: string }>) => items.map(i => i.id)

const task = (id: string, projectId = 'p1') => ({
  id, projectId, title: id, status: 'todo', priority: 'medium', labels: [], createdAt: '', updatedAt: '',
})

beforeEach(() => {
  vi.useFakeTimers()
  setActivePinia(createPinia())
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ ok: true })
  vi.stubGlobal('$fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function seedTasks(...names: string[]) {
  const store = useTasksStore()
  store.all = names.map(n => task(n)) as never
  store.loaded = true
  return store
}

describe('undo window', () => {
  it('hides the task at once and sends the usual delete only after 10 s', async () => {
    const store = seedTasks('a', 'b', 'c')
    store.remove('b')
    expect(ids(store.items)).toEqual(['a', 'c'])
    expect(store.byId('b')).toBeUndefined()

    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS - 1)
    expect(fetchMock).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(sent()).toEqual([{ url: '/api/db/tasks', method: 'POST', body: { _action: 'delete', id: 'b' } }])
    expect(ids(store.all)).toEqual(['a', 'c'])
    expect(usePendingDeletions().entries).toEqual([])
    expect(usePendingDeletions().notices).toEqual([])
  })

  it('never sends an undone deletion, whatever the order of undos in a stack', async () => {
    const names = ['first', 'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta']
    for (const order of [['alpha', 'epsilon', 'gamma'], ['epsilon', 'gamma', 'alpha'], ['gamma', 'alpha', 'epsilon']]) {
      const store = seedTasks(...names)
      const pending = usePendingDeletions()
      for (const id of ['alpha', 'epsilon', 'gamma']) store.remove(id)
      const left = new Set(order)
      for (const id of order) {
        pending.undo(pending.entries.find(e => e.id === id)!)
        left.delete(id)
        expect(ids(store.items)).toEqual(names.filter(n => !left.has(n)))
      }
      await vi.advanceTimersByTimeAsync(UNDO_LIMIT_MS)
      expect(fetchMock).not.toHaveBeenCalled()
    }
  })

  it('gives every deletion of a stack its own timer', async () => {
    const store = seedTasks('a', 'b')
    store.remove('a')
    await vi.advanceTimersByTimeAsync(4_000)
    store.remove('b')
    await vi.advanceTimersByTimeAsync(6_000)
    expect(sent().map(r => r.body.id)).toEqual(['a'])
    await vi.advanceTimersByTimeAsync(4_000)
    expect(sent().map(r => r.body.id)).toEqual(['a', 'b'])
  })

  it('stands still during a pause, including for a deletion made while paused, but not forever', async () => {
    const store = seedTasks('a', 'b', 'c')
    const pending = usePendingDeletions()
    store.remove('a')
    await vi.advanceTimersByTimeAsync(4_000)
    pending.setPaused(true)
    await vi.advanceTimersByTimeAsync(10_000)
    store.remove('b')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(pending.remaining(pending.entries[0]!, Date.now())).toBe(6_000)
    expect(pending.remaining(pending.entries[1]!, Date.now())).toBe(10_000)
    expect(fetchMock).not.toHaveBeenCalled()

    pending.setPaused(false)
    await vi.advanceTimersByTimeAsync(6_000)
    expect(sent().map(r => r.body.id)).toEqual(['a'])
    await vi.advanceTimersByTimeAsync(4_000)
    expect(sent().map(r => r.body.id)).toEqual(['a', 'b'])

    pending.setPaused(true)
    store.remove('c')
    await vi.advanceTimersByTimeAsync(UNDO_LIMIT_MS)
    expect(sent().map(r => r.body.id)).toEqual(['a', 'b', 'c'])
  })

  it('an edit of a hidden task cancels its deletion', async () => {
    const store = seedTasks('a')
    store.remove('a')
    fetchMock.mockResolvedValueOnce({ ok: true, applied: true, writeSeq: 2 })
    await store.update('a', { title: 'kept' })
    expect(store.items[0]).toMatchObject({ id: 'a', title: 'kept' })
    await vi.advanceTimersByTimeAsync(UNDO_LIMIT_MS)
    expect(sent()).toEqual([])
  })
})

describe('writes that bring hidden items back', () => {
  it('restoring a backup drops every waiting deletion before its request goes out', async () => {
    const tasks = seedTasks('a', 'b')
    const projects = useProjectsStore()
    projects.all = [{ id: 'p2', name: 'P2' }] as never
    const pending = usePendingDeletions()
    tasks.remove('a')
    await vi.advanceTimersByTimeAsync(4_000)
    projects.remove('p2')

    // The request outlives the undo window: nothing may be sent meanwhile either.
    const { promise, resolve } = Promise.withResolvers<unknown>()
    fetchMock.mockReturnValueOnce(promise)
    const restoring = restoreBackup('b1')
    expect(fetchMock.mock.calls).toEqual([['/api/backups/b1/restore', { method: 'POST', body: { confirm: true } }]])
    expect(pending.entries).toEqual([])
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
    resolve({ safetyBackup: { id: 'safety' } })
    await restoring
    await vi.advanceTimersByTimeAsync(UNDO_LIMIT_MS)

    expect(sent()).toEqual([])
    expect(ids(tasks.items)).toEqual(['a', 'b'])
    expect(ids(projects.items)).toEqual(['p2'])
  })

  it('a repeated create that returns a hidden task keeps it', async () => {
    const store = seedTasks('a', 'b')
    store.remove('a')
    fetchMock.mockResolvedValueOnce(task('a'))
    await store.add({ projectId: 'p1', title: 'a', status: 'todo', priority: 'medium', labels: [] }, { idempotencyKey: 'key' })
    expect(ids(store.items)).toEqual(['a', 'b'])
    await vi.advanceTimersByTimeAsync(UNDO_LIMIT_MS)
    expect(sent()).toEqual([])
  })
})

describe('the name in the toast', () => {
  it('tells deletions apart, and stays on the restored notice', () => {
    const store = seedTasks('milk', 'bread')
    const library = useLibraryStore()
    library.all = [{ id: 'l', title: '', content: `  ${'x'.repeat(500)}`, tags: [] }] as never
    const pending = usePendingDeletions()
    store.remove('milk')
    store.remove('bread')
    library.remove('l')
    expect(pending.entries.map(e => e.label)).toEqual(['milk', 'bread', 'x'.repeat(120)])
    pending.undo(pending.entries[1]!)
    expect(pending.notices).toMatchObject([{ kind: 'restored', label: 'bread' }])
  })
})

describe('failed delete request', () => {
  it.each([403, 404, 500, undefined])('status %s: the item returns to its place with an error', async (statusCode) => {
    const store = seedTasks('a', 'b', 'c')
    const server = [...store.all]
    fetchMock.mockImplementation(async (_url: string, options?: { method?: string }) => {
      if (options?.method === 'POST') throw Object.assign(new Error('raw server text'), { statusCode })
      return [...server]
    })
    store.remove('b')
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
    expect(ids(store.items)).toEqual(['a', 'b', 'c'])
    expect(usePendingDeletions().notices).toMatchObject([{ kind: 'error', message: 'undo.delete_failed', label: 'b' }])
  })

  it('returns the item when the network is gone for the re-read as well', async () => {
    const store = seedTasks('a', 'b')
    fetchMock.mockRejectedValue(new Error('offline'))
    store.remove('a')
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
    expect(ids(store.items)).toEqual(['a', 'b'])
    expect(usePendingDeletions().notices).toHaveLength(1)
  })

  it('stays silent when only the answer was lost and the item is really deleted', async () => {
    const store = seedTasks('a', 'b')
    fetchMock.mockRejectedValueOnce(new Error('frozen page'))
    fetchMock.mockResolvedValueOnce([task('b')])
    store.remove('a')
    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
    expect(ids(store.items)).toEqual(['b'])
    expect(usePendingDeletions().notices).toEqual([])
  })
})

describe('hiding or closing the page', () => {
  it('sends everything at once with keepalive, each deletion once', async () => {
    const store = seedTasks('a', 'b', 'c')
    const pending = usePendingDeletions()
    store.remove('a')
    store.remove('c')
    // visibilitychange and pagehide both fire on close.
    const flushed = Promise.all([pending.flush(), pending.flush()])
    // Sent synchronously: a closing page runs nothing after its handlers.
    expect(sent().map(r => r.body.id)).toEqual(['a', 'c'])
    await flushed
    await vi.advanceTimersByTimeAsync(UNDO_LIMIT_MS)
    expect(sent()).toHaveLength(2)
    expect(ids(store.items)).toEqual(['b'])
  })

  it('sends only the project when a task of it is waiting too', async () => {
    const tasks = seedTasks('a')
    const projects = useProjectsStore()
    projects.all = [{ id: 'p1', name: 'P' }] as never
    tasks.remove('a')
    projects.remove('p1')
    await usePendingDeletions().flush()
    expect(sent()).toEqual([{ url: '/api/db/projects', method: 'POST', body: { _action: 'delete', id: 'p1' } }])
    expect(tasks.all).toEqual([])
    expect(usePendingDeletions().notices).toEqual([])
  })
})

describe('a sync update in the middle of the timer', () => {
  /** What useSync does with a `sync` message: the list is read again. */
  async function sync(store: { loaded: boolean; hydrate: () => Promise<void> }, server: unknown) {
    fetchMock.mockResolvedValueOnce(server)
    store.loaded = false
    await store.hydrate()
  }

  it('does not bring back a hidden task someone else edited; undo shows the edited one in place', async () => {
    const store = seedTasks('a', 'b', 'c')
    const pending = usePendingDeletions()
    store.remove('b')
    await vi.advanceTimersByTimeAsync(5_000)
    await sync(store, [task('a'), { ...task('b'), title: 'edited elsewhere' }, task('c')])
    expect(ids(store.items)).toEqual(['a', 'c'])
    expect(pending.remaining(pending.entries[0]!, Date.now())).toBe(5_000)

    pending.undo(pending.entries[0]!)
    expect(store.items.map(t => t.title)).toEqual(['a', 'edited elsewhere', 'c'])
  })

  it('still deletes the task when the timer runs out after the update', async () => {
    const store = seedTasks('a', 'b')
    store.remove('b')
    await vi.advanceTimersByTimeAsync(5_000)
    await sync(store, [task('a'), { ...task('b'), title: 'edited elsewhere' }])
    await vi.advanceTimersByTimeAsync(5_000)
    expect(sent().map(r => r.body.id)).toEqual(['b'])
    expect(ids(store.all)).toEqual(['a'])
  })

  it('keeps a project and its tasks hidden, edited and newly added ones alike', async () => {
    const tasks = seedTasks('a', 'b')
    const projects = useProjectsStore()
    projects.all = [{ id: 'p1', name: 'P1' }, { id: 'p2', name: 'P2' }] as never
    projects.remove('p1')
    await vi.advanceTimersByTimeAsync(5_000)
    await sync(projects, [{ id: 'p1', name: 'renamed' }, { id: 'p2', name: 'P2' }])
    await sync(tasks, [{ ...task('a'), title: 'edited' }, task('b'), task('new'), task('other', 'p2')])
    expect(ids(projects.items)).toEqual(['p2'])
    expect(ids(tasks.items)).toEqual(['other'])
    expect(tasks.openByProject('p1')).toEqual([])
  })

  it('keeps a hidden note out of a re-read contact', async () => {
    const store = useContactsStore()
    const contact = { id: 'c1', name: 'Ann', tags: [], notes: [{ id: 'n1' }, { id: 'n2' }] }
    store.all = [contact] as never
    store.removeNote('c1', 'n1')
    await sync(store, [{ ...contact, name: 'Anna', notes: [{ id: 'n0' }, { id: 'n1' }, { id: 'n2' }] }])
    expect(store.byId('c1')!.name).toBe('Anna')
    expect(ids(store.byId('c1')!.notes)).toEqual(['n0', 'n2'])
  })
})

describe('hidden on every screen', () => {
  it('hides a project together with its tasks and counters', () => {
    const tasks = useTasksStore()
    tasks.all = [task('a', 'p1'), task('b', 'p2')] as never
    const projects = useProjectsStore()
    projects.all = [{ id: 'p1', name: 'P1' }, { id: 'p2', name: 'P2' }] as never
    projects.remove('p1')
    expect(ids(projects.items)).toEqual(['p2'])
    expect(ids(tasks.items)).toEqual(['b'])
    expect(tasks.openByProject('p1')).toEqual([])
    const pending = usePendingDeletions()
    pending.undo(pending.entries[0]!)
    expect(ids(projects.items)).toEqual(['p1', 'p2'])
    expect(ids(tasks.items)).toEqual(['a', 'b'])
  })

  it('hides a contact, and a note inside its contact', () => {
    const store = useContactsStore()
    store.all = [
      { id: 'c1', name: 'Ann', tags: [], notes: [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }] },
      { id: 'c2', name: 'Bob', tags: [], notes: [] },
    ] as never
    const pending = usePendingDeletions()
    store.removeNote('c1', 'n2')
    expect(ids(store.byId('c1')!.notes)).toEqual(['n1', 'n3'])
    pending.undo(pending.entries[0]!)
    expect(ids(store.byId('c1')!.notes)).toEqual(['n1', 'n2', 'n3'])
    store.remove('c1')
    expect(ids(store.sorted)).toEqual(['c2'])
    expect(ids(store.needsReconnect)).toEqual(['c2'])
  })

  it('leaves hidden rows out of the finance totals and brings them back', () => {
    const store = useFinanceStore()
    store.allAccounts = [{ id: 'acc', openingBalanceMinor: 1000 }, { id: 'acc2', openingBalanceMinor: 50 }] as never
    store.allCategories = [{ id: 'food', kind: 'expense', monthlyLimitMinor: 900, sortOrder: 1 }] as never
    store.allTransactions = [
      { id: 't1', kind: 'expense', amountMinor: 300, accountId: 'acc', categoryId: 'food', date: '2026-06-01', createdAt: '1' },
      { id: 't2', kind: 'expense', amountMinor: 100, accountId: 'acc', categoryId: 'food', date: '2026-06-02', createdAt: '2' },
    ] as never
    const pending = usePendingDeletions()
    store.removeTransaction('t1')
    expect(store.summaryFor('2026-06').expenseMinor).toBe(100)
    expect(store.accountBalanceMinor('acc')).toBe(900)
    expect(store.balanceMinor).toBe(950)
    expect(ids(store.forPeriod('2026-06'))).toEqual(['t2'])
    store.removeCategory('food')
    expect(store.summaryFor('2026-06').budgetMinor).toBe(0)
    expect(store.expenseCategories).toEqual([])
    store.removeAccount('acc2')
    expect(store.balanceMinor).toBe(900)

    for (const entry of [...pending.entries]) pending.undo(entry)
    expect(store.balanceMinor).toBe(650)
    expect(store.summaryFor('2026-06')).toMatchObject({ expenseMinor: 400, budgetMinor: 900 })
  })

  it('sends the usual request for every other kind and drops the row afterwards', async () => {
    const routines = useRoutinesStore()
    routines.all = [{ id: 'r', active: true, repeatDays: ['mon'] }] as never
    const library = useLibraryStore()
    library.all = [{ id: 'l', content: 'x', tags: [] }] as never
    const contacts = useContactsStore()
    contacts.all = [{ id: 'c', name: 'Ann', tags: [], notes: [] }, { id: 'c2', name: 'Bob', tags: [], notes: [{ id: 'n' }] }] as never
    const finance = useFinanceStore()
    finance.allTransactions = [{ id: 't' }] as never
    finance.allCategories = [{ id: 'k' }] as never
    finance.allAccounts = [{ id: 'a' }] as never

    routines.remove('r')
    library.remove('l')
    contacts.remove('c')
    contacts.removeNote('c2', 'n')
    finance.removeTransaction('t')
    finance.removeCategory('k')
    finance.removeAccount('a')
    expect([routines.items, routines.scheduledOn('2026-06-01'), library.items, library.search('x'), finance.transactions, finance.categories, finance.accounts])
      .toEqual([[], [], [], [], [], [], []])

    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
    expect(sent().map(r => [r.url, r.body])).toEqual([
      ['/api/db/routines', { _action: 'delete', id: 'r' }],
      ['/api/db/library', { _action: 'delete', id: 'l' }],
      ['/api/db/contacts', { _action: 'delete', id: 'c' }],
      ['/api/db/contacts', { _action: 'delete_note', noteId: 'n' }],
      ['/api/db/finance', { _entity: 'transaction', _action: 'delete', id: 't' }],
      ['/api/db/finance', { _entity: 'category', _action: 'delete', id: 'k' }],
      ['/api/db/finance', { _entity: 'account', _action: 'delete', id: 'a' }],
    ])
    expect([routines.all, library.all, finance.allTransactions, finance.allCategories, finance.allAccounts]).toEqual([[], [], [], [], []])
    expect(contacts.all).toMatchObject([{ id: 'c2', notes: [] }])
  })
})
