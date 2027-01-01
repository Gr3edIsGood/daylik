/**
 * An object created twice from the assistant chat.
 *
 * The stand is the production path end to end — the real composable, the real Pinia stores and
 * the real API handlers on SQLite — with only the model replaced. The model is asked what it
 * was shown, so the tests pin the prompt as well as the app's own guard.
 */
import { createRequire } from 'node:module'
import Database from 'better-sqlite3'
import type * as Vue from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildAssistantMessages, type AssistantContext } from '../server/utils/assistant'
import type { AssistantChat } from '../app/composables/useAssistant'
import type { TurnRequest } from '../shared/assistant'

// The app and server modules are imported dynamically on purpose: each boot must evaluate them
// again, after the stubs are installed and after vi.resetModules(), as a fresh tab would.

const require = createRequire(import.meta.url)
const vue = createRequire(require.resolve('nuxt/package.json'))('vue') as typeof Vue

type Msg = { role: string; content: string }
type Model = (messages: Msg[]) => string
type Kind = 'task' | 'note' | 'expense' | 'contact' | 'habit' | 'project'

const SAY: Record<Kind, string> = {
  task: 'Создай задачу купить краску',
  note: 'Запиши заметку: код домофона 4512',
  expense: 'Потратил 450 на продукты',
  contact: 'Добавь контакт Пётр Смирнов, клиент',
  habit: 'Каждый день зарядка',
  project: 'Заведи проект Ремонт дачи',
}
/** What the user would recognize as the object; the model looks for it in the prompt. */
const TITLE: Record<Kind, string> = {
  task: 'Купить краску', note: 'Код домофона 4512', expense: 'Продукты 450', contact: 'Пётр Смирнов', habit: 'Зарядка', project: 'Ремонт дачи',
}
/** The model's own output for each request, with the ids its prompt's examples name. */
const RAW: Record<Kind, Record<string, unknown>> = {
  task:    { type: 'create_task', id: 't1', title: TITLE.task, projectId: null, dueDate: null, dueTime: null, priority: 'medium', notifyMins: [], description: null },
  note:    { type: 'create_note', id: 'n1', kind: 'note', title: null, content: TITLE.note },
  expense: { type: 'add_transaction', id: 'm1', kind: 'expense', amount: 450, categoryId: null, accountId: null, date: 'today', note: TITLE.expense },
  contact: { type: 'create_contact', id: 'c1', name: TITLE.contact, relationship: 'client', company: null },
  habit:   { type: 'create_routine', id: 'r1', title: TITLE.habit, repeatDays: ['mon'], preferredTime: null, notifyTimes: [] },
  project: { type: 'create_project', id: 'p1', name: TITLE.project, description: null },
}
const TABLE: Record<Kind, string> = {
  task: 'tasks', note: 'library_items', expense: 'transactions', contact: 'contacts', habit: 'routines', project: 'projects',
}
const URL: Record<Kind, string> = {
  task: '/api/db/tasks', note: '/api/db/library', expense: '/api/db/finance', contact: '/api/db/contacts', habit: '/api/db/routines', project: '/api/db/projects',
}
const KINDS = Object.keys(SAY) as Kind[]

const contextOf = (messages: Msg[]) => messages[1]!.content
const draftOf = (messages: Msg[]) => JSON.parse(contextOf(messages).split('Current draft:\n')[1]!) as Array<{ id: string }>

/**
 * A model that answers from the prompt alone: every request still visible in the conversation
 * goes into the draft, unless the prompt shows the object as already there.
 */
const promptOnly: Model = (messages) => {
  const facts = contextOf(messages).split('Current draft:')[0]!
  const draft = draftOf(messages)
  const asked = messages.slice(2).filter(m => m.role === 'user').map(m => m.content)
  const actions: unknown[] = [...draft]
  for (const kind of KINDS) {
    if (!asked.includes(SAY[kind]) || draft.some(a => a.id === RAW[kind].id) || facts.includes(TITLE[kind])) continue
    actions.push(RAW[kind])
  }
  return JSON.stringify({ reply: 'Подготовил черновик.', needsAnswer: false, actions })
}
/** A model that proposes the card again whatever the prompt says. */
const repeats = (actions: unknown[]): Model => () => JSON.stringify({ reply: 'Подготовил черновик.', needsAnswer: false, actions })

