import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import type * as Vue from 'vue'
import type { DraftAction, TurnResponse } from '../shared/assistant'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
  updateTask: vi.fn<(id: string, data: Record<string, unknown>) => Promise<unknown>>(),
}))

vi.mock('../app/stores/projects', () => ({
  useProjectsStore: () => ({
    add: async () => ({ id: `project-${++counters.project}` }),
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
    update: async (id: string, data: Record<string, unknown>) => { await counters.updateTask(id, data) },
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
        ('project-1','u1','Office','',''), ('p-office','u1','Office','',''), ('p-home','u1','Home','',''), ('p-gone','u1','Gone','','')`)
    return {
      // Through JSON, as over HTTP: values that don't serialize are dropped, not passed on.
      post: (body: unknown, userId = 'u1') => post({ body: JSON.parse(JSON.stringify(body)), userId } as Parameters<typeof post>[0]),
      titles: () => sql.prepare('SELECT title FROM tasks ORDER BY rowid').pluck().all(),
      idOf: (title: string) => sql.prepare('SELECT id FROM tasks WHERE title = ?').pluck().get(title) as string,
      rows: () => sql.prepare('SELECT title, project_id AS projectId, due_date AS dueDate, due_time AS dueTime, priority FROM tasks ORDER BY rowid').all(),
      close: () => sql.close(),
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
})
