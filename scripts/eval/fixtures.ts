/**
 * Fixed user data and expectation format for the live assistant eval
 * (scripts/eval-voice-ai.ts). Cases live in ./cases.ts.
 */
import type { DraftActionType, TurnRequest } from '../../shared/assistant'
import type { AssistantContext } from '../../server/utils/assistant'

/** Tuesday. All expected dates in cases are relative to this clock unless a case overrides it. */
export const DEFAULT_CLOCK: TurnRequest['clock'] = { date: '2026-11-17', time: '14:05', timezone: 'Europe/Moscow' }

export const BASE_CONTEXT: AssistantContext = {
  inboxId: 'inbox-u1',
  projects: [
    { id: 'prj-daylik', name: 'Дэйлик', status: 'active' },
    { id: 'prj-repair', name: 'Ремонт', status: 'active' },
    { id: 'prj-english', name: 'Английский', status: 'active' },
    { id: 'prj-work', name: 'Работа', status: 'active' },
  ],
  tasks: [
    { id: 'tsk-call-masha', title: 'Позвонить Маше', projectId: 'inbox-u1', status: 'todo', priority: 'medium', dueDate: '2026-11-18', dueTime: null, updatedAt: '2026-11-15T10:00:00Z' },
    { id: 'tsk-report', title: 'Сдать отчёт за квартал', projectId: 'prj-work', status: 'in_progress', priority: 'high', dueDate: '2026-11-20', dueTime: '18:00', updatedAt: '2026-11-16T09:00:00Z' },
    { id: 'tsk-paint', title: 'Купить краску', projectId: 'prj-repair', status: 'todo', priority: 'medium', dueDate: null, dueTime: null, updatedAt: '2026-11-01T10:00:00Z' },
    { id: 'tsk-master', title: 'Вызвать мастера', projectId: 'prj-repair', status: 'todo', priority: 'medium', dueDate: '2026-11-10', dueTime: null, updatedAt: '2026-11-02T10:00:00Z' },
    { id: 'tsk-doctor', title: 'Записаться к врачу', projectId: 'inbox-u1', status: 'todo', priority: 'medium', dueDate: '2026-11-03', dueTime: null, updatedAt: '2026-11-03T08:00:00Z' },
    { id: 'tsk-design', title: 'Обновить дизайн главного экрана', projectId: 'prj-daylik', status: 'todo', priority: 'medium', dueDate: null, dueTime: null, updatedAt: '2026-11-12T10:00:00Z' },
    { id: 'tsk-lesson', title: 'Подготовиться к уроку английского', projectId: 'prj-english', status: 'todo', priority: 'low', dueDate: '2026-11-19', dueTime: '19:00', updatedAt: '2026-11-14T10:00:00Z' },
    { id: 'tsk-old-done', title: 'Оплатить интернет', projectId: 'inbox-u1', status: 'done', priority: 'medium', dueDate: '2026-11-05', dueTime: null, updatedAt: '2026-11-05T10:00:00Z' },
  ],
  contacts: [
    { id: 'cnt-masha', name: 'Маша', relationship: 'family' },
    { id: 'cnt-sasha-p', name: 'Саша Петров', relationship: 'colleague' },
    { id: 'cnt-sasha-i', name: 'Саша Иванова', relationship: 'friend' },
    { id: 'cnt-oleg', name: 'Олег', relationship: 'client' },
  ],
  routines: [
    { title: 'Зарядка', active: true },
    { title: 'Выпить воды', active: true },
  ],
  categories: [
    { id: 'cat-groceries', label: 'Продукты', kind: 'expense' },
    { id: 'cat-cafe', label: 'Кафе', kind: 'expense' },
    { id: 'cat-transport', label: 'Транспорт', kind: 'expense' },
    { id: 'cat-home', label: 'Дом', kind: 'expense' },
    { id: 'cat-health', label: 'Здоровье', kind: 'expense' },
    { id: 'cat-fun', label: 'Развлечения', kind: 'expense' },
    { id: 'cat-shopping', label: 'Покупки', kind: 'expense' },
    { id: 'cat-subs', label: 'Подписки', kind: 'expense' },
    { id: 'cat-other', label: 'Прочее', kind: 'expense' },
    { id: 'cat-salary', label: 'Зарплата', kind: 'income' },
    { id: 'cat-freelance', label: 'Фриланс', kind: 'income' },
    { id: 'cat-other-income', label: 'Прочий доход', kind: 'income' },
  ],
  accounts: [{ id: 'acc-cash', label: 'Наличные' }],
}

