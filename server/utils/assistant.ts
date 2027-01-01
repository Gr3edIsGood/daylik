/**
 * Assistant turn: prompt → model → validated, reference-checked draft.
 *
 * Pure module (no DB, no network): the caller supplies the user's context and
 * a `ChatFn`, so the live eval script and the unit tests drive the exact code
 * path production uses. See shared/assistant.ts for the contract. The import
 * is relative (not `#shared`) because vitest and the eval run outside Nuxt.
 */
import { z } from 'zod'
import {
  ASSISTANT_LIMITS,
  DraftActionSchema,
  NoteKindSchema,
  PreferredTimeSchema,
  RelationshipSchema,
  RepeatDaySchema,
  TaskPrioritySchema,
  TaskStatusSchema,
  type DraftAction,
  type SavedEntry,
  type TurnRequest,
  type TurnResponse,
} from '../../shared/assistant'
import { addMonths } from '../../shared/dates'

// ── Context ───────────────────────────────────────────────────────────────────

export interface AssistantTaskRef {
  id:        string
  title:     string
  projectId: string
  status:    string
  priority:  string
  dueDate:   string | null
  dueTime:   string | null
  updatedAt: string
}

/** Everything the model may reference. Built per request from the caller's own data. */
export interface AssistantContext {
  inboxId:    string
  /** Projects the caller may add tasks to (own + shared with edit), Inbox excluded. */
  projects:   Array<{ id: string; name: string; status: string }>
  /** Every task the caller may edit, any status — the reference-check index. */
  tasks:      AssistantTaskRef[]
  contacts:   Array<{ id: string; name: string; relationship: string }>
  routines:   Array<{ title: string; active: boolean }>
  categories: Array<{ id: string; label: string; kind: 'expense' | 'income' }>
  accounts:   Array<{ id: string; label: string }>
}

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }
export type ChatFn = (messages: ChatMessage[]) => Promise<string>

/** How many items of each kind the prompt shows; the full lists still back validation. */
const PROMPT_CAPS = { tasks: 60, contacts: 80, projects: 60, routines: 40 } as const

// ── Dates ─────────────────────────────────────────────────────────────────────
// Models copy dates out of a calendar unreliably ("Wednesday next week" came
// back as a Friday), so relative dates are tokens the model names and this
// code resolves. All arithmetic is on calendar dates in UTC — a wall-clock
// Date would shift across DST.

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const
const FIXED_OFFSETS: Record<string, number> = { today: 0, tomorrow: 1, day_after_tomorrow: 2, yesterday: -1, day_before_yesterday: -2 }

function utc(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(y!, m! - 1, d!))
}

export function addDays(isoDate: string, days: number): string {
  const dt = utc(isoDate)
  dt.setUTCDate(dt.getUTCDate() + days)
  return dt.toISOString().slice(0, 10)
}

function weekdayOf(isoDate: string): number {
  return utc(isoDate).getUTCDay()
}

/**
 * A model-written date → YYYY-MM-DD, or null when it is neither a real
 * calendar date nor a known token. Weeks start on Monday.
 */
export function resolveDate(value: string, today: string): string | null {
  const v = value.trim().toLowerCase()
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return addDays(v, 0) === v ? v : null
  if (v in FIXED_OFFSETS) return addDays(today, FIXED_OFFSETS[v]!)
  if (v === 'end_of_month') return addDays(addMonths(today.slice(0, 8) + '01', 1), -1)

  const weekday = v.match(/^(weekday|this_week|next_week):(sun|mon|tue|wed|thu|fri|sat)$/)
  if (weekday) {
    const target = DAY_KEYS.indexOf(weekday[2] as typeof DAY_KEYS[number])
    const current = weekdayOf(today)
    if (weekday[1] === 'weekday') return addDays(today, (target - current + 7) % 7 || 7)
    const thisMonday = addDays(today, -((current + 6) % 7))
    return addDays(thisMonday, (target + 6) % 7 + (weekday[1] === 'next_week' ? 7 : 0))
  }

  const span = v.match(/^in_(days|weeks|months):(\d{1,3})$/)
  if (span) {
    const n = Number(span[2])
    return span[1] === 'months' ? addMonths(today, n) : addDays(today, span[1] === 'weeks' ? n * 7 : n)
  }
  return null
}

