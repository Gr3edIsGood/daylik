import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import type * as Vue from 'vue'
import type { DraftAction, TurnResponse } from '../shared/assistant'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Minimal reactive primitives covering exactly what the composable uses.
 * The conversation is a module-level singleton that evaluates `ref`/`computed`/
 * `watch` at import time — before the stubs below are installed — so the module
 * has to be imported dynamically inside each suite (a deliberate exception to
 * the static-import rule: Nuxt auto-imports don't exist under vitest, and
 * `vue` itself is not resolvable from this repo's root).
 *
 * The stubs mirror Vue's timing: writes never notify inline; watchers run when
 * the test calls `flushWatchers()` (the scheduler's job in the real app) and
 * read the live state at that moment.
 */
type RefLike<T> = { value: T }
let watchers: Array<() => void> = []

function refStub<T>(initial: T): RefLike<T> {
  let cell = initial
  return {
    get value() { return cell },
    set value(next: T) { cell = next },
  }
}
function computedStub<T>(getter: () => T): RefLike<T> {
  return { get value() { return getter() } }
}
const readonlyStub = <T,>(value: T): T => value
const shallowRefStub = refStub
const toRawStub = <T,>(value: T): T => value
function watchStub(_source: unknown, callback: () => void): void { watchers.push(callback) }
const effectScopeStub = () => ({ run: <T,>(fn: () => T): T => fn() })

// The composable binds these at module scope, so they must exist before the
// dynamic import in fresh() runs.
vi.stubGlobal('ref', refStub)
vi.stubGlobal('computed', computedStub)
vi.stubGlobal('readonly', readonlyStub)
vi.stubGlobal('shallowRef', shallowRefStub)
vi.stubGlobal('toRaw', toRawStub)
vi.stubGlobal('watch', watchStub)
vi.stubGlobal('effectScope', effectScopeStub)
// Daylik+ refreshes its status when a surface mounts; persistence tests don't care.
vi.stubGlobal('onMounted', () => {})

/** Drains queued persistence/account watchers, as the Vue scheduler would. */
function flushWatchers() {
  for (const fn of [...watchers]) fn()
}

/** Lets a resolved fetch's continuation (and its cleanup) finish. */
async function settle() {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

const counters = vi.hoisted(() => ({
  project: 0, projectList: [] as Array<{ id: string }>, task: 0, failTask: false, addTask: vi.fn<(body: { title: string; projectId: string; idempotencyKey?: string }) => Promise<unknown>>(),
  updateTask: vi.fn<(id: string, data: Record<string, unknown>, options?: { idempotencyKey?: string; writeSeq?: number }) => Promise<unknown>>(),
  /** Set by a test that keeps created projects in its SQLite. */
  addProject: undefined as undefined | ((data: { name: string }) => Promise<{ id: string }>),
  /** The task the (mocked) store holds for an id; taskEndpoint() wires it to its SQLite. */
  taskById: undefined as undefined | ((id: string) => unknown),
}))

vi.mock('../app/stores/projects', () => ({
  useProjectsStore: () => ({
    add: async (data: { name: string }) => counters.addProject?.(data) ?? { id: `project-${++counters.project}` },
    // Empty unless a test fills it: the list the app resolves project ids against.
    items: counters.projectList,
    inboxId: 'inbox',
  }),
}))
vi.mock('../app/stores/tasks', () => ({
  useTasksStore: () => ({
    add: async (body: Parameters<typeof counters.addTask>[0], options?: { idempotencyKey?: string }) => {
      if (counters.failTask) throw new Error('offline')
      const task = await counters.addTask({ ...body, ...options })
      counters.task++
      return task
    },
    update: async (id: string, data: Record<string, unknown>, options?: { idempotencyKey?: string; writeSeq?: number }) => {
      const res = await counters.updateTask(id, data, options)
      // The real store turns the server's `applied: false` into `'stale'`.
      if (res && typeof res === 'object' && 'applied' in res && res.applied === false) return 'stale'
      return res
    },
    byId: (id: string) => counters.taskById?.(id),
    keep: () => {},
  }),
}))
vi.mock('../app/stores/routines', () => ({ useRoutinesStore: () => ({}) }))
vi.mock('../app/stores/contacts', () => ({ useContactsStore: () => ({}) }))
vi.mock('../app/stores/library', () => ({ useLibraryStore: () => ({}) }))
vi.mock('../app/stores/finance', () => ({ useFinanceStore: () => ({ hydrate: async () => {} }) }))

const sendTurn = vi.fn()
const session = refStub<{ user?: { id?: string } }>({})
const store = new Map<string, string>()
const keyFor = (uid: string) => `daylik:assistant:v1:${uid}`

const paint: DraftAction = {
  id: 't1', type: 'create_task', title: 'Buy paint', projectId: null,
  dueDate: null, dueTime: null, notifyMins: [], priority: 'medium', description: null,
}
const project: DraftAction = { id: 'p1', type: 'create_project', name: 'Office', description: null }
const reply = (...draft: DraftAction[]): TurnResponse => ({ reply: 'Here is the draft.', needsAnswer: false, draft })

async function fresh() {
  const mod = await import('../app/composables/useAssistant')
  mod.__assistantTest({
    session,
    storage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v) },
      removeItem: (k: string) => { store.delete(k) },
    },
    reset: true,
  })
  return mod
}

beforeEach(() => {
  counters.project = 0
  counters.projectList.length = 0
  counters.addProject = undefined
  counters.task = 0
  counters.addTask.mockReset()
  counters.updateTask.mockReset()
  store.clear()
  session.value = { user: { id: 'u1' } }
  sendTurn.mockReset()
  vi.stubGlobal('useUserSession', () => ({ session }))
  vi.stubGlobal('useI18n', () => ({ locale: refStub('en') }))
  vi.stubGlobal('$fetch', sendTurn)
})

