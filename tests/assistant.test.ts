import { describe, expect, it, vi } from 'vitest'
import type { DraftAction, TurnRequest } from '../shared/assistant'
import {
  AssistantOutputError,
  buildAssistantMessages,
  resolveDate,
  runAssistantTurn,
  type AssistantContext,
  type ChatFn,
} from '../server/utils/assistant'

const ctx: AssistantContext = {
  inboxId: 'inbox-u1',
  projects: [{ id: 'prj-repair', name: 'Ремонт', status: 'active' }],
  tasks: [
    { id: 'tsk-call', title: 'Позвонить Маше', projectId: 'inbox-u1', status: 'todo', priority: 'medium', dueDate: null, dueTime: null, updatedAt: '2026-11-01T00:00:00Z' },
    { id: 'tsk-paint', title: 'Купить краску', projectId: 'prj-repair', status: 'todo', priority: 'medium', dueDate: null, dueTime: null, updatedAt: '2026-11-02T00:00:00Z' },
  ],
  contacts: [],
  routines: [],
  categories: [
    { id: 'cat-groceries', label: 'Продукты', kind: 'expense' },
    { id: 'cat-salary', label: 'Зарплата', kind: 'income' },
  ],
  accounts: [{ id: 'acc-cash', label: 'Наличные' }],
}

function request(overrides: Partial<TurnRequest> = {}): TurnRequest {
  return {
    input: 'тест',
    history: [],
    draft: [],
    clock: { date: '2026-11-17', time: '14:05', timezone: 'Europe/Moscow' },
    locale: 'ru',
    ...overrides,
  }
}

/** A fake model that answers with the given JSON payloads in order. */
function model(...outputs: unknown[]) {
  let call = 0
  return vi.fn<ChatFn>(async () => {
    const next = outputs[Math.min(call++, outputs.length - 1)]
    return typeof next === 'string' ? next : JSON.stringify(next)
  })
}

const reply = (actions: unknown[], extra: Record<string, unknown> = {}) => ({ reply: 'Готово', needsAnswer: false, actions, ...extra })

describe('runAssistantTurn — money', () => {
  it('stores spoken major units as integer minor units', async () => {
    const res = await runAssistantTurn(request(), ctx, model(reply([
      { type: 'add_transaction', id: 'm1', kind: 'expense', amount: 450, categoryId: 'cat-groceries', accountId: null, date: null, note: null },
      { type: 'add_transaction', id: 'm2', kind: 'expense', amount: '1 500,5', categoryId: null, accountId: null, date: '2026-11-16', note: null },
    ])))
    expect(res.draft).toMatchObject([
      { id: 'm1', amountMinor: 45000, categoryId: 'cat-groceries', accountId: 'acc-cash', date: '2026-11-17' },
      { id: 'm2', amountMinor: 150050, date: '2026-11-16' },
    ])
  })

  it('drops a transaction with no positive amount instead of saving 0 ₽', async () => {
    const res = await runAssistantTurn(request(), ctx, model(reply([
      { type: 'add_transaction', id: 'm1', kind: 'expense', amount: 0, categoryId: null, accountId: null, date: null, note: null },
    ])))
    expect(res.draft).toEqual([])
    expect(res.dropped).toBe(1)
  })

  it('never keeps a category of the wrong direction or an unknown account', async () => {
    const twoAccounts = { ...ctx, accounts: [{ id: 'acc-cash', label: 'Наличные' }, { id: 'acc-card', label: 'Карта' }] }
    const res = await runAssistantTurn(request(), twoAccounts, model(reply([
      { type: 'add_transaction', id: 'm1', kind: 'expense', amount: 100, categoryId: 'cat-salary', accountId: 'acc-someone-else', date: null, note: null },
    ])))
    expect(res.draft[0]).toMatchObject({ categoryId: null, accountId: null })
  })
})

describe('runAssistantTurn — references', () => {
  it('drops edits to tasks the user cannot access and fills the title of real ones', async () => {
    const res = await runAssistantTurn(request(), ctx, model(reply([
      { type: 'update_task', id: 'u1', taskId: 'tsk-call', changes: { dueDate: '2026-11-20' } },
      { type: 'update_task', id: 'u2', taskId: 'tsk-of-another-user', changes: { status: 'done' } },
    ])))
    expect(res.draft).toEqual([
      { id: 'u1', type: 'update_task', taskId: 'tsk-call', taskTitle: 'Позвонить Маше', changes: { dueDate: '2026-11-20' } },
    ])
    expect(res.dropped).toBe(1)
  })

  it('keeps links to new draft projects and sends unknown projects to Inbox', async () => {
    const res = await runAssistantTurn(request(), ctx, model(reply([
      { type: 'create_project', id: 'p1', name: 'Переезд', description: null },
      { type: 'create_task', id: 't1', title: 'Заказать коробки', projectId: 'p1', priority: 'medium' },
      { type: 'create_task', id: 't2', title: 'Купить валик', projectId: 'prj-repair', priority: 'medium' },
      { type: 'create_task', id: 't3', title: 'Что-то', projectId: 'prj-foreign', priority: 'medium' },
    ])))
    expect(res.draft.map(a => (a.type === 'create_task' ? a.projectId : a.type))).toEqual(['create_project', 'p1', 'prj-repair', null])
  })

  it('discards a client-held draft action that points at a foreign task even if the model echoes it', async () => {
    const forged: DraftAction = { id: 'x', type: 'update_task', taskId: 'tsk-foreign', taskTitle: 'чужое', changes: { status: 'done' } }
    const chat = model(reply([{ type: 'update_task', id: 'x', taskId: 'tsk-foreign', changes: { status: 'done' } }]))
    const res = await runAssistantTurn(request({ draft: [forged] }), ctx, chat)
    expect(res.draft).toEqual([])
  })

  it('gives duplicate action ids distinct keys so the review UI can tell them apart', async () => {
    const res = await runAssistantTurn(request(), ctx, model(reply([
      { type: 'create_task', id: 't1', title: 'Первое', projectId: null, priority: 'low' },
      { type: 'create_task', id: 't1', title: 'Второе', projectId: null, priority: 'low' },
    ])))
    expect(new Set(res.draft.map(a => a.id)).size).toBe(2)
  })
})