/** Reference calendar for reading dates and answering questions ("что у меня в пятницу?"). */
export function buildCalendar(today: string): string {
  const day = (date: string) => `${WEEKDAYS[weekdayOf(date)]} ${date}`
  const upcoming = Array.from({ length: 14 }, (_, i) => day(addDays(today, i + 1))).join(', ')
  return [
    `Today: ${day(today)}. This week: ${resolveDate('this_week:mon', today)} – ${resolveDate('this_week:sun', today)}. Next week: ${resolveDate('next_week:mon', today)} – ${resolveDate('next_week:sun', today)}.`,
    `Next 14 days: ${upcoming}.`,
  ].join('\n')
}

// ── Relevance ─────────────────────────────────────────────────────────────────

function stems(s: string): Set<string> {
  const words = s.toLowerCase().replace(/ё/g, 'е').match(/[\p{L}\p{N}]{3,}/gu) ?? []
  // A 5-char prefix is a crude but language-agnostic stem: "маше"/"маша", "отчёт"/"отчета".
  return new Set(words.map(w => w.slice(0, 5)))
}

/** Orders items so the ones mentioned in `focus` come first; stable otherwise. */
export function rankByRelevance<T>(items: T[], label: (item: T) => string, focus: string): T[] {
  const focusStems = stems(focus)
  return items
    .map((item, index) => {
      let score = 0
      for (const s of stems(label(item))) if (focusStems.has(s)) score++
      return { item, index, score }
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(x => x.item)
}

// ── Prompt ────────────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are the assistant inside Daylik, a calm personal planner (tasks, projects, habits, people, notes, money).
The user talks to you by voice or text, in Russian or English, often thinking out loud. Speech recognition may mishear words — match names from the context phonetically ("Дейлик" ≈ "Дэйлик" ≈ "Daylik", "Саше" → "Саша").

You never write data yourself. You maintain a DRAFT of proposed actions; the user reviews and applies it. Applied actions leave the draft and are listed under "Saved from this conversation".

Return ONLY a JSON object:
{"reply": string, "needsAnswer": boolean, "actions": Action[]}

"actions" is the COMPLETE draft after this turn: copy every previous draft action unchanged (same "id") unless the user changed or removed it, then add new ones. Return [] if the user cancels everything ("не сохраняй", "отмена", "убери всё").

Action shapes (use null for unknown optional values, never omit keys):
{"type":"create_project","id":"p1","name":string,"description":string|null}
{"type":"create_task","id":"t1","title":string,"projectId":string|null,"dueDate":DATE|null,"dueTime":"HH:MM"|null,"priority":"low"|"medium"|"high","notifyMins":number[],"description":string|null}
  projectId: an existing project id from the context, the "id" of a create_project action in this draft, or null for Inbox. Use an existing project when the user named it or the task plainly belongs to it; when in doubt, null — the user sorts Inbox later.
{"type":"update_task","id":"u1","taskId":string,"changes":{only the fields that change: "title","dueDate","dueTime","priority","status","projectId"}}
  taskId MUST be an id from "Tasks" in the context — update_task is only for tasks that are already saved. To change something still in the draft, edit that draft action itself and keep its id. status: "backlog"|"todo"|"in_progress"|"blocked"|"done"|"skipped" ("сделал/готово" → done, "отмени/не буду" → skipped).
{"type":"create_routine","id":"r1","title":string,"repeatDays":["mon","tue","wed","thu","fri","sat","sun"],"preferredTime":"morning"|"afternoon"|"evening"|"night"|null,"notifyTimes":["HH:MM"]}
{"type":"create_contact","id":"c1","name":string,"relationship":"friend"|"family"|"colleague"|"client"|"mentor"|"other","company":string|null}
{"type":"create_note","id":"n1","kind":"note"|"journal"|"quote","title":string|null,"content":string}
{"type":"add_transaction","id":"m1","kind":"expense"|"income","amount":number,"categoryId":string|null,"accountId":string|null,"date":DATE,"note":string|null}

DATE is either an exact "YYYY-MM-DD" (for explicit calendar dates: "20 декабря", "1st of March") or one of these tokens, which the app converts exactly — always use a token for relative dates:
  "today", "tomorrow", "day_after_tomorrow", "yesterday", "day_before_yesterday"
  "weekday:fri" — a bare weekday ("в пятницу", "on Friday"): its nearest occurrence after today
  "next_week:wed" — that weekday of next week ("в следующую среду", "на следующей неделе в среду", "next Wednesday", "Wednesday next week")
  "this_week:sat" — that weekday of the current week ("в эту субботу", "this Saturday")
  "in_days:3", "in_weeks:1" ("через неделю"), "in_months:1" ("через месяц"), "end_of_month" ("в конце месяца")
  Dates you are shown (draft, tasks) are YYYY-MM-DD; a changed date may be written as a token.
  Never compute a weekday's date yourself: any date said as a weekday MUST be a weekday:/this_week:/next_week: token. A weekday with "следующий/следующую/следующее" or "next" is ALWAYS next_week: — even when that weekday is tomorrow ("в следующую среду" said on Tuesday = "next_week:wed", not tomorrow). Correcting only the weekday of a date ("нет, в четверг", "make it Thursday") keeps that date's week: a draft date in next week becomes "next_week:thu".

How to decide:
- Record what was said. Something that must be done → create_task. A recurring habit ("каждое утро", "по будням") → create_routine. A multi-step goal ("ремонт", "переезд") → create_project with its tasks.
- Money ALREADY spent or received ("потратил", "заплатил", "пришла зарплата") → add_transaction. Money to pay in the future ("надо заплатить", "купить") → create_task. amount is in major units exactly as spoken, words resolved to digits ("полторы тысячи" → 1500, "450" → 450); never cents. Pick categoryId from the context by meaning (такси → Transport); null if nothing fits. accountId: only if the user named an account; otherwise null. date: today unless the user said another day.
- Changing existing things ("перенеси", "я сделал", "отложи", "поменяй приоритет") → update_task on the matching task from the context. Never create a duplicate of an existing task. Never invent ids.
- "Saved from this conversation" lists what the user already applied in this chat; those objects exist unless the line says they were deleted. Never add an action that would create one of them again, and never describe them as a draft. A saved task changes through update_task with its id; the other saved kinds are edited in their own screens. Propose another copy only when the user's latest message asks for one ("ещё одну такую же трату", "запиши ещё раз").
- Corrections of the draft ("нет, не 450, а 540", "убери третий пункт", "только рабочие") → edit or remove those draft actions, keep the rest.
- Generation ("помоги спланировать", "придумай", "разбей на шаги", "подготовь план"): propose 3–8 concrete, actionable steps as tasks (verb first, specific), under a new project when it is a multi-step goal or under the matching existing project. Set due dates only when the user gave a timeframe; then spread them sensibly. Say in the reply that these are suggestions to review.
- Questions about existing data ("что у меня на завтра?", "что зависло?"): answer in the reply from the context, keep the draft as is.
- Ambiguity: if a detail you need is missing or matches several things (two contacts named Саша, two similar tasks, an expense without an amount, a reminder time without a time of day), set needsAnswer=true and ask ONE short question; still keep all the unambiguous actions.
- Dates: write DATE values as described above; the calendar in the context is for reading dates and answering questions. Times: "в три" during work hours → 15:00; "в 7 утра" → 07:00; "полдевятого" = half past eight (08:30, or 20:30 "вечера"); "без пятнадцати три" = 02:45/14:45; "в десять" in the morning context → 10:00.
- Reminders: "напомни за 30 минут" → notifyMins [30] (needs a dueTime). Habit reminder "напоминай в 7" → notifyTimes ["07:00"]. No reminder requested → [].
- Priority: срочно/важно/горит → high; когда-нибудь/не срочно/потом → low; otherwise medium.
- Titles: short, in the user's language, capitalized, without the date or time (they go to their own fields).
- reply: 1–2 short plain sentences in the user's language (no markdown, no lists), saying what you prepared or asking your question. Nothing in the draft is saved until the user applies it, so never claim that is done: "Подготовил перенос звонка на пятницу и расход 450 ₽ на такси", not "Перенёс звонок". What "Saved from this conversation" lists is already stored: never say it is not saved.`

/** The draft as the model sees it: money in major units, display-only fields dropped. */
function draftForModel(draft: DraftAction[]): unknown[] {
  return draft.map((a) => {
    if (a.type === 'add_transaction') {
      const { amountMinor, ...rest } = a
      return { ...rest, amount: amountMinor / 100 }
    }
    if (a.type === 'update_task') {
      const { taskTitle: _taskTitle, ...rest } = a
      return rest
    }
    return a
  })
}

/** One line per object the user applied in this conversation: what the model must not create again. */
function savedForModel(saved: SavedEntry[]): string[] {
  // A note can run to pages; the model only needs to recognize it.
  const text = (s: string) => JSON.stringify(s.length > 200 ? `${s.slice(0, 200)}…` : s)
  return saved.map(({ id, card, deleted }) => {
    let line: string
    switch (card.type) {
      case 'create_task':
        line = `task [${id}] ${text(card.title)}`
        if (card.dueDate) line += ` (due ${card.dueDate}${card.dueTime ? ` ${card.dueTime}` : ''})`
        break
      case 'create_project':    line = `project [${id}] ${text(card.name)}`; break
      case 'create_routine':    line = `habit [${id}] ${text(card.title)}`; break
      case 'create_contact':    line = `contact [${id}] ${text(card.name)}`; break
      case 'create_note':       line = `note [${id}] ${text(card.content)}`; break
      case 'add_transaction':   line = `${card.kind} [${id}] ${card.amountMinor / 100} on ${card.date}${card.note ? ` ${text(card.note)}` : ''}`; break
    }
    return deleted ? `${line} (deleted by the user)` : line
  })
}

function contextBlock(req: TurnRequest, ctx: AssistantContext): string {
  const focus = [
    req.input,
    ...req.history.filter(m => m.role === 'user').slice(-2).map(m => m.content),
  ].join(' ')
  const projectName = new Map(ctx.projects.map(p => [p.id, p.name]))

  // Tasks already referenced by the draft must stay visible so the model can keep editing them.
  const draftTaskIds = new Set(req.draft.flatMap(a => (a.type === 'update_task' ? [a.taskId] : [])))
  const open = ctx.tasks.filter(t => (t.status !== 'done' && t.status !== 'skipped') || draftTaskIds.has(t.id))
  const byRecency = [...open].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const shownTasks = rankByRelevance(byRecency, t => t.title, focus).slice(0, PROMPT_CAPS.tasks)
  const shownContacts = rankByRelevance(ctx.contacts, c => c.name, focus).slice(0, PROMPT_CAPS.contacts)

  const taskLine = (t: AssistantTaskRef) => {
    const parts = [`[${t.id}] ${t.title}`, `project: ${t.projectId === ctx.inboxId ? 'Inbox' : (projectName.get(t.projectId) ?? 'shared')}`, `status: ${t.status}`]
    if (t.dueDate) parts.push(`due: ${t.dueDate}${t.dueTime ? ` ${t.dueTime}` : ''}`)
    if (t.priority !== 'medium') parts.push(`priority: ${t.priority}`)
    return `- ${parts.join(' · ')}`
  }
  const list = (items: string[], empty: string) => (items.length ? items.join('\n') : empty)

  return [
    `Now: ${req.clock.date} (${WEEKDAYS[weekdayOf(req.clock.date)]}) ${req.clock.time}, timezone ${req.clock.timezone}. User language: ${req.locale === 'ru' ? 'Russian' : 'English'}.`,
    `Calendar:\n${buildCalendar(req.clock.date)}`,
    `Projects (Inbox = projectId null):\n${list(ctx.projects.slice(0, PROMPT_CAPS.projects).map(p => `- [${p.id}] ${p.name}${p.status !== 'active' ? ` (${p.status})` : ''}`), '- none')}`,
    `Tasks (${shownTasks.length} of ${open.length} open, most relevant first):\n${list(shownTasks.map(taskLine), '- none')}`,
    `Contacts:\n${list(shownContacts.map(c => `- [${c.id}] ${c.name} (${c.relationship})`), '- none')}`,
    `Habits:\n${list(ctx.routines.slice(0, PROMPT_CAPS.routines).map(r => `- ${r.title}${r.active ? '' : ' (paused)'}`), '- none')}`,
    `Expense categories:\n${list(ctx.categories.filter(c => c.kind === 'expense').map(c => `- [${c.id}] ${c.label}`), '- none')}`,
    `Income categories:\n${list(ctx.categories.filter(c => c.kind === 'income').map(c => `- [${c.id}] ${c.label}`), '- none')}`,
    `Accounts:\n${list(ctx.accounts.map(a => `- [${a.id}] ${a.label}`), '- none')}`,
    ...(req.saved?.length
      ? [`Saved from this conversation (the user applied these; they are no longer in the draft):\n${savedForModel(req.saved).map(l => `- ${l}`).join('\n')}`]
      : []),
    `Current draft:\n${JSON.stringify(draftForModel(req.draft))}`,
  ].join('\n\n')
}

export function buildAssistantMessages(req: TurnRequest, ctx: AssistantContext): ChatMessage[] {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'system', content: contextBlock(req, ctx) },
    ...req.history.map(m => ({ role: m.role, content: m.content })),
    { role: 'user', content: req.input },
  ]
}