describe('assistant conversation persistence', () => {
  it('keeps the conversation across surfaces, reloads and restores the draft and selection', async () => {
    sendTurn.mockResolvedValue(reply(paint, project))
    const { useAssistant, __assistantTest } = await fresh()

    const first = useAssistant()
    await first.send('Buy paper and paint')
    expect(first.messages.value.map(m => m.content)).toEqual(['Buy paper and paint', 'Here is the draft.'])
    first.toggle('p1') // untick the project; the task stays ticked
    first.composer.value = 'remind me to buy brushes'
    flushWatchers()

    __assistantTest({ reset: true }) // emulate a reload: memory gone, storage stays

    const reopened = useAssistant()
    expect(reopened.messages.value.map(m => m.content)).toEqual(['Buy paper and paint', 'Here is the draft.'])
    expect(reopened.draft.value.map(a => a.id)).toEqual(['t1', 'p1'])
    expect([...reopened.selected.value]).toEqual(['t1'])
    expect(reopened.composer.value).toBe('remind me to buy brushes')

    // Restored keys must not collide with freshly generated ones.
    await reopened.send('Check the price')
    const ids = reopened.messages.value.map(m => m.id)
    expect(ids).toHaveLength(4)
    expect(new Set(ids).size).toBe(4)

    reopened.reset()
    expect(store.has(keyFor('u1'))).toBe(false)
    const blank = useAssistant()
    expect(blank.draft.value).toEqual([])
    expect(blank.messages.value).toEqual([])
  })

  it('drops corrupt or foreign records instead of breaking the chat', async () => {
    sendTurn.mockResolvedValue(reply(paint))
    const { useAssistant, __assistantTest } = await fresh()

    store.set(keyFor('u1'), '{broken')
    useAssistant()
    expect(store.has(keyFor('u1'))).toBe(false)
    expect(useAssistant().draft.value).toEqual([])

    store.set(keyFor('u1'), JSON.stringify({ v: 99, uid: 'u1', messages: [] }))
    __assistantTest({ reset: true }) // emulate a reload so hydration runs again
    useAssistant()
    expect(store.has(keyFor('u1'))).toBe(false)
    expect(useAssistant().messages.value).toEqual([])

    store.set(keyFor('u1'), JSON.stringify({ v: 1, uid: 'someone-else', messages: [] }))
    __assistantTest({ reset: true })
    useAssistant()
    expect(store.has(keyFor('u1'))).toBe(false)

    const chat = useAssistant()
    expect(await chat.send('Buy paint')).toBe(true)
    expect(chat.draft.value).toEqual([paint])
  })

  it('restores an interrupted turn as editable text without resending it', async () => {
    const { promise, resolve } = Promise.withResolvers<TurnResponse>()
    sendTurn.mockReturnValueOnce(promise)
    const { useAssistant, __assistantTest } = await fresh()

    const first = useAssistant()
    void first.send('Buy paper')
    flushWatchers() // the in-flight turn is persisted with its text staged

    __assistantTest({ reset: true }) // emulate a reload mid-turn

    const reopened = useAssistant()
    expect(reopened.composer.value).toBe('Buy paper')
    expect(reopened.messages.value).toEqual([])
    expect(reopened.error.value).toBe('voice.error_interrupted')

    resolve(reply(paint))
    await settle()
    expect(sendTurn).toHaveBeenCalledTimes(1) // never resent automatically
    expect(reopened.messages.value).toEqual([])
  })

  it('keeps a turn the browser kills on unload as interrupted, across repeated reloads', async () => {
    const { promise, reject } = Promise.withResolvers<TurnResponse>()
    sendTurn.mockReturnValueOnce(promise)
    const { useAssistant, __assistantTest } = await fresh()
    const page = new EventTarget()
    __assistantTest({ page })

    const first = useAssistant()
    const pending = first.send('Buy paper')
    flushWatchers()
    page.dispatchEvent(new Event('beforeunload'))
    reject(new TypeError('Failed to fetch')) // the browser drops the request while unloading
    await pending
    flushWatchers()

    __assistantTest({ reset: true })
    const reopened = useAssistant()
    expect(reopened.composer.value).toBe('Buy paper')
    expect(reopened.error.value).toBe('voice.error_interrupted')
    expect(reopened.canResume.value).toBe(true) // nothing in the history yet, the text alone is worth reopening
    flushWatchers() // the restored chat is saved again

    __assistantTest({ reset: true })
    expect(useAssistant().error.value).toBe('voice.error_interrupted')
    expect(sendTurn).toHaveBeenCalledTimes(1)
  })

  it('rolls the history and draft back when the turn fails', async () => {
    sendTurn.mockRejectedValue(new Error('offline'))
    const { useAssistant } = await fresh()

    const chat = useAssistant()
    expect(await chat.send('Buy paint')).toBe(false)
    expect(chat.error.value).toBe('voice.error_assistant')
    expect(chat.messages.value).toEqual([])
    expect(chat.draft.value).toEqual([])
  })

  it('keeps a send alive after the sheet unmounts and lands it exactly once', async () => {
    const { promise, resolve } = Promise.withResolvers<TurnResponse>()
    sendTurn.mockReturnValueOnce(promise)
    const { useAssistant, __assistantTest } = await fresh()

    const sheet = useAssistant()
    void sheet.send('Buy paper')

    // The sheet closed (VoiceCapture unmounted) — the turn must not abort.
    resolve(reply(paint))
    await settle()
    flushWatchers()

    expect(sheet.messages.value.map(m => m.content)).toEqual(['Buy paper', 'Here is the draft.'])
    expect(sendTurn).toHaveBeenCalledTimes(1)

    __assistantTest({ reset: true })
    const reopened = useAssistant()
    expect(reopened.messages.value.map(m => m.content)).toEqual(['Buy paper', 'Here is the draft.'])
  })

  it('erases the signed-out account and drops its reply after another user signs in', async () => {
    const { promise, resolve } = Promise.withResolvers<TurnResponse>()
    sendTurn.mockReturnValueOnce(promise).mockResolvedValueOnce(reply(project))
    const { useAssistant } = await fresh()

    const chat = useAssistant()
    const pending = chat.send('Alice private draft')

    session.value = {}
    flushWatchers()
    expect(store.has(keyFor('u1'))).toBe(false)

    session.value = { user: { id: 'bob' } }
    flushWatchers()
    await chat.send('Bob routine')

    resolve(reply(paint))
    await pending
    await settle()
    flushWatchers()

    expect(chat.messages.value.map(m => m.content)).toEqual(['Bob routine', 'Here is the draft.'])
    expect(chat.draft.value).toEqual([project])
    expect(store.has(keyFor('u1'))).toBe(false)
  })

  it('applies partially, persists progress, and never writes the same action twice', async () => {
    sendTurn.mockResolvedValue(reply(project, { ...paint, projectId: 'p1' }))
    const { useAssistant, __assistantTest } = await fresh()

    const chat = useAssistant()
    await chat.send('Plan the office')
    flushWatchers()

    counters.failTask = true
    expect(await chat.apply()).toBe(false) // project saved, task failed
    flushWatchers()
    expect(counters.project).toBe(1)
    expect(counters.task).toBe(0)
    expect(chat.draft.value.map(a => a.id)).toEqual(['t1'])

    __assistantTest({ reset: true })
    const reopened = useAssistant()
    expect(reopened.draft.value.map(a => a.id)).toEqual([paint.id])

    counters.failTask = false
    expect(await reopened.apply()).toBe(true) // the task retry goes through
    flushWatchers()
    expect(counters.project).toBe(1)
    expect(counters.task).toBe(1)

    __assistantTest({ reset: true })
    const after = useAssistant()
    expect(await after.apply()).toBe(false) // nothing left to apply
    expect(counters.project).toBe(1)
    expect(counters.task).toBe(1)
    expect(after.draft.value).toEqual([])
  })
})

// Run the real handler, permissions and bootstrap against an isolated SQLite.
async function taskEndpoint() {
  const sql = new Database(':memory:')
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('requireUserId', async (event: { userId: string }) => event.userId)
  vi.stubGlobal('readBody', async (event: { body: unknown }) => event.body)
  vi.stubGlobal('broadcastSync', vi.fn())
  vi.stubGlobal('createError', (e: { statusCode: number; message?: string }) => Object.assign(new Error(e.message), e))
  vi.doMock('better-sqlite3', () => ({ default: function () { return sql } }))
  vi.doMock('node:fs', async (original) => ({ ...await original<object>(), mkdirSync: () => {} }))
  try {
    // Dynamic on purpose: the DB module opens SQLite on evaluation, after the mock above.
    const { default: post } = await import('../server/api/db/tasks.post')
    sql.exec(`INSERT INTO projects (id,user_id,name,created_at,updated_at)
      VALUES ('inbox','u1','Inbox','',''), ('inbox-u1','u1','Inbox','',''), ('inbox-u2','u2','Inbox','',''),
        ('project-1','u1','Office','',''), ('p-office','u1','Office','',''), ('p-home','u1','Home','',''), ('p-gone','u1','Gone','',''),
        ('p-away','u1','Away','','')`)
    // The store's view of a task, as `GET /api/db/tasks` returns it (writeSeq included).
    const taskOf = (id: string) => {
      const row = sql.prepare(`SELECT id, user_id AS userId, project_id AS projectId, title, description, status, priority,
        due_date AS dueDate, due_time AS dueTime, labels, notify_times AS notifyTimes, recurrence, write_seq AS writeSeq,
        created_at AS createdAt, updated_at AS updatedAt FROM tasks WHERE id = ?`).get(id) as Record<string, unknown> | undefined
      if (!row) return undefined
      return { ...row, labels: row.labels ? JSON.parse(row.labels as string) : [], notifyTimes: row.notifyTimes ? JSON.parse(row.notifyTimes as string) : [] }
    }
    counters.taskById = taskOf
    return {
      // Through JSON, as over HTTP: values that don't serialize are dropped, not passed on.
      post: (body: unknown, userId = 'u1') => post({ body: JSON.parse(JSON.stringify(body)), userId } as Parameters<typeof post>[0]),
      titles: () => sql.prepare('SELECT title FROM tasks ORDER BY rowid').pluck().all(),
      idOf: (title: string) => sql.prepare('SELECT id FROM tasks WHERE title = ?').pluck().get(title) as string,
      rows: () => sql.prepare('SELECT title, project_id AS projectId, due_date AS dueDate, due_time AS dueTime, priority FROM tasks ORDER BY rowid').all(),
      task: taskOf,
      seqOf: (id: string) => sql.prepare('SELECT write_seq FROM tasks WHERE id = ?').pluck().get(id),
      sql,
      close: () => { counters.taskById = undefined; sql.close() },
    }
  }
  catch (err) {
    sql.close()
    throw err
  }
  finally {
    vi.doUnmock('better-sqlite3')
    vi.doUnmock('node:fs')
  }
}