describe('runAssistantTurn — model failures', () => {
  it('retries once on malformed output and returns the corrected answer', async () => {
    const chat = model('not json at all', reply([{ type: 'create_task', id: 't1', title: 'Позвонить', projectId: null, priority: 'medium' }]))
    const res = await runAssistantTurn(request(), ctx, chat)
    expect(chat).toHaveBeenCalledTimes(2)
    expect(res.draft).toHaveLength(1)
  })

  it('fails loudly after the retry instead of guessing a draft', async () => {
    const chat = model('{"oops":', '{"still":"wrong"}')
    await expect(runAssistantTurn(request(), ctx, chat)).rejects.toBeInstanceOf(AssistantOutputError)
    expect(chat).toHaveBeenCalledTimes(2)
  })
})

describe('dates', () => {
  const tuesday = '2026-11-17'

  it('resolves the relative dates people say, with Monday-based weeks', () => {
    expect(resolveDate('tomorrow', tuesday)).toBe('2026-11-18')
    expect(resolveDate('yesterday', tuesday)).toBe('2026-11-16')
    expect(resolveDate('weekday:fri', tuesday)).toBe('2026-11-20')
    expect(resolveDate('weekday:tue', tuesday)).toBe('2026-11-24') // "во вторник" said on a Tuesday is next week's
    expect(resolveDate('this_week:mon', tuesday)).toBe('2026-11-16')
    expect(resolveDate('next_week:wed', tuesday)).toBe('2026-11-25')
    expect(resolveDate('next_week:sun', tuesday)).toBe('2026-11-29')
    expect(resolveDate('in_weeks:1', tuesday)).toBe('2026-11-24')
    expect(resolveDate('end_of_month', tuesday)).toBe('2026-11-30')
  })

  it('keeps "next week" on Monday–Sunday boundaries from Sunday and Monday', () => {
    expect(resolveDate('next_week:mon', '2026-11-22')).toBe('2026-11-23')
    expect(resolveDate('next_week:mon', '2026-11-23')).toBe('2026-11-30')
  })

  it('clamps month arithmetic to shorter months and crosses years', () => {
    expect(resolveDate('in_months:1', '2026-01-31')).toBe('2026-02-28')
    expect(resolveDate('end_of_month', '2028-02-10')).toBe('2028-02-29')
    expect(resolveDate('in_days:20', '2026-12-20')).toBe('2027-01-09')
  })

  it('rejects impossible dates and unknown tokens instead of guessing', () => {
    expect(resolveDate('2026-02-30', tuesday)).toBeNull()
    expect(resolveDate('next friday', tuesday)).toBeNull()
  })

  it('drops an action whose date the app cannot resolve', async () => {
    const res = await runAssistantTurn(request(), ctx, model(reply([
      { type: 'create_task', id: 't1', title: 'Что-то', projectId: null, dueDate: 'someday soon', priority: 'medium' },
      { type: 'create_task', id: 't2', title: 'Позвонить', projectId: null, dueDate: 'weekday:fri', priority: 'medium' },
    ])))
    expect(res.draft).toMatchObject([{ id: 't2', dueDate: '2026-11-20' }])
    expect(res.dropped).toBe(1)
  })
})

describe('draft corrections', () => {
  it('applies an update aimed at an unsaved draft task to that task instead of losing it', async () => {
    const draft: DraftAction[] = [{ id: 't1', type: 'create_task', title: 'Забрать машину', projectId: null, dueDate: '2026-11-20', dueTime: null, priority: 'medium', notifyMins: [], description: null }]
    // The model dropped the draft task and "moved" it with update_task on the draft id.
    const res = await runAssistantTurn(request({ draft, input: 'а нет, в следующую пятницу' }), ctx, model(reply([
      { type: 'update_task', id: 'u1', taskId: 't1', changes: { dueDate: 'next_week:fri' } },
    ])))
    expect(res.draft).toEqual([{ ...draft[0], dueDate: '2026-11-27' }])
    expect(res.dropped).toBe(0)
  })
})

describe('prompt context', () => {

  it('shows the draft to the model in major units', () => {
    const draft: DraftAction[] = [{ id: 'm1', type: 'add_transaction', kind: 'expense', amountMinor: 45000, categoryId: null, accountId: null, date: '2026-11-17', note: null }]
    const context = buildAssistantMessages(request({ draft }), ctx)[1]!.content
    expect(context).toContain('"amount":450')
    expect(context).not.toContain('amountMinor')
  })

  it('lists the task the user is talking about first', () => {
    const context = buildAssistantMessages(request({ input: 'краску я уже купил' }), ctx)[1]!.content
    const tasks = context.slice(context.indexOf('Tasks ('))
    expect(tasks.indexOf('Купить краску')).toBeLessThan(tasks.indexOf('Позвонить Маше'))
  })
})