let sql: Database.Database
let model: Model
let prompts: Msg[][]
let turnBodies: Array<Record<string, unknown>>
let storage: Map<string, string>
let routes: Record<string, (event: unknown) => Promise<unknown>>
/** URLs whose next POST commits in SQLite but loses its answer. */
let loseReply: Set<string>
let scope: Vue.EffectScope | undefined
let chat: AssistantChat
const session = vue.ref({ user: { id: 'u1' } })

const count = (kind: Kind) =>
  sql.prepare(`SELECT count(*) FROM ${TABLE[kind]}${kind === 'project' ? ` WHERE id NOT LIKE 'inbox-%'` : ''}`).pluck().get() as number

/** A tab: its own module instances and stores, the given saved conversation. */
async function boot(saved: Map<string, string> = storage) {
  scope?.stop()
  vi.resetModules()
  const { createPinia, setActivePinia } = await import('pinia')
  setActivePinia(createPinia())
  // As the layout does on sign-in: without the project list there is no Inbox id to write into.
  const { useProjectsStore } = await import('../app/stores/projects')
  const { useTasksStore } = await import('../app/stores/tasks')
  const { useRoutinesStore } = await import('../app/stores/routines')
  const { useContactsStore } = await import('../app/stores/contacts')
  const { useLibraryStore } = await import('../app/stores/library')
  const { useFinanceStore } = await import('../app/stores/finance')
  await Promise.all([
    useProjectsStore().hydrate(), useTasksStore().hydrate(), useRoutinesStore().hydrate(),
    useContactsStore().hydrate(), useLibraryStore().hydrate(), useFinanceStore().hydrate(),
  ])
  const mod = await import('../app/composables/useAssistant')
  mod.__assistantTest({ storage: {
    getItem: k => saved.get(k) ?? null, setItem: (k, v) => { saved.set(k, v) }, removeItem: (k) => { saved.delete(k) },
  } })
  scope = vue.effectScope()
  const pending = (await import('../app/stores/pendingDeletions')).usePendingDeletions()
  return { chat: scope.run(() => mod.useAssistant())!, library: useLibraryStore(), pending }
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T12:00:00') })
  sql = new Database(':memory:')
  model = promptOnly
  prompts = []
  turnBodies = []
  storage = new Map()
  loseReply = new Set()

  for (const key of ['ref', 'computed', 'readonly', 'shallowRef', 'toRaw', 'watch', 'effectScope', 'nextTick', 'reactive'] as const) vi.stubGlobal(key, vue[key])
  vi.stubGlobal('onMounted', () => {})
  vi.stubGlobal('useI18n', () => ({ locale: vue.ref('ru') }))
  vi.stubGlobal('useUserSession', () => ({ session }))
  vi.stubGlobal('defineEventHandler', (h: unknown) => h)
  vi.stubGlobal('requireUserId', async (e: { userId?: string }) => e.userId ?? 'u1')
  vi.stubGlobal('readBody', async (e: { body: unknown }) => e.body)
  vi.stubGlobal('broadcastSync', () => {})
  vi.stubGlobal('createError', (e: { message?: string }) => Object.assign(new Error(e.message), e))
  vi.doMock('better-sqlite3', () => ({ default: function () { return sql } }))
  vi.doMock('node:fs', async original => ({ ...await original<object>(), mkdirSync: () => {} }))

  // The server side, real code.
  await import('../server/db/index')
  sql.exec(`INSERT INTO users (id,username,display_name,password_hash,created_at) VALUES ('u1','u1','u1','x',''), ('u2','u2','u2','x','');
    INSERT INTO projects (id,user_id,name,created_at,updated_at) VALUES ('inbox-u1','u1','Inbox','',''), ('inbox-u2','u2','Inbox','','')`)
  const assistant = await import('../server/utils/assistant')
  const context = await import('../server/utils/assistantContext')
  const plus = await import('../server/utils/entitlements')
  const seed = await import('../server/utils/financeSeed')
  vi.stubGlobal('runAssistantTurn', assistant.runAssistantTurn)
  vi.stubGlobal('loadAssistantContext', context.loadAssistantContext)
  vi.stubGlobal('runPlusAssistantTurn', plus.runPlusAssistantTurn)
  vi.stubGlobal('PlusAccessError', plus.PlusAccessError)
  vi.stubGlobal('ensureFinanceBootstrap', seed.ensureFinanceBootstrap)
  vi.stubGlobal('createAssistantChat', () => async (messages: Msg[]) => { prompts.push(messages); return model(messages) })
  vi.spyOn(console, 'info').mockImplementation(() => {})

  routes = {
    'POST /api/assistant/turn': (await import('../server/api/assistant/turn.post')).default as never,
    'POST /api/db/tasks':    (await import('../server/api/db/tasks.post')).default as never,
    'GET /api/db/tasks':     (await import('../server/api/db/tasks.get')).default as never,
    'GET /api/db/projects':  (await import('../server/api/db/projects.get')).default as never,
    'POST /api/db/projects': (await import('../server/api/db/projects.post')).default as never,
    'POST /api/db/library':  (await import('../server/api/db/library.post')).default as never,
    'GET /api/db/library':   (await import('../server/api/db/library.get')).default as never,
    'POST /api/db/contacts': (await import('../server/api/db/contacts.post')).default as never,
    'GET /api/db/contacts':  (await import('../server/api/db/contacts.get')).default as never,
    'POST /api/db/routines': (await import('../server/api/db/routines.post')).default as never,
    'GET /api/db/routines':  (await import('../server/api/db/routines.get')).default as never,
    'POST /api/db/finance':  (await import('../server/api/db/finance.post')).default as never,
    'GET /api/db/finance':   (await import('../server/api/db/finance.get')).default as never,
  }
  vi.stubGlobal('$fetch', async (url: string, options: { method?: string; body?: Record<string, unknown> } = {}) => {
    const handler = routes[`${options.method ?? 'GET'} ${url}`]
    if (!handler) throw new Error(`no route ${options.method} ${url}`)
    const body = options.body && JSON.parse(JSON.stringify(options.body)) as Record<string, unknown>
    if (url === '/api/assistant/turn') turnBodies.push(body!)
    const answer = await handler({ body })
    if (loseReply.delete(url)) throw new TypeError('Failed to fetch')
    return answer && JSON.parse(JSON.stringify(answer))
  })

  chat = (await boot()).chat
})