it('returns the same task for repeated keyed POSTs, scoped by user', async () => {
  vi.resetModules()
  const endpoint = await taskEndpoint()
  try {
    const body = { title: 'A', idempotencyKey: 'a-stable-key', labels: ['paint'], notifyTimes: [15] }
    const task = await endpoint.post(body)
    expect(await endpoint.post(body)).toEqual(task)
    expect(endpoint.titles()).toEqual(['A'])
    expect(task).not.toHaveProperty('idempotencyKey')

    const other = await endpoint.post({ ...body, title: 'Other account' }, 'u2')
    expect(other.id).not.toBe(task.id)
    expect(await endpoint.post({ ...body, title: 'Other account' }, 'u2')).toEqual(other)
    await endpoint.post({ title: 'Unkeyed' })
    await endpoint.post({ title: 'Unkeyed' })
    expect(endpoint.titles()).toEqual(['A', 'Other account', 'Unkeyed', 'Unkeyed'])
  }
  finally {
    endpoint.close()
  }
})

describe('numbered task updates', () => {
  it('does not let a delayed older update overwrite a newer one', async () => {
    vi.resetModules()
    const endpoint = await taskEndpoint()
    try {
      await endpoint.post({ title: 'T' })
      const id = endpoint.idOf('T')

      const newer = await endpoint.post({ _action: 'update', id, writeSeq: 2, title: 'Newer' })
      expect(newer).toEqual({ ok: true, applied: true, writeSeq: 2 })
      const stale = await endpoint.post({ _action: 'update', id, writeSeq: 1, title: 'Stale' })
      expect(stale).toEqual({ ok: true, applied: false, writeSeq: 2 })
      expect(endpoint.rows()[0]).toMatchObject({ title: 'Newer' })
    }
    finally {
      endpoint.close()
    }
  })

  it('rejects a write number that is not higher than the recorded one, per idempotency key', async () => {
    vi.resetModules()
    const endpoint = await taskEndpoint()
    try {
      await endpoint.post({ title: 'Keyed', idempotencyKey: 'card-key' })
      await endpoint.post({ title: 'Plain' })
      const keyed = endpoint.idOf('Keyed')
      const plain = endpoint.idOf('Plain')

      // The key of another task must not let a write through.
      expect(await endpoint.post({ _action: 'update', id: keyed, writeSeq: 1, idempotencyKey: 'other-key', title: 'X' }))
        .toEqual({ ok: true, applied: false, writeSeq: 0 })
      expect(endpoint.rows()[0]).toMatchObject({ title: 'Keyed' })
      // Equal numbers lose too: only a strictly higher one wins.
      expect(await endpoint.post({ _action: 'update', id: keyed, writeSeq: 1, idempotencyKey: 'card-key', title: 'X' }))
        .toEqual({ ok: true, applied: true, writeSeq: 1 })
      expect(await endpoint.post({ _action: 'update', id: keyed, writeSeq: 1, idempotencyKey: 'card-key', title: 'Y' }))
        .toEqual({ ok: true, applied: false, writeSeq: 1 })

      // An unkeyed task compares by number alone.
      expect(await endpoint.post({ _action: 'update', id: plain, writeSeq: 3, title: 'Three' })).toEqual({ ok: true, applied: true, writeSeq: 3 })
      expect(await endpoint.post({ _action: 'update', id: plain, writeSeq: 2, title: 'Two' })).toEqual({ ok: true, applied: false, writeSeq: 3 })
    }
    finally {
      endpoint.close()
    }
  })

  it('a delayed numbered chat edit loses to an unnumbered form edit', async () => {
    vi.resetModules()
    const endpoint = await taskEndpoint()
    try {
      await endpoint.post({ title: 'FormRace' })
      const id = endpoint.idOf('FormRace')
      // The form saves first, without a number of its own.
      expect(await endpoint.post({ _action: 'update', id, title: 'form-newer' })).toEqual({ ok: true, applied: true, writeSeq: 1 })
      // The delayed chat request carries the older number and loses.
      expect(await endpoint.post({ _action: 'update', id, writeSeq: 1, title: 'chat-older' })).toEqual({ ok: true, applied: false, writeSeq: 1 })
      expect(endpoint.rows()[0]).toMatchObject({ title: 'form-newer' })
    }
    finally {
      endpoint.close()
    }
  })

  it('an unnumbered edit lands as the newest write and advances the recorded number', async () => {
    vi.resetModules()
    const endpoint = await taskEndpoint()
    try {
      await endpoint.post({ title: 'T' })
      const id = endpoint.idOf('T')
      expect(await endpoint.post({ _action: 'update', id, writeSeq: 5, title: 'Five' })).toEqual({ ok: true, applied: true, writeSeq: 5 })

      // The form edit has no number of its own: the server puts it after
      // everything recorded, so a later delayed numbered request loses.
      expect(await endpoint.post({ _action: 'update', id, title: 'Later' })).toEqual({ ok: true, applied: true, writeSeq: 6 })
      expect(endpoint.seqOf(id)).toBe(6)
      expect(await endpoint.post({ _action: 'update', id, writeSeq: 5, title: 'Older' })).toEqual({ ok: true, applied: false, writeSeq: 6 })
      expect(endpoint.rows()[0]).toMatchObject({ title: 'Later' })
      expect(await endpoint.post({ _action: 'update', id, writeSeq: 7, title: 'Newest' })).toEqual({ ok: true, applied: true, writeSeq: 7 })
    }
    finally {
      endpoint.close()
    }
  })

  it('rejects a broken write number without writing', async () => {
    vi.resetModules()
    const endpoint = await taskEndpoint()
    try {
      await endpoint.post({ title: 'T' })
      const id = endpoint.idOf('T')
      await expect(endpoint.post({ _action: 'update', id, writeSeq: 0, title: 'X' })).rejects.toMatchObject({ statusCode: 400 })
      await expect(endpoint.post({ _action: 'update', id, writeSeq: 1.5, title: 'X' })).rejects.toMatchObject({ statusCode: 400 })
      await expect(endpoint.post({ _action: 'update', id, writeSeq: null, title: 'X' })).rejects.toMatchObject({ statusCode: 400 })
      await expect(endpoint.post({ _action: 'update', id, writeSeq: '2', title: 'X' })).rejects.toMatchObject({ statusCode: 400 })
      expect(endpoint.rows()[0]).toMatchObject({ title: 'T' })
    }
    finally {
      endpoint.close()
    }
  })
})