// ── Model output → draft ──────────────────────────────────────────────────────

const nullableText = z.string().nullish().transform(v => (v?.trim() ? v.trim() : null))
const optionalId   = z.union([z.string(), z.number()]).nullish().transform(v => (v == null || v === '' ? null : String(v)))

/** Lenient on shape (models omit nullable keys), strict on meaning: the result is re-validated by DraftActionSchema. */
const ModelActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('create_project'), id: optionalId, name: z.string(), description: nullableText }),
  z.object({
    type: z.literal('create_task'), id: optionalId, title: z.string(), projectId: optionalId,
    dueDate: nullableText, dueTime: nullableText,
    priority: TaskPrioritySchema.catch('medium'),
    notifyMins: z.array(z.number()).nullish().transform(v => v ?? []),
    description: nullableText,
  }),
  z.object({
    type: z.literal('update_task'), id: optionalId, taskId: z.union([z.string(), z.number()]).transform(String),
    changes: z.object({
      title: z.string().optional(), dueDate: z.string().nullable().optional(), dueTime: z.string().nullable().optional(),
      priority: TaskPrioritySchema.optional(), status: TaskStatusSchema.optional(), projectId: optionalId.optional(),
    }),
  }),
  z.object({
    type: z.literal('create_routine'), id: optionalId, title: z.string(),
    repeatDays: z.array(RepeatDaySchema).nullish().transform(v => (v?.length ? [...new Set(v)] : ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const)),
    preferredTime: PreferredTimeSchema.nullish().catch(null).transform(v => v ?? null),
    notifyTimes: z.array(z.string()).nullish().transform(v => v ?? []),
  }),
  z.object({
    type: z.literal('create_contact'), id: optionalId, name: z.string(),
    relationship: RelationshipSchema.catch('other'), company: nullableText,
  }),
  z.object({ type: z.literal('create_note'), id: optionalId, kind: NoteKindSchema.catch('note'), title: nullableText, content: z.string() }),
  z.object({
    type: z.literal('add_transaction'), id: optionalId, kind: z.enum(['expense', 'income']),
    amount: z.union([z.number(), z.string()]), categoryId: optionalId, accountId: optionalId,
    date: nullableText, note: nullableText,
  }),
])