afterEach(() => {
  scope?.stop()
  sql.close()
  vi.doUnmock('better-sqlite3')
  vi.doUnmock('node:fs')
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the next turn knows what was applied', () => {
  it.each(KINDS)('%s: the model is shown the saved object and proposes nothing again', async (kind) => {
    await chat.send(SAY[kind])
    expect(await chat.apply()).toBe(true)
    expect(count(kind)).toBe(1)

    expect(await chat.send('Спасибо, а что у меня на завтра?')).toBe(true)
    expect(turnBodies.at(-1)!.saved).toEqual([{ id: expect.any(String), card: expect.objectContaining({ type: RAW[kind].type }) }])
    expect(contextOf(prompts.at(-1)!)).toContain('Saved from this conversation')
    expect(chat.draft.value).toEqual([])
    expect(count(kind)).toBe(1)
  })

  it.each(KINDS)('%s: a card the model proposes again is never ticked, and nothing is written', async (kind) => {
    await chat.send(SAY[kind])
    expect(await chat.apply()).toBe(true)

    model = repeats([RAW[kind]])
    expect(await chat.send('Спасибо')).toBe(true)
    expect(chat.draft.value.map(a => a.id)).toEqual([RAW[kind].id])
    expect(chat.selectedCount.value).toBe(0)
    expect(chat.canApply.value).toBe(false)
    expect(await chat.apply()).toBe(false)
    expect(count(kind)).toBe(1)
  })

  it.each(KINDS)('%s: the user can still save a second one by ticking the card', async (kind) => {
    await chat.send(SAY[kind])
    expect(await chat.apply()).toBe(true)

    model = repeats([RAW[kind]])
    await chat.send('Спасибо')
    const id = chat.draft.value[0]!.id
    if (!chat.selected.value.has(id)) chat.toggle(id)
    expect(await chat.apply()).toBe(true)
    expect(count(kind)).toBe(2)
  })

  it('remembers what was saved across a reload', async () => {
    await chat.send(SAY.note)
    expect(await chat.apply()).toBe(true)
    const reopened = (await boot(storage)).chat

    model = repeats([RAW.note])
    expect(await reopened.send('Спасибо')).toBe(true)
    expect(turnBodies.at(-1)!.saved).toEqual([{ id: expect.any(String), card: expect.objectContaining({ content: TITLE.note }) }])
    expect(reopened.selectedCount.value).toBe(0)
    expect(count('note')).toBe(1)
  })

  it('a different expense also waits for a tick, and the tick saves it', async () => {
    await chat.send(SAY.expense)
    expect(await chat.apply()).toBe(true)

    model = repeats([{ ...RAW.expense, id: 'm2', amount: 300, note: 'Такси' }])
    await chat.send('Потратил 300 на такси')
    expect(chat.selectedCount.value).toBe(0)
    chat.toggle('m2')
    expect(await chat.apply()).toBe(true)
    expect(count('expense')).toBe(2)
  })

  it('continuing without applying keeps the card ticked, and one apply writes once', async () => {
    await chat.send(SAY.note)
    model = repeats([RAW.note])
    await chat.send('Спасибо')
    expect(chat.selectedCount.value).toBe(1)
    expect(await chat.apply()).toBe(true)
    expect(count('note')).toBe(1)
  })

  it('tells the model which saved objects the user deleted', async () => {
    const context = buildAssistantMessages({
      input: 'спасибо', history: [], draft: [], locale: 'ru',
      clock: { date: '2026-12-31', time: '12:00', timezone: 'Europe/Moscow' },
      saved: [
        { id: 'note-1', card: { type: 'create_note', id: 'n1', kind: 'note', title: null, content: 'пин от сейфа 4821' } },
        { id: 'task-1', deleted: true, card: { type: 'create_task', id: 't1', title: 'Полить фикус', projectId: null, dueDate: '2027-01-02', dueTime: '10:00', priority: 'medium', notifyMins: [], description: null } },
      ],
    } as TurnRequest, { inboxId: 'inbox-u1', projects: [], tasks: [], contacts: [], routines: [], categories: [], accounts: [] } satisfies AssistantContext)[1]!.content
    expect(context).toContain('Saved from this conversation')
    expect(context).toContain('note [note-1] "пин от сейфа 4821"')
    expect(context).toContain('task [task-1] "Полить фикус" (due 2027-01-02 10:00) (deleted by the user)')
  })
})