describe('assistant with Nuxt session already loaded', () => {
  // Vue is a dependency of Nuxt, not a direct dependency of the app.
  const require = createRequire(import.meta.url)
  const vue = createRequire(require.resolve('nuxt/package.json'))('vue') as typeof Vue
  const auth = vue.ref<{ user?: { id: string } }>({})
  let scope: Vue.EffectScope
  /** The component that first calls useAssistant(); sign-out unmounts it. */
  let view: Vue.EffectScope

  beforeEach(() => {
    auth.value = { user: { id: 'u1' } }
    vi.stubGlobal('useUserSession', () => ({ session: auth }))
  })

  afterEach(() => {
    view?.stop()
    scope?.stop()
    for (const [key, value] of Object.entries({
      ref: refStub, computed: computedStub, readonly: readonlyStub,
      shallowRef: shallowRefStub, toRaw: toRawStub, watch: watchStub, effectScope: effectScopeStub,
    })) vi.stubGlobal(key, value)
  })

  async function boot() {
    view?.stop()
    scope?.stop()
    scope = vue.effectScope()
    view = vue.effectScope()
    for (const key of ['ref', 'computed', 'readonly', 'shallowRef', 'toRaw'] as const) vi.stubGlobal(key, vue[key])
    // Watchers made inside a component belong to it; the rest die with this boot.
    vi.stubGlobal('watch', (...args: Parameters<typeof vue.watch>) =>
      vue.getCurrentScope() ? vue.watch(...args) : scope.run(() => vue.watch(...args)))
    // A detached scope must outlive the component, yet not leak into the next boot.
    vi.stubGlobal('effectScope', () => scope.run(() => vue.effectScope())!)
    vi.resetModules()
    // Dynamic on purpose: each boot must re-evaluate the module like a page refresh.
    // Module-level watchers and state are recreated without injecting an account.
    const { useAssistant, __assistantTest } = await import('../app/composables/useAssistant')
    __assistantTest({ storage: {
      getItem: key => store.get(key) ?? null,
      setItem: (key, value) => { store.set(key, value) },
      removeItem: key => { store.delete(key) },
    } })
    return view.run(() => useAssistant())!
  }

  it('sends again after the user edits or removes draft cards', async () => {
    sendTurn.mockResolvedValue(reply(paint, project))
    const chat = await boot()
    await chat.send('Paint the office')
    chat.update(paint.id, { title: 'Buy white paint' })
    expect(await chat.send('Add a brush')).toBe(true)
    chat.remove(project.id)
    expect(await chat.send('And a roller')).toBe(true)
    expect(sendTurn).toHaveBeenCalledTimes(3)
    expect(sendTurn.mock.calls[1]?.[1].body.draft[0].title).toBe('Buy white paint')
  })

  it('follows the next account after the first chat surface unmounts on sign-out', async () => {
    sendTurn.mockResolvedValue(reply(paint))
    const chat = await boot()
    await chat.send('Alice history')
    await vue.nextTick()
    expect(store.has(keyFor('u1'))).toBe(true)
    view.stop() // sign-out navigates to /auth and unmounts the first caller
    auth.value = {}
    await vue.nextTick()
    auth.value = { user: { id: 'bob' } }
    await vue.nextTick()
    expect(chat.messages.value).toEqual([])
    await chat.send('Bob input')
    await vue.nextTick()
    expect(store.has(keyFor('u1'))).toBe(false)
    expect(JSON.parse(store.get(keyFor('bob'))!).messages.map((m: { content: string }) => m.content))
      .toEqual(['Bob input', 'Here is the draft.'])
  })

  it('persists a conversation at authenticated startup and recovers a pending turn after refresh', async () => {
    sendTurn.mockResolvedValueOnce(reply(paint, project))
    const { promise, resolve } = Promise.withResolvers<TurnResponse>()
    sendTurn.mockReturnValueOnce(promise)
    const chat = await boot()
    await chat.send('Paint the office')
    chat.toggle(project.id)
    const pending = chat.send('Find a brush')
    await vue.nextTick()
    const saved = store.has(keyFor('u1'))
    const restored = await boot()
    resolve(reply())
    await pending
    expect(saved).toBe(true)
    expect(restored.messages.value.map(m => m.content)).toEqual(['Paint the office', 'Here is the draft.'])
    expect(restored.draft.value).toEqual([paint, project])
    expect([...restored.selected.value]).toEqual([paint.id])
    expect(restored.composer.value).toBe('Find a brush')
    expect(restored.error.value).toBe('voice.error_interrupted')
    expect(sendTurn).toHaveBeenCalledTimes(2)
  })

  it('drops the old account immediately and does not restore its late failed request', async () => {
    const { promise, reject } = Promise.withResolvers<TurnResponse>()
    sendTurn.mockResolvedValueOnce(reply(paint)).mockReturnValueOnce(promise)
    const chat = await boot()
    await chat.send('Alice history')
    const pending = chat.send('Alice private input')
    const signal = sendTurn.mock.lastCall?.[1].signal
    auth.value = {}
    await vue.nextTick()
    const signedOut = { messages: chat.messages.value.length, aborted: signal.aborted }
    auth.value = { user: { id: 'bob' } }
    reject(new Error('late failure'))
    await pending
    await vue.nextTick()
    expect(signedOut).toEqual({ messages: 0, aborted: true })
    expect(chat.messages.value).toEqual([])
    expect(chat.draft.value).toEqual([])
    expect(chat.composer.value).toBe('')
    expect(chat.error.value).toBeNull()
    expect(store.has(keyFor('u1'))).toBe(false)
  })

  it('retries a committed task once when refresh loses its response', async () => {
    const chat = await boot()
    const endpoint = await taskEndpoint()
    try {
      sendTurn.mockResolvedValue(reply({ ...paint, title: 'A' }, { ...paint, id: 't2', title: 'B' }))
      await chat.send('Two tasks')
      const written = Promise.withResolvers<void>()
      const response = Promise.withResolvers<void>()
      counters.addTask.mockImplementation(async (body) => { await endpoint.post(body) })
      counters.addTask.mockImplementationOnce(async (body) => { await endpoint.post(body) })
      counters.addTask.mockImplementationOnce(async (body) => {
        await endpoint.post(body)
        written.resolve()
        await response.promise
      })

      const applying = chat.apply()
      await written.promise
      expect(endpoint.titles()).toEqual(['A', 'B'])
      const restored = await boot()
      response.reject(new Error('page unloaded after SQLite commit'))
      expect(await applying).toBe(false)
      expect(restored.draft.value.map(action => action.id)).toEqual(['t2'])
      expect(await restored.apply()).toBe(true)
      expect(endpoint.titles()).toEqual(['A', 'B'])
    }
    finally {
      endpoint.close()
    }
  })

  /**
   * Applies A and B; B's write commits in SQLite but its reply never reaches the tab, which
   * reloads. Returns the reloaded chat with B still in the draft.
   */
  async function loseSecondReply(endpoint: Awaited<ReturnType<typeof taskEndpoint>>, bId: string, b: Partial<DraftAction> = {}) {
    const chat = await boot()
    sendTurn.mockResolvedValueOnce(reply({ ...paint, title: 'A' }, { ...paint, id: bId, title: 'B', ...b } as DraftAction))
    await chat.send('Two tasks')
    const written = Promise.withResolvers<void>()
    const response = Promise.withResolvers<void>()
    counters.addTask.mockImplementation(body => endpoint.post(body))
    counters.addTask.mockImplementationOnce(body => endpoint.post(body))
    counters.addTask.mockImplementationOnce(async (body) => {
      await endpoint.post(body)
      written.resolve()
      await response.promise
    })
    counters.updateTask.mockImplementation((id, data) => endpoint.post({ _action: 'update', id, ...data }))
    const applying = chat.apply()
    // Fails fast (instead of timing out) if the server rejects B before it reaches SQLite.
    await Promise.race([written.promise, applying.then(() => { throw new Error('second write never reached SQLite') })])
    const restored = await boot()
    response.reject(new Error('page unloaded after SQLite commit'))
    await applying
    expect(restored.draft.value.map(action => action.id)).toEqual([bId])
    return restored
  }

  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])('retries a committed task once when its card id is %s', async (bId) => {
    const endpoint = await taskEndpoint()
    try {
      const restored = await loseSecondReply(endpoint, bId)
      expect(await restored.apply()).toBe(true)
      expect(endpoint.titles()).toEqual(['A', 'B'])
    }
    finally {
      endpoint.close()
    }
  })

  it('saves a card edited after its reply was lost into the one task', async () => {
    const endpoint = await taskEndpoint()
    try {
      const restored = await loseSecondReply(endpoint, 't2')
      restored.update('t2', { title: 'B edited' })
      expect(await restored.apply()).toBe(true)
      expect(endpoint.titles()).toEqual(['A', 'B edited'])
    }
    finally {
      endpoint.close()
    }
  })

  it('keeps the edited card in the draft when saving the edit fails', async () => {
    const endpoint = await taskEndpoint()
    try {
      const restored = await loseSecondReply(endpoint, 't2')
      restored.update('t2', { title: 'B edited' })
      counters.updateTask.mockRejectedValueOnce(new Error('offline'))
      expect(await restored.apply()).toBe(false)
      expect(restored.error.value).toBe('voice.error_apply')
      expect(restored.draft.value.map(action => action.title)).toEqual(['B edited'])
      expect(await restored.apply()).toBe(true)
      expect(endpoint.titles()).toEqual(['A', 'B edited'])
    }
    finally {
      endpoint.close()
    }
  })

  it('leaves later changes to the task alone on an unedited retry', async () => {
    const endpoint = await taskEndpoint()
    try {
      const restored = await loseSecondReply(endpoint, 't2')
      await endpoint.post({ _action: 'update', id: endpoint.idOf('B'), title: 'B renamed in Today' })
      expect(await restored.apply()).toBe(true)
      expect(endpoint.titles()).toEqual(['A', 'B renamed in Today'])
      expect(counters.updateTask).not.toHaveBeenCalled()
    }
    finally {
      endpoint.close()
    }
  })

  it('sends no update on an unedited retry of a task in a project created in the same run', async () => {
    const endpoint = await taskEndpoint()
    try {
      // The projects mock never lists the created project, like a list not loaded yet after reload.
      const chat = await boot()
      sendTurn.mockResolvedValueOnce(reply(project, { ...paint, id: 't2', title: 'B', projectId: project.id }))
      await chat.send('Project and task')
      const written = Promise.withResolvers<void>()
      const response = Promise.withResolvers<void>()
      counters.addTask.mockImplementation(body => endpoint.post(body))
      counters.addTask.mockImplementationOnce(async (body) => {
        await endpoint.post(body)
        written.resolve()
        await response.promise
      })
      const applying = chat.apply()
      await written.promise
      const restored = await boot()
      response.reject(new Error('page unloaded after SQLite commit'))
      await applying
      expect(await restored.apply()).toBe(true)
      expect(endpoint.rows()).toMatchObject([{ title: 'B', projectId: 'project-1' }])
      expect(counters.updateTask).not.toHaveBeenCalled()
    }
    finally {
      endpoint.close()
    }
  })

  // Lists the app holds when the card is first sent / when it is retried after reload.
  const office = { projectId: 'p-office', dueDate: '2027-01-05', dueTime: '10:00' }
  async function editedRetry(edit: Partial<DraftAction>, opts: { list?: string[], meanwhile?: (e: Awaited<ReturnType<typeof taskEndpoint>>) => Promise<unknown> } = {}) {
    const endpoint = await taskEndpoint()
    counters.projectList.push({ id: 'p-office' }, { id: 'p-home' })
    const restored = await loseSecondReply(endpoint, 't2', office)
    counters.projectList.length = 0
    counters.projectList.push(...(opts.list ?? []).map(id => ({ id })))
    await opts.meanwhile?.(endpoint)
    restored.update('t2', edit)
    return { endpoint, restored }
  }

  it('saves an edit without moving the task when the projects list is incomplete', async () => {
    const { endpoint, restored } = await editedRetry({ title: 'B edited', dueDate: '2027-02-01', dueTime: null })
    try {
      expect(await restored.apply()).toBe(true)
      expect(endpoint.rows()[1]).toEqual({ title: 'B edited', projectId: 'p-office', dueDate: '2027-02-01', dueTime: null, priority: 'medium' })
    }
    finally {
      endpoint.close()
    }
  })

  it('keeps a project created in the same run when an edit is retried before the list loads', async () => {
    const endpoint = await taskEndpoint()
    try {
      const chat = await boot()
      sendTurn.mockResolvedValueOnce(reply(project, { ...paint, id: 't2', title: 'B', projectId: project.id }))
      await chat.send('Project and task')
      const written = Promise.withResolvers<void>()
      const response = Promise.withResolvers<void>()
      counters.addTask.mockImplementation(body => endpoint.post(body))
      counters.addTask.mockImplementationOnce(async (body) => {
        await endpoint.post(body)
        written.resolve()
        await response.promise
      })
      counters.updateTask.mockImplementation((id, data) => endpoint.post({ _action: 'update', id, ...data }))
      const applying = chat.apply()
      await written.promise
      const restored = await boot()
      response.reject(new Error('page unloaded after SQLite commit'))
      await applying
      restored.update('t2', { title: 'B edited' })
      expect(await restored.apply()).toBe(true)
      expect(endpoint.rows()).toMatchObject([{ title: 'B edited', projectId: 'project-1' }])
    }
    finally {
      endpoint.close()
    }
  })

  it('an edit of one field leaves a later change of another field alone', async () => {
    const { endpoint, restored } = await editedRetry({ title: 'B edited' }, {
      list: ['p-office', 'p-home'],
      meanwhile: e => e.post({ _action: 'update', id: e.idOf('B'), dueDate: '2027-03-03', priority: 'high' }),
    })
    try {
      expect(await restored.apply()).toBe(true)
      expect(endpoint.rows()[1]).toEqual({ title: 'B edited', projectId: 'p-office', dueDate: '2027-03-03', dueTime: '10:00', priority: 'high' })
    }
    finally {
      endpoint.close()
    }
  })

  it('saves a cleared field', async () => {
    const { endpoint, restored } = await editedRetry({ dueDate: null, dueTime: null }, { list: ['p-office', 'p-home'] })
    try {
      expect(await restored.apply()).toBe(true)
      expect(endpoint.rows()[1]).toMatchObject({ title: 'B', dueDate: null, dueTime: null })
    }
    finally {
      endpoint.close()
    }
  })

  it('moves the task when the user picked another project', async () => {
    const { endpoint, restored } = await editedRetry({ projectId: 'p-home' }, { list: ['p-office', 'p-home'] })
    try {
      expect(await restored.apply()).toBe(true)
      expect(endpoint.rows()[1]).toMatchObject({ title: 'B', projectId: 'p-home' })
    }
    finally {
      endpoint.close()
    }
  })

  it('keeps the card and shows an error when the picked project is not in the list', async () => {
    const { endpoint, restored } = await editedRetry({ projectId: 'p-gone', title: 'B edited' }, { list: ['p-office', 'p-home'] })
    try {
      expect(await restored.apply()).toBe(false)
      expect(restored.error.value).toBe('voice.error_apply')
      expect(restored.draft.value).toMatchObject([{ id: 't2', projectId: 'p-gone', title: 'B edited' }])
      expect(endpoint.rows()[1]).toMatchObject({ title: 'B', projectId: 'p-office' })
      counters.projectList.push({ id: 'p-gone' })
      expect(await restored.apply()).toBe(true)
      expect(endpoint.rows()[1]).toMatchObject({ title: 'B edited', projectId: 'p-gone' })
    }
    finally {
      endpoint.close()
    }
  })

  /** The next update commits in SQLite, then its reply is lost. */
  function loseUpdateReply(endpoint: Awaited<ReturnType<typeof taskEndpoint>>) {
    counters.updateTask.mockImplementationOnce(async (id, data) => {
      await endpoint.post({ _action: 'update', id, ...data })
      throw new Error('update reply lost after SQLite commit')
    })
  }

  /** Edit → apply with the update reply lost → reload → `back` → apply. */
  async function revertAfterLostUpdate(b: Partial<DraftAction>, edit: Partial<DraftAction>, back: Partial<DraftAction>, list: string[] = []) {
    const endpoint = await taskEndpoint()
    counters.projectList.push(...list.map(id => ({ id })))
    const restored = await loseSecondReply(endpoint, 't2', b)
    restored.update('t2', edit)
    loseUpdateReply(endpoint)
    expect(await restored.apply()).toBe(false)
    const again = await boot()
    expect(again.draft.value).toMatchObject([edit])
    again.update('t2', back)
    return { endpoint, saved: await again.apply() }
  }

  it('brings a field back when the user reverts an edit whose update reply was lost', async () => {
    const { endpoint, saved } = await revertAfterLostUpdate({}, { title: 'B edited' }, { title: 'B' })
    try {
      expect(saved).toBe(true)
      expect(endpoint.rows()).toMatchObject([{ title: 'A' }, { title: 'B' }])
    }
    finally {
      endpoint.close()
    }
  })

  it('brings date and time back when the user reverts clearing them after a lost update reply', async () => {
    const due = { dueDate: '2027-01-05', dueTime: '10:00' }
    const { endpoint, saved } = await revertAfterLostUpdate(due, { dueDate: null, dueTime: null }, due)
    try {
      expect(saved).toBe(true)
      expect(endpoint.rows()[1]).toMatchObject({ title: 'B', ...due })
    }
    finally {
      endpoint.close()
    }
  })

  it('moves the task back when the user reverts a project change after a lost update reply', async () => {
    const { endpoint, saved } = await revertAfterLostUpdate(
      { projectId: 'p-office' }, { projectId: 'p-home' }, { projectId: 'p-office' }, ['p-office', 'p-home'])
    try {
      expect(saved).toBe(true)
      expect(endpoint.rows()[1]).toMatchObject({ title: 'B', projectId: 'p-office' })
    }
    finally {
      endpoint.close()
    }
  })

  it('a second edit after a lost update reply leaves a date changed elsewhere alone', async () => {
    const endpoint = await taskEndpoint()
    try {
      const restored = await loseSecondReply(endpoint, 't2', { dueDate: '2027-01-05' })
      restored.update('t2', { title: 'B edited' })
      loseUpdateReply(endpoint)
      expect(await restored.apply()).toBe(false)
      await endpoint.post({ _action: 'update', id: endpoint.idOf('B edited'), dueDate: '2027-03-03' })
      const again = await boot()
      again.update('t2', { title: 'B third' })
      expect(await again.apply()).toBe(true)
      expect(endpoint.rows()).toMatchObject([{ title: 'A' }, { title: 'B third', dueDate: '2027-03-03' }])
    }
    finally {
      endpoint.close()
    }
  })

  it('reverting after an update that never reached the server leaves one correct task', async () => {
    const endpoint = await taskEndpoint()
    try {
      const restored = await loseSecondReply(endpoint, 't2')
      restored.update('t2', { title: 'B edited' })
      counters.updateTask.mockRejectedValueOnce(new Error('offline before the request left'))
      expect(await restored.apply()).toBe(false)
      const again = await boot()
      again.update('t2', { title: 'B' })
      expect(await again.apply()).toBe(true)
      expect(endpoint.rows()).toMatchObject([{ title: 'A' }, { title: 'B' }])
      expect(endpoint.rows()).toHaveLength(2)
    }
    finally {
      endpoint.close()
    }
  })

  it('does not reuse a pending key when a new turn puts a different task under the same id', async () => {
    const chat = await boot()
    const endpoint = await taskEndpoint()
    try {
      sendTurn.mockResolvedValueOnce(reply({ ...paint, title: 'A' }, { ...paint, id: 't2', title: 'B' }))
      await chat.send('Two tasks')
      const written = Promise.withResolvers<void>()
      const response = Promise.withResolvers<void>()
      counters.addTask.mockImplementation(async (body) => { await endpoint.post(body) })
      counters.addTask.mockImplementationOnce(async (body) => { await endpoint.post(body) })
      counters.addTask.mockImplementationOnce(async (body) => {
        await endpoint.post(body)
        written.resolve()
        await response.promise
      })
      const applying = chat.apply()
      await written.promise
      const restored = await boot()
      response.reject(new Error('page unloaded after SQLite commit'))
      await applying

      // Instead of applying again, the user asks for something else; the reply reuses id t2.
      sendTurn.mockResolvedValueOnce(reply({ ...paint, id: 't2', title: 'C' }))
      expect(await restored.send('Replace it with C')).toBe(true)
      expect(await restored.apply()).toBe(true)
      expect(endpoint.titles()).toEqual(['A', 'B', 'C'])
    }
    finally {
      endpoint.close()
    }
  })

  it('recovers only the unacknowledged action when refreshing between writes', async () => {
    // Let the account watcher run even in the old implementation; isolate the apply defect.
    auth.value = {}
    const chat = await boot()
    auth.value = { user: { id: 'u1' } }
    await vue.nextTick()
    sendTurn.mockResolvedValue(reply(project, { ...paint, projectId: project.id }))
    await chat.send('Paint the office')
    const started = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    counters.addTask.mockImplementationOnce(() => {
      started.resolve()
      return finish.promise
    })
    const applying = chat.apply()
    await started.promise
    const saved = JSON.parse(store.get(keyFor('u1'))!)
    expect(saved.draft).toEqual([{ ...paint, projectId: 'project-1' }])
    expect(saved.selected).toEqual([paint.id])
    const restored = await boot()
    finish.reject(new Error('page unloaded'))
    await applying
    expect(await restored.apply()).toBe(true)
    expect(counters.project).toBe(1)
    expect(counters.task).toBe(1)
  })

  it('replays a stale edit over its untouched fields with the next server number', async () => {
    const endpoint = await taskEndpoint()
    try {
      await endpoint.post({ title: 'T' })
      const taskId = endpoint.idOf('T')
      const chat = await boot()
      sendTurn.mockResolvedValue(reply({ type: 'update_task', id: 'u1', taskId, taskTitle: 'T', changes: { title: 'T edited' } }))
      await chat.send('Rename it')

      const seqs: Array<number | undefined> = []
      counters.updateTask.mockImplementation(async (id, data, options) => {
        seqs.push(options?.writeSeq)
        // First attempt: a newer write is already recorded on the task.
        if (seqs.length === 1) return { ok: true, applied: false }
        return await endpoint.post({ _action: 'update', id, ...data, ...options })
      })
      expect(await chat.apply()).toBe(true)
      expect(seqs).toEqual([1, 2])
      expect(endpoint.rows()[0]).toMatchObject({ title: 'T edited' })
      expect(endpoint.sql.prepare('SELECT write_seq FROM tasks WHERE id = ?').pluck().get(taskId)).toBe(2)
    }
    finally {
      endpoint.close()
    }
  })

  it('keeps the card and never shows it as saved while the writes keep losing', async () => {
    const endpoint = await taskEndpoint()
    try {
      await endpoint.post({ title: 'T' })
      const chat = await boot()
      sendTurn.mockResolvedValue(reply({ type: 'update_task', id: 'u1', taskId: endpoint.idOf('T'), taskTitle: 'T', changes: { title: 'T edited' } }))
      await chat.send('Rename it')

      const seqs: number[] = []
      counters.updateTask.mockImplementation((_id, _data, options) => {
        seqs.push(options?.writeSeq as number)
        return { ok: true, applied: false }
      })
      // One attempt, one safe replay with the next number, then the edit
      // gives up: the card is never marked saved and the payload is never
      // resent a third time to beat whatever the server now holds.
      expect(await chat.apply()).toBe(false)
      expect(chat.error.value).toBe('voice.error_apply')
      expect(chat.draft.value.map(a => a.id)).toEqual(['u1'])
      expect(endpoint.rows()[0]).toMatchObject({ title: 'T' })
      expect(seqs).toEqual([1, 2])
      await vue.nextTick()
      expect(JSON.parse(store.get(keyFor('u1'))!).keys).toEqual([['u1', expect.objectContaining({ seq: 2 })]])
    }
    finally {
      endpoint.close()
    }
  })

  it('keeps the write number across a reload and starts an old record at 1', async () => {
    const endpoint = await taskEndpoint()
    try {
      await endpoint.post({ title: 'T' })
      const chat = await boot()
      sendTurn.mockResolvedValue(reply({ type: 'update_task', id: 'u1', taskId: endpoint.idOf('T'), taskTitle: 'T', changes: { title: 'T edited' } }))
      await chat.send('Rename it')

      // The update commits, its reply is lost: the number 1 is saved before the retry.
      counters.updateTask.mockImplementationOnce(async (id, data, options) => {
        await endpoint.post({ _action: 'update', id, ...data, ...options })
        throw new Error('update reply lost after SQLite commit')
      })
      expect(await chat.apply()).toBe(false)

      const reopened = await boot()
      const seqs: Array<number | undefined> = []
      counters.updateTask.mockImplementation(async (id, data, options) => {
        seqs.push(options?.writeSeq)
        return await endpoint.post({ _action: 'update', id, ...data, ...options })
      })
      expect(await reopened.apply()).toBe(true)
      expect(seqs).toEqual([2])
      expect(endpoint.rows()[0]).toMatchObject({ title: 'T edited' })
    }
    finally {
      endpoint.close()
    }
  })

  /**
   * FAIL-1 from the review: the form saves without a number, the delayed
   * numbered chat request arrives later and must lose to it — in the database
   * and in the chat, which must not show «Saved».
   */
  it('an unnumbered form edit wins over a delayed numbered chat edit', async () => {
    vi.resetModules()
    const endpoint = await taskEndpoint()
    try {
      await endpoint.post({ title: 'FormRace' })
      const taskId = endpoint.idOf('FormRace')
      const chat = await boot()
      sendTurn.mockResolvedValue(reply({ type: 'update_task', id: 'u1', taskId, taskTitle: 'FormRace', changes: { title: 'chat-older' } }))
      await chat.send('Rename it')

      // The old tab still shows the task as it was when the edit was made.
      let actual = endpoint.task(taskId)
      counters.taskById = () => actual
      // The form saves first: its unnumbered edit takes the next write number.
      await endpoint.post({ _action: 'update', id: taskId, title: 'form-newer' })
      expect(endpoint.seqOf(taskId)).toBe(1)

      // The delayed chat request arrives afterwards and loses.
      counters.updateTask.mockImplementation(async (id, data, options) => {
        const res = await endpoint.post({ _action: 'update', id, ...data, ...options })
        if (res && typeof res === 'object' && 'applied' in res && res.applied === false) actual = endpoint.task(taskId)
        return res
      })
      expect(await chat.apply()).toBe(false)
      expect(chat.error.value).toBe('voice.error_apply')
      expect(chat.draft.value.map(a => a.id)).toEqual(['u1'])
      expect(endpoint.rows()[0]).toMatchObject({ title: 'form-newer' })
      expect(endpoint.seqOf(taskId)).toBe(1)
    }
    finally {
      endpoint.close()
    }
  })

  /**
   * FAIL-2 from the review: a newer numbered write is already recorded; the
   * stale chat edit must not resend its old payload with a higher number.
   */
  it('a stale chat edit never replays its old payload over a newer write', async () => {
    vi.resetModules()
    const endpoint = await taskEndpoint()
    try {
      await endpoint.post({ title: 'T' })
      const taskId = endpoint.idOf('T')
      const chat = await boot()
      sendTurn.mockResolvedValue(reply({ type: 'update_task', id: 'u1', taskId, taskTitle: 'T', changes: { title: 'old-delayed-seq1' } }))
      await chat.send('Rename it')

      // The old tab still shows the task as it was before the newer write.
      let actual = endpoint.task(taskId)
      counters.taskById = () => actual
      await endpoint.post({ _action: 'update', id: taskId, writeSeq: 2, title: 'newer-seq2' })

      const seqs: number[] = []
      counters.updateTask.mockImplementation(async (id, data, options) => {
        seqs.push(options?.writeSeq as number)
        const res = await endpoint.post({ _action: 'update', id, ...data, ...options })
        if (res && typeof res === 'object' && 'applied' in res && res.applied === false) actual = endpoint.task(taskId)
        return res
      })
      expect(await chat.apply()).toBe(false)
      expect(chat.error.value).toBe('voice.error_apply')
      expect(chat.draft.value.map(a => a.id)).toEqual(['u1'])
      expect(seqs).toEqual([1])
      expect(endpoint.rows()[0]).toMatchObject({ title: 'newer-seq2' })
      expect(endpoint.seqOf(taskId)).toBe(2)
      // The card counter synced with the server's number out of the refusal.
      await vue.nextTick()
      expect(JSON.parse(store.get(keyFor('u1'))!).keys).toEqual([['u1', expect.objectContaining({ seq: 2 })]])

      // The synced counter makes the next explicit apply win in one request.
      counters.updateTask.mockImplementation(async (id, data, options) => endpoint.post({ _action: 'update', id, ...data, ...options }))
      expect(await chat.apply()).toBe(true)
      expect(endpoint.rows()[0]).toMatchObject({ title: 'old-delayed-seq1' })
      expect(endpoint.seqOf(taskId)).toBe(3)
    }
    finally {
      endpoint.close()
    }
  })

  /** A stale edit whose fields nobody touched is replayed once, keeping the changes made elsewhere. */
  it('replays a stale edit when its fields are untouched and keeps the changes made elsewhere', async () => {
    vi.resetModules()
    const endpoint = await taskEndpoint()
    try {
      await endpoint.post({ title: 'T' })
      const taskId = endpoint.idOf('T')
      const chat = await boot()
      sendTurn.mockResolvedValue(reply({ type: 'update_task', id: 'u1', taskId, taskTitle: 'T', changes: { title: 'T edited' } }))
      await chat.send('Rename it')

      // Another client changes a field this edit does not touch.
      await endpoint.post({ _action: 'update', id: taskId, dueDate: '2027-03-03', priority: 'high' })
      expect(endpoint.seqOf(taskId)).toBe(1)

      counters.updateTask.mockImplementation(async (id, data, options) => endpoint.post({ _action: 'update', id, ...data, ...options }))
      expect(await chat.apply()).toBe(true)
      expect(endpoint.rows()[0]).toMatchObject({ title: 'T edited', dueDate: '2027-03-03', priority: 'high' })
      expect(endpoint.seqOf(taskId)).toBe(2)
    }
    finally {
      endpoint.close()
    }
  })
})