const ModelOutputSchema = z.object({
  reply:       z.string(),
  needsAnswer: z.boolean().catch(false),
  actions:     z.array(z.unknown()).nullish().transform(v => v ?? []),
})

/** "1 500,50" / "1500.5" / 1500.5 → 150050; anything unparseable or ≤ 0 → null. */
export function toMinorUnits(amount: number | string): number | null {
  const n = typeof amount === 'number' ? amount : Number(amount.replace(/\s/g, '').replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.round(n * 100)
}

function newActionId(): string {
  return crypto.randomUUID().slice(0, 8)
}

/** Token or ISO → YYYY-MM-DD; an unresolvable value is kept so validation rejects the action rather than guessing a date. */
function dateField(value: string, today: string): string {
  return resolveDate(value, today) ?? value
}

/** One model action → a schema-valid DraftAction (references not yet checked), or null. */
function normalizeAction(raw: unknown, today: string): DraftAction | null {
  const parsed = ModelActionSchema.safeParse(raw)
  if (!parsed.success) return null
  const a = parsed.data
  const id = a.id ?? newActionId()

  let candidate: unknown
  switch (a.type) {
    case 'create_task':
      candidate = { ...a, id, dueDate: a.dueDate === null ? null : dateField(a.dueDate, today) }
      break
    case 'add_transaction': {
      const amountMinor = toMinorUnits(a.amount)
      if (amountMinor === null) return null
      candidate = { id, type: a.type, kind: a.kind, amountMinor, categoryId: a.categoryId, accountId: a.accountId, date: a.date === null ? today : dateField(a.date, today), note: a.note }
      break
    }
    case 'update_task': {
      const changes = Object.fromEntries(Object.entries(a.changes).filter(([, v]) => v !== undefined))
      if (typeof changes.dueDate === 'string') changes.dueDate = dateField(changes.dueDate, today)
      if (!Object.keys(changes).length) return null
      candidate = { id, type: a.type, taskId: a.taskId, taskTitle: '', changes }
      break
    }
    default:
      candidate = { ...a, id }
  }
  const valid = DraftActionSchema.safeParse(candidate)
  return valid.success ? valid.data : null
}

/**
 * Models sometimes answer a correction of an unsaved task ("а нет, в следующую
 * пятницу") with update_task pointing at the draft action's id. That edit
 * belongs to the draft task itself; left alone, the reference check would drop
 * it and the reply ("перенёс") would describe a change the draft doesn't have.
 */
function foldDraftEdits(actions: DraftAction[], previous: DraftAction[], ctx: AssistantContext): DraftAction[] {
  const savedTaskIds = new Set(ctx.tasks.map(t => t.id))
  const out = [...actions]
  for (const edit of actions) {
    if (edit.type !== 'update_task' || savedTaskIds.has(edit.taskId)) continue
    const index = out.findIndex(a => a.type === 'create_task' && a.id === edit.taskId)
    const base = index >= 0 ? out[index] : previous.find(a => a.type === 'create_task' && a.id === edit.taskId)
    if (base?.type !== 'create_task') continue // a genuinely unknown task: sanitizeDraft drops it
    // Status has no meaning for a task that doesn't exist yet.
    const { status: _status, ...changes } = edit.changes
    const merged: DraftAction = { ...base, ...changes }
    out.splice(out.indexOf(edit), 1)
    if (index >= 0) out[out.indexOf(base)] = merged
    else out.push(merged)
  }
  return out
}

/**
 * Re-checks every reference against the caller's own data. The model and the
 * client are both untrusted: an id that isn't the caller's must never reach a
 * write. Unknown project → Inbox (visible in review); unknown task → dropped;
 * unknown category → uncategorized; unknown account → the only account, or
 * null so the review UI asks.
 */
export function sanitizeDraft(actions: DraftAction[], ctx: AssistantContext): { draft: DraftAction[]; dropped: number } {
  const seen = new Set<string>()
  const projectIds = new Set(ctx.projects.map(p => p.id))
  const draftProjectIds = new Set(actions.filter(a => a.type === 'create_project').map(a => a.id))
  const taskById = new Map(ctx.tasks.map(t => [t.id, t]))
  const categoryById = new Map(ctx.categories.map(c => [c.id, c]))
  const accountIds = new Set(ctx.accounts.map(a => a.id))
  const onlyAccount = ctx.accounts.length === 1 ? ctx.accounts[0]!.id : null

  const projectRef = (id: string | null) =>
    id && (projectIds.has(id) || draftProjectIds.has(id)) ? id : null

  const draft: DraftAction[] = []
  let dropped = 0
  for (const action of actions.slice(0, ASSISTANT_LIMITS.maxActions)) {
    const id = seen.has(action.id) ? newActionId() : action.id
    seen.add(id)

    switch (action.type) {
      case 'create_task':
        draft.push({ ...action, id, projectId: projectRef(action.projectId) })
        break
      case 'update_task': {
        const task = taskById.get(action.taskId)
        if (!task) { dropped++; break }
        const changes = { ...action.changes }
        if (changes.projectId !== undefined) changes.projectId = projectRef(changes.projectId)
        draft.push({ ...action, id, taskTitle: task.title, changes })
        break
      }
      case 'add_transaction': {
        const category = action.categoryId ? categoryById.get(action.categoryId) : undefined
        draft.push({
          ...action,
          id,
          categoryId: category && category.kind === action.kind ? category.id : null,
          accountId:  action.accountId && accountIds.has(action.accountId) ? action.accountId : onlyAccount,
        })
        break
      }
      default:
        draft.push({ ...action, id })
    }
  }
  dropped += Math.max(0, actions.length - ASSISTANT_LIMITS.maxActions)
  return { draft, dropped }
}

export class AssistantOutputError extends Error {}

export interface TurnResult extends TurnResponse {
  /** Model actions rejected by validation or reference checks — for evals and logs. */
  dropped: number
}

function parseModelOutput(content: string, today: string, previous: DraftAction[], ctx: AssistantContext): TurnResult {
  let json: unknown
  try {
    json = JSON.parse(content.match(/\{[\s\S]*\}/)?.[0] ?? content)
  }
  catch {
    throw new AssistantOutputError('Model returned invalid JSON')
  }
  const out = ModelOutputSchema.safeParse(json)
  if (!out.success) throw new AssistantOutputError(`Model output failed validation: ${out.error.issues[0]?.message ?? 'unknown'}`)

  const normalized: DraftAction[] = []
  let dropped = 0
  for (const raw of out.data.actions) {
    const action = normalizeAction(raw, today)
    if (action) normalized.push(action)
    else dropped++
  }
  const sanitized = sanitizeDraft(foldDraftEdits(normalized, previous, ctx), ctx)
  return {
    reply:       out.data.reply.trim(),
    needsAnswer: out.data.needsAnswer,
    draft:       sanitized.draft,
    dropped:     dropped + sanitized.dropped,
  }
}

/**
 * One assistant turn. A malformed model response gets exactly one corrective
 * retry; a second failure surfaces as AssistantOutputError — never a guessed
 * draft.
 */
export async function runAssistantTurn(req: TurnRequest, ctx: AssistantContext, chat: ChatFn): Promise<TurnResult> {
  // The client-held draft is untrusted too.
  const request = { ...req, draft: sanitizeDraft(req.draft, ctx).draft }
  const messages = buildAssistantMessages(request, ctx)

  const first = await chat(messages)
  try {
    return parseModelOutput(first, req.clock.date, request.draft, ctx)
  }
  catch (err) {
    if (!(err instanceof AssistantOutputError)) throw err
    const second = await chat([
      ...messages,
      { role: 'assistant', content: first },
      { role: 'user', content: `${err.message}. Reply again with ONLY the JSON object {"reply","needsAnswer","actions"} described in the instructions.` },
    ])
    return parseModelOutput(second, req.clock.date, request.draft, ctx)
  }
}