describe('a reply lost after the server wrote the object', () => {
  it.each(KINDS)('%s: applying again writes once', async (kind) => {
    await chat.send(SAY[kind])
    loseReply.add(URL[kind])
    expect(await chat.apply()).toBe(false)
    expect(count(kind)).toBe(1)

    expect(await chat.apply()).toBe(true)
    expect(count(kind)).toBe(1)
  })

  it('task: «сделай на 10:00» lands in the one task once the user says it is an edit', async () => {
    await chat.send(SAY.task)
    loseReply.add(URL.task)
    expect(await chat.apply()).toBe(false)

    // The model returns another card under the id of the create whose reply was lost. Only the
    // user can tell an edit of that create from a new object, so the app asks.
    model = repeats([{ ...RAW.task, dueTime: '10:00' }])
    expect(await chat.send('сделай на 10:00')).toBe(true)
    expect(chat.retry.value.get('t1')).toBe(false)
    chat.keepCreated('t1')
    expect(chat.retry.value.get('t1')).toBe(true)
    expect(await chat.apply()).toBe(true)
    expect(sql.prepare('SELECT title, due_time FROM tasks').all()).toEqual([{ title: TITLE.task, due_time: '10:00' }])
  })

  it('expense: a corrected amount said in the chat lands in the one transaction once the user says it is an edit', async () => {
    await chat.send(SAY.expense)
    loseReply.add(URL.expense)
    expect(await chat.apply()).toBe(false)

    model = repeats([{ ...RAW.expense, amount: 540 }])
    expect(await chat.send('не 450, а 540')).toBe(true)
    expect(chat.retry.value.get('m1')).toBe(false)
    chat.keepCreated('m1')
    expect(await chat.apply()).toBe(true)
    expect(sql.prepare('SELECT amount_minor FROM transactions').pluck().all()).toEqual([54000])
  })

  it('expense: another expense under the id of a lost create is a new object, not merged', async () => {
    await chat.send(SAY.expense)
    loseReply.add(URL.expense)
    expect(await chat.apply()).toBe(false)

    model = repeats([{ ...RAW.expense, amount: 300, note: 'Такси' }])
    expect(await chat.send('потратил 300 на такси')).toBe(true)
    expect(chat.retry.value.get('m1')).toBe(false)
    expect(await chat.apply()).toBe(true)
    expect(sql.prepare('SELECT amount_minor, note FROM transactions ORDER BY amount_minor').all())
      .toEqual([{ amount_minor: 30000, note: 'Такси' }, { amount_minor: 45000, note: TITLE.expense }])
  })

  it('expense: a corrected amount typed on the card lands in the one transaction', async () => {
    await chat.send(SAY.expense)
    loseReply.add(URL.expense)
    expect(await chat.apply()).toBe(false)

    chat.update('m1', { amountMinor: 54000 })
    expect(await chat.apply()).toBe(true)
    expect(sql.prepare('SELECT amount_minor FROM transactions').pluck().all()).toEqual([54000])
  })

  it.each(['task', 'note'] as const)('%s: «Исправить» and sending the message again writes once', async (kind) => {
    await chat.send(SAY[kind])
    loseReply.add(URL[kind])
    expect(await chat.apply()).toBe(false)
    expect(count(kind)).toBe(1)

    expect(chat.undoLast()).toBe(SAY[kind])
    model = repeats([RAW[kind]])
    expect(await chat.send(SAY[kind])).toBe(true)
    expect(await chat.apply()).toBe(true)
    expect(count(kind)).toBe(1)
  })

  it.each(['task', 'note'] as const)('%s: a copied tab applying the same draft writes once', async (kind) => {
    await chat.send(SAY[kind])
    const copied = (await boot(new Map(storage))).chat
    expect(copied.draft.value.map(a => a.id)).toEqual([RAW[kind].id])

    expect(await chat.apply()).toBe(true)
    expect(await copied.apply()).toBe(true)
    expect(count(kind)).toBe(1)
  })
})