/**
 * Every short chain of lost replies, failed requests, edits, reverts, changes made elsewhere and
 * reloads, ended by one successful apply, against the real handler on SQLite. Steps:
 *   LC / LU / FB  apply: the create commits and its reply is lost / the update commits and its reply
 *                 is lost / the first request fails before it reaches the server; a trailing R reloads
 *   E* / V*       edit a field on the card / put it back to its first value
 *   F*            change a field of the task elsewhere (never one the user edits in that chain)
 * Fields: t = title, d = date with time, p = project (existing, or created by the same apply).
 * One test per project kind, first apply (LC, LCR, or FB with FBR) and first field step (E or F, and
 * its field), plus one per kind for chains touching no field; the tests share one SQLite and drop
 * each chain's rows after it.
 */
describe('lost replies in every short chain', () => {
  type Field = 't' | 'd' | 'p'
  type Values = { title?: string; dueDate?: string | null; dueTime?: string | null; projectId?: string | null }
  const FIELDS: Field[] = ['t', 'd', 'p']
  const STEPS = ['LC', 'LCR', 'LU', 'LUR', 'FB', 'FBR', ...FIELDS.flatMap(f => [`E${f}`, `V${f}`, `F${f}`])]
  const EDIT: Record<Field, Values> = { t: { title: 'T edited' }, d: { dueDate: '2027-02-02', dueTime: null }, p: { projectId: 'p-home' } }
  const ELSEWHERE: Record<Field, Values> = { t: { title: 'T elsewhere' }, d: { dueDate: '2027-03-03', dueTime: '18:30' }, p: { projectId: 'p-away' } }

  /** Chains of 2–4 steps that start with an apply and in which every step can matter. */
  function chains(): string[][] {
    const out: string[][] = []
    const grow = (chain: string[]) => {
      if (chain.length >= 2) out.push(chain)
      if (chain.length === 4) return
      const row = chain.some(s => s.startsWith('LC'))
      const edited = new Set<string>()
      for (const s of chain) {
        if (s[0] === 'E') edited.add(s[1]!)
        if (s[0] === 'V') edited.delete(s[1]!)
      }
      for (const s of STEPS) {
        const f = s[1]!
        const fits = !chain.length ? /^(LC|FB)/.test(s)
          : s.startsWith('LU') ? row && (edited.size > 0 || chain.some(c => c[0] === 'V'))
          : s[0] === 'E' ? !edited.has(f) && !chain.includes(`F${f}`)
          : s[0] === 'V' ? edited.has(f)
          : s[0] === 'F' ? row && !chain.includes(s) && !chain.includes(`E${f}`)
          : true
        if (fits) grow([...chain, s])
      }
    }
    grow([])
    return out
  }

  const ALL = chains()
  /** The test a chain belongs to: its first apply and first field step; '-' when it touches no field. */
  const testOf = (chain: string[]) => {
    const step = chain.find(s => /^[EF][tdp]$/.test(s))
    return step ? `${chain[0] === 'FBR' ? 'FB' : chain[0]} ${step}` : '-'
  }
  const FIELD_NAMES: Record<Field, string> = { t: 'the title', d: 'the date with time', p: 'the project' }
  const STARTS = { LC: 'a lost create reply', LCR: 'a lost create reply and a reload', FB: 'a request failed before writing' }
  /** Per test, a chain that must reach its last step; for E after LC or LCR, the one the sixth review found. */
  const TESTS = [
    ...Object.entries(STARTS).flatMap(([start, what]) => FIELDS.flatMap((f, i) => {
      const other = FIELDS[(i + 1) % FIELDS.length]
      return [
        {
          key: `${start} E${f}`,
          name: `chains that start with ${what} and first edit ${FIELD_NAMES[f]} on the card`,
          whole: start === 'FB' ? `FB E${f} LCR V${f}` : `${start} E${f} LUR V${f}`,
        },
        {
          key: `${start} F${f}`,
          name: `chains that start with ${what} and first change ${FIELD_NAMES[f]} elsewhere`,
          whole: start === 'FB' ? `FB LC F${f} E${other}` : `${start} F${f} E${other} LUR`,
        },
      ]
    })),
    { key: '-', name: 'chains that touch no field', whole: 'FB LCR' },
  ]
  // Prepared once for every test: importing the handler and the composable is the slow part.
  let shared: Promise<{ endpoint: Awaited<ReturnType<typeof taskEndpoint>>; mod: Awaited<ReturnType<typeof fresh>> }> | undefined
  const setup = () => shared ??= (async () => {
    vi.resetModules()
    watchers = []
    const endpoint = await taskEndpoint()
    return { endpoint, mod: await fresh() }
  })()
  afterAll(async () => { (await shared)?.endpoint.close() })
  let projects = 0

  for (const made of [false, true]) {
    for (const { key, name, whole } of TESTS) {
      const kind = made ? 'a project created by the apply' : 'an existing project'
      it(`with ${kind}, ${name} end with one task holding the card's fields and the changes made elsewhere`, async () => {
        const { failures, ran } = await runChains(made, key)
        expect(failures).toEqual([])
        expect(ran).toContain(whole)
      }, 20_000) // at most 185 chains: about 0.3 s on an idle machine, 4 s at the slowest seen under load
    }
  }

  /** Runs every chain of one test; returns the failures and the chains that reached their last step. */
  async function runChains(made: boolean, key: string) {
    const { endpoint, mod: { useAssistant, __assistantTest } } = await setup()
    const sql = {
      rows: endpoint.sql.prepare(
        'SELECT id, title, due_date AS dueDate, due_time AS dueTime, project_id AS projectId FROM tasks WHERE description = ?'),
      addProject: endpoint.sql.prepare(`INSERT INTO projects (id,user_id,name,created_at,updated_at) VALUES (?,'u1',?,'','')`),
      projectsNamed: endpoint.sql.prepare('SELECT id FROM projects WHERE name = ?').pluck(),
      dropTasks: endpoint.sql.prepare('DELETE FROM tasks WHERE description = ?'),
      dropProjects: endpoint.sql.prepare('DELETE FROM projects WHERE name = ?'),
    }
    counters.projectList.push(...['p-office', 'p-home', 'p-away'].map(id => ({ id })))
    counters.addProject = async ({ name }) => {
      const id = `made-${++projects}`
      sql.addProject.run(id, name)
      counters.projectList.push({ id })
      return { id }
    }
    let mode = 'ok'
    let fired = false
    counters.addTask.mockImplementation(async (body) => {
      if (mode === 'FB' && !fired) { fired = true; throw new Error('offline') }
      const task = await endpoint.post(body)
      if (mode === 'LC' && !fired) { fired = true; throw new Error('create reply lost') }
      return task
    })
    counters.updateTask.mockImplementation(async (id, data, options) => {
      if (mode === 'FB' && !fired) { fired = true; throw new Error('offline') }
      await endpoint.post({ _action: 'update', id, ...data, ...options })
      if (mode === 'LU' && !fired) { fired = true; throw new Error('update reply lost') }
    })
    const rowsOf = (tag: string) => sql.rows.all(tag) as Array<Required<Values> & { id: string }>

    /**
     * Runs one chain; returns a failure or null, and whether it reached its last step. A failure
     * injected into an apply that sent no request ends the chain there: that apply is its last.
     */
    async function run(chain: string[]): Promise<{ failure: string | null; whole: boolean }> {
      const tag = `${made ? 'project created by the apply' : 'existing project'}: ${chain.join(' ')}`
      const fail = (failure: string) => ({ failure: `${tag}: ${failure}`, whole: false })
      try {
        store.clear()
        __assistantTest({ reset: true })
        let chat = useAssistant()
        const card: Record<Field, Values> = { t: { title: 'T' }, d: { dueDate: '2027-01-05', dueTime: '10:00' }, p: { projectId: made ? 'pc' : 'p-office' } }
        sendTurn.mockResolvedValueOnce(reply(
          ...(made ? [{ id: 'pc', type: 'create_project', name: tag, description: null } as DraftAction] : []),
          { ...paint, id: 'tb', description: tag, ...card.t, ...card.d, ...card.p } as DraftAction,
        ))
        await chat.send('Plan it')
        const first = { ...card }
        const touched = new Set<Field>()
        const elsewhere: Partial<Record<Field, Values>> = {}
        const noteEdits = () => {
          for (const f of FIELDS) if (JSON.stringify(card[f]) !== JSON.stringify(first[f])) touched.add(f)
        }
        /** The rows after an apply that reported success. */
        const check = (): string | null => {
          if (chat.draft.value.some(a => a.id === 'tb')) return `${tag}: «Saved!» with the card still in the draft`
          const rows = rowsOf(tag)
          if (rows.length !== 1) return `${tag}: ${rows.length} task rows`
          if (made) {
            const count = sql.projectsNamed.all(tag).length
            if (count !== 1) return `${tag}: ${count} projects`
          }
          const want = Object.assign({}, ...FIELDS.map(f => (touched.has(f) ? card[f] : elsewhere[f] ?? first[f]))) as Values
          const got = rows[0]!
          const keys = ['title', 'dueDate', 'dueTime', 'projectId'] as const
          if (keys.some(k => got[k] !== want[k])) {
            return `${tag}: row ${JSON.stringify(keys.map(k => got[k]))}, expected ${JSON.stringify(keys.map(k => want[k]))}`
          }
          return null
        }
        let applies = 0
        for (const step of chain) {
          const f = step[1] as Field
          if (/^(LC|LU|FB)/.test(step)) {
            noteEdits()
            mode = step.slice(0, 2)
            fired = false
            const saved = await chat.apply()
            if (!fired) return saved ? { failure: check(), whole: false } : fail(`apply failed with nothing injected (${chat.error.value})`)
            if (saved) return fail('«Saved!» after a failed write')
            if (made && !applies++) {
              const id = sql.projectsNamed.get(tag) as string
              first.p = card.p = { projectId: id }
            }
            if (step.endsWith('R')) {
              flushWatchers()
              __assistantTest({ reset: true })
              chat = useAssistant()
            }
          }
          else if (step[0] === 'E' || step[0] === 'V') {
            card[f] = step[0] === 'E' ? EDIT[f] : first[f]
            chat.update('tb', card[f] as Partial<DraftAction>)
          }
          else {
            await endpoint.post({ _action: 'update', id: rowsOf(tag)[0]!.id, ...ELSEWHERE[f] })
            elsewhere[f] = ELSEWHERE[f]
          }
        }
        noteEdits()
        mode = 'ok'
        if (!await chat.apply()) return fail(`the last apply failed (${chat.error.value})`)
        return { failure: check(), whole: true }
      }
      finally {
        // Keep the tables small: every lookup by tag scans them.
        sql.dropTasks.run(tag)
        for (const id of sql.projectsNamed.all(tag)) counters.projectList.splice(counters.projectList.findIndex(p => p.id === id), 1)
        sql.dropProjects.run(tag)
      }
    }

    const failures: string[] = []
    const ran: string[] = []
    for (const chain of ALL) {
      if (testOf(chain) !== key) continue
      const { failure, whole } = await run(chain)
      if (whole) ran.push(chain.join(' '))
      if (failure) failures.push(failure)
    }
    return { failures, ran }
  }
})