/** English-speaking user: same ids, English labels. */
export const BASE_CONTEXT_EN: AssistantContext = {
  ...BASE_CONTEXT,
  projects: [
    { id: 'prj-daylik', name: 'Daylik', status: 'active' },
    { id: 'prj-repair', name: 'Renovation', status: 'active' },
    { id: 'prj-work', name: 'Work', status: 'active' },
  ],
  tasks: [
    { id: 'tsk-call-mom', title: 'Call mom', projectId: 'inbox-u1', status: 'todo', priority: 'medium', dueDate: null, dueTime: null, updatedAt: '2026-11-15T10:00:00Z' },
    { id: 'tsk-report', title: 'Send the quarterly report', projectId: 'prj-work', status: 'todo', priority: 'high', dueDate: '2026-11-20', dueTime: null, updatedAt: '2026-11-16T09:00:00Z' },
  ],
  contacts: [{ id: 'cnt-anna', name: 'Anna', relationship: 'friend' }],
  routines: [],
  categories: [
    { id: 'cat-groceries', label: 'Groceries', kind: 'expense' },
    { id: 'cat-cafe', label: 'Cafés', kind: 'expense' },
    { id: 'cat-transport', label: 'Transport', kind: 'expense' },
    { id: 'cat-other', label: 'Other', kind: 'expense' },
    { id: 'cat-salary', label: 'Salary', kind: 'income' },
  ],
  accounts: [{ id: 'acc-cash', label: 'Cash' }],
}

/**
 * Matches one draft action. `title` is a case-insensitive regex tested against
 * the action's title/name/content (whichever exists). `fields` are exact
 * values at dot paths ("changes.dueDate", "amountMinor"); use `null` to require
 * an explicit null and `"<set>"` to require any non-null value.
 */
export interface ActionMatcher {
  type:    DraftActionType
  title?:  string
  fields?: Record<string, unknown>
}

export interface Expectation {
  needsAnswer?: boolean
  /** Exact number of actions of each listed type. */
  counts?:      Partial<Record<DraftActionType, number>>
  /** Minimum number of actions of each listed type. */
  minCounts?:   Partial<Record<DraftActionType, number>>
  /** Maximum number of actions of each listed type. */
  maxCounts?:   Partial<Record<DraftActionType, number>>
  /** Draft contains no action types other than those named in counts/minCounts/maxCounts. */
  noOtherTypes?: boolean
  /** Exact total number of actions in the draft. */
  total?:       number
  /** Every matcher must match at least one action. */
  has?:         ActionMatcher[]
  /** No action may match any of these. */
  hasNot?:      ActionMatcher[]
  /** Case-insensitive regex the reply must match. */
  reply?:       string
}

export type EvalCategory =
  | 'record' | 'dates' | 'money' | 'routine' | 'people_notes' | 'mixed'
  | 'edit_existing' | 'generate' | 'clarify' | 'question' | 'cancel'
  | 'correction' | 'asr_noise' | 'english'

export interface EvalCase {
  id:       string
  category: EvalCategory
  locale:   'ru' | 'en'
  clock?:   TurnRequest['clock']
  /** Replaces BASE_CONTEXT (or BASE_CONTEXT_EN for locale "en") fields. */
  context?: Partial<AssistantContext>
  /**
   * Multi-turn cases carry the draft and history from one turn to the next.
   * `apply`: the user applies this turn's draft — its creates are saved and the
   * draft is empty, as the app leaves them — before the next turn.
   */
  turns:    Array<{ input: string; expect: Expectation; apply?: boolean }>
}