describe('keyed creates on the server', () => {
  const CASES = [
    { kind: 'note', route: 'POST /api/db/library', table: 'library_items', body: { type: 'note', content: TITLE.note }, changed: { content: 'Код домофона 4513' } },
    { kind: 'expense', route: 'POST /api/db/finance', table: 'transactions', body: { _entity: 'transaction', kind: 'expense', amountMinor: 45000, date: '2026-12-31' }, changed: { amountMinor: 54000 } },
    { kind: 'contact', route: 'POST /api/db/contacts', table: 'contacts', body: { name: TITLE.contact }, changed: { name: 'Пётр Смирнов-Игнатьев' } },
    { kind: 'habit', route: 'POST /api/db/routines', table: 'routines', body: { title: TITLE.habit, repeatDays: ['mon'] }, changed: { title: 'Зарядка и контрастный душ' } },
    { kind: 'project', route: 'POST /api/db/projects', table: 'projects', body: { name: TITLE.project }, changed: { name: 'Ремонт дачи и бани' } },
  ]

  it.each(CASES)('$kind: the same key returns the row the first request wrote', async (c) => {
    const post = (body: unknown, userId = 'u1') => routes[c.route]!({ body: JSON.parse(JSON.stringify(body)), userId }) as Promise<{ id: string }>
    const rows = () => sql.prepare(`SELECT id FROM ${c.table} WHERE id NOT LIKE 'inbox-%'`).pluck().all()

    const first = await post({ ...c.body, idempotencyKey: 'card-key' })
    const again = await post({ ...c.body, ...c.changed, idempotencyKey: 'card-key' })
    expect(again.id).toBe(first.id)
    expect(rows()).toEqual([first.id])

    // Another account has its own object under the same key; unkeyed creates are untouched.
    const other = await post({ ...c.body, idempotencyKey: 'card-key' }, 'u2')
    expect(other.id).not.toBe(first.id)
    await post({ ...c.body })
    await post({ ...c.body })
    expect(rows()).toHaveLength(4)

    await expect(post({ ...c.body, idempotencyKey: 'not a key' })).rejects.toMatchObject({ statusCode: 400 })
    expect(rows()).toHaveLength(4)
  })
})

describe('a saved object the user deletes', () => {
  it('is still known as saved when the deletion is undone', async () => {
    const { chat, library, pending } = await boot()
    await chat.send(SAY.note)
    expect(await chat.apply()).toBe(true)
    const id = library.all[0]!.id

    library.remove(id)
    expect(library.items).toEqual([])
    pending.undo(pending.entries[0]!)
    expect(library.items.map(i => i.id)).toEqual([id])

    model = repeats([RAW.note])
    await chat.send('Спасибо')
    expect(turnBodies.at(-1)!.saved).toEqual([{ id, card: expect.objectContaining({ content: TITLE.note }) }])
    expect(chat.selectedCount.value).toBe(0)
    expect(count('note')).toBe(1)
  })

  it('is reported as deleted while it waits out its undo window, and saving it again is the user\'s tick', async () => {
    const { chat, library, pending } = await boot()
    await chat.send(SAY.note)
    expect(await chat.apply()).toBe(true)
    const id = library.all[0]!.id

    library.remove(id)
    model = repeats([RAW.note])
    await chat.send('Запиши заметку ещё раз')
    expect(turnBodies.at(-1)!.saved).toEqual([{ id, card: expect.objectContaining({ content: TITLE.note }), deleted: true }])
    expect(chat.selectedCount.value).toBe(0)

    await pending.flush() // the window runs out and the delete goes out
    expect(count('note')).toBe(0)
    chat.toggle('n1')
    expect(await chat.apply()).toBe(true)
    expect(count('note')).toBe(1)
  })
})

describe('a draft with a money card', () => {
  const RECORD = 'daylik:assistant:v1:u1'
  const record = () => JSON.parse(storage.get(RECORD)!) as {
    draft:       Array<{ id: string; type: string }>
    keys:        Array<[string, { key?: string }]>
    composer:    string
    interrupted: boolean
  }
  it('stays in the saved record with its key while the accounts load, and a reload brings it back', async () => {
    const finance = (await import('../app/stores/finance')).useFinanceStore()
    const accounts = Promise.withResolvers<void>()
    const loading = Promise.withResolvers<void>()
    vi.spyOn(finance, 'hydrate').mockImplementation(() => { loading.resolve(); return accounts.promise })

    const turn = chat.send(SAY.expense)
    await loading.promise // the reply is in the draft; the accounts are not back
    await vue.nextTick() // the watcher has written the record
    const during = record()
    accounts.resolve()
    expect(await turn).toBe(true)
    const after = record()

    expect(during.draft).toEqual([expect.objectContaining({ id: 'm1', type: 'add_transaction' })])
    expect(during.keys).toEqual([['m1', { key: expect.any(String) }]])
    expect(during.interrupted).toBe(false)
    expect(during.composer).toBe('')
    // The accounts are back: nothing rewrites the record into an older state.
    expect(after.draft).toEqual(during.draft)
    expect(after.keys).toEqual(during.keys)
    expect(after.interrupted).toBe(false)

    const reopened = (await boot(new Map(storage))).chat
    expect(reopened.draft.value.map(a => a.id)).toEqual(['m1'])
    expect(reopened.error.value).toBeNull()
    expect(reopened.composer.value).toBe('')
    expect(reopened.selectedCount.value).toBe(1)

    expect(await chat.apply()).toBe(true)
    expect(await reopened.apply()).toBe(true)
    expect(count('expense')).toBe(1)
  })

  it('a request that never finishes is still saved as interrupted, and the reload returns the text', async () => {
    const reply = Promise.withResolvers<string>()
    const asked = Promise.withResolvers<void>()
    model = (() => { asked.resolve(); return reply.promise }) as unknown as Model

    const turn = chat.send(SAY.expense)
    await asked.promise // the request is out and unanswered
    await vue.nextTick() // the watcher has written the record
    const during = record()
    expect(during.interrupted).toBe(true)
    expect(during.draft).toEqual([])
    expect(during.composer).toBe(SAY.expense)

    const reopened = (await boot(new Map(storage))).chat
    expect(reopened.draft.value).toEqual([])
    expect(reopened.composer.value).toBe(SAY.expense)
    expect(reopened.error.value).toBe('voice.error_interrupted')
    expect(count('expense')).toBe(0)

    reply.resolve(JSON.stringify({ reply: 'Подготовил черновик.', needsAnswer: false, actions: [RAW.expense] }))
    expect(await turn).toBe(true)
  })
})
