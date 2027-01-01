import {
  ASSISTANT_LIMITS,
  DraftActionSchema,
  type DraftAction,
  type HistoryMessage,
  type TurnRequest,
  type TurnResponse,
} from '#shared/assistant'
import { PLUS_API, type PlusStatusResponse } from '#shared/plus'
import { useContactsStore } from '~/stores/contacts'
import { useFinanceStore } from '~/stores/finance'
import { useLibraryStore } from '~/stores/library'
import { useRoutinesStore } from '~/stores/routines'
import { useProjectsStore } from '~/stores/projects'
import { useTasksStore } from '~/stores/tasks'
import { PROJECT_COLORS, PROJECT_ICONS, type Task } from '~/types'
import { localDateKey } from '~/lib/money'

/**
 * Conversation state for the voice/text assistant (VoiceCapture).
 *
 * The conversation is app-wide: a module-level singleton survives the sheet
 * unmounting, so collapsing the panel keeps the exchange alive, and a turn in
 * flight finishes even after the panel closes. It is mirrored to sessionStorage
 * (per signed-in user, see STORAGE_PREFIX), restored on reload in the same tab
 * and wiped when the account changes — a late reply for a signed-out account is
 * dropped instead of leaking into the next user's conversation. Nothing is
 * written until apply(); a reply that arrives after the user moved on (new
 * input, undo, reset) is discarded instead of replacing the newer draft.
 */

export type AssistantPhase = 'idle' | 'thinking' | 'applying'

export interface AssistantMessage {
  id:      string
  role:    'user' | 'assistant'
  content: string
  /** Assistant asked a question the user should answer. */
  question?: boolean
}

/** Apply order: projects must exist before tasks can point at them. */
const APPLY_ORDER: Record<DraftAction['type'], number> = {
  create_project: 0, create_task: 1, update_task: 1, create_routine: 2, create_contact: 3, create_note: 4, add_transaction: 5,
}

interface Snapshot { messages: AssistantMessage[]; draft: DraftAction[]; selected: string[] }

// ── sessionStorage persistence ───────────────────────────────────────────────
// Bumping STORE_VERSION discards records written by older builds. The key
// carries the user id, so two accounts on one browser never share a draft.

const STORAGE_PREFIX = 'daylik:assistant:v1:'
const STORE_VERSION  = 1

interface StoredConversation {
  v:        typeof STORE_VERSION
  /** Owner check on top of the key: a foreign record is dropped. */
  uid:      string
  at:       number
  messages: AssistantMessage[]
  draft:    DraftAction[]
  selected: string[]
  /** Snapshots before each completed exchange (for «Исправить»). */
  undo:     Snapshot[]
  /** Draft ids already written to the stores; never re-applied. */
  applied:  string[]
  /** Create keys by draft id, saved before the POST; a retry after a lost reply writes once. */
  keys:     Array<[string, PendingWrite]>
  /** Text sitting in the composer; an in-flight turn's text lands here. */
  composer: string
  /** True when the tab closed while a turn was still in flight. */
  interrupted: boolean
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

// ── module-level singletons (the useAppState pattern) ────────────────────────

const messages  = ref<AssistantMessage[]>([])
const draft     = ref<DraftAction[]>([])
/** Ids of draft actions the user keeps ticked; new actions start ticked. */
const selected  = ref(new Set<string>())
/** Text in the composer; shared so the draft survives collapse and reload. */
const composer  = ref('')
const phase     = ref<AssistantPhase>('idle')
const error     = ref<string | null>(null)
/** When the next assistant turn becomes available after `voice.error_plus_limit`. */
const limitResetAt = ref<string | null>(null)
/** Daylik+ access; null until loaded or when the status request fails. */
const plus = shallowRef<PlusStatusResponse | null>(null)
const trialAvailable = computed(() => plus.value?.enabled === true && plus.value.state === 'trial_available')
/** Snapshots before each completed exchange; a ref so canUndo reacts. */
const undoStack = shallowRef<Snapshot[]>([])
/** Draft actions already written to the stores in this conversation. */
const applied   = ref(new Set<string>())
/**
 * A task create that may already have landed: its idempotency key, once posted the card as
 * first sent, and the card fields a later create or update carried without the tab learning
 * whether it landed.
 * Keyed by draft id in a Map — ids come from the model, and a plain object would find
 * inherited names such as `constructor` or `__proto__`.
 */
interface PendingWrite {
  /** The idempotency key of the task create; absent for a plain update card. */
  key?: string
  /** The card as the create first sent it; absent until the first send is known to have left. */
  sent?: string
  /** Fields a retried create may still have to bring into the task. */
  updated?: string[]
  /**
   * The number of the last update sent for this card, raised and saved before
   * the request so a reload cannot reuse a number the server has recorded.
   */
  seq?: number
}
const writeKeys = ref(new Map<string, PendingWrite>())
/** Task card fields a retried create may still have to bring into the task. */
const RETRY_FIELDS = ['title', 'description', 'priority', 'dueDate', 'dueTime', 'notifyMins', 'projectId'] as const

/** The turn currently waiting for the server, so it can be cancelled cleanly. */
interface Inflight { controller: AbortController; before: Snapshot; input: string }
let inflight: Inflight | null = null
/** Message keys only need to be unique within this conversation (crypto.randomUUID needs HTTPS). */
let messageSeq = 0
/** Which account the in-memory conversation belongs to; null → fresh. */
let boundUid: string | null = null
/** Bumped on every reset: async work started for an older owner must not touch the state. */
let generation = 0

let uidWatcherBound = false
let sessionBridgeBound = false
/** The page is being unloaded: a request the browser kills now was interrupted, not failed. */
let leaving = false
/**
 * Account and page watchers live here, not in the first caller's component:
 * sign-out unmounts that component, and the next account must still be followed.
 */
let lifetime: ReturnType<typeof effectScope> | null = null
function forever<T>(fn: () => T): T | undefined {
  lifetime ??= effectScope(true)
  return lifetime.run(fn)
}
/** window.sessionStorage in the app; tests swap it. */
let storageOverride: StorageLike | null = null

/** The session's shape used here: only the user id matters. */
interface SessionLike { user?: { id?: string } }
/** Minimal ref shape: keeps session wiring decoupled from Vue's generic unwrapping. */
interface SessionRefLike { value?: SessionLike | null }

/** A flat mirror of the signed-in account (no nested-ref generics for Vue to flatten). */
const sessionValue = ref<SessionLike | undefined>(undefined)

const uid = computed<string | null>(() => {
  const id = sessionValue.value?.user?.id
  return typeof id === 'string' && id ? id : null
})

/**
 * Mirrors any session-like source into the flat account mirror, reactively.
 * Reads through the source at flush time — no reliance on callback arguments,
 * which keeps stubbed watchers in tests honest too.
 */
function bridgeSession(source: SessionRefLike) {
  // The session is usually loaded before the first caller: read it now, then follow changes
  // synchronously so a sign-out drops the conversation before anything else can write it.
  sessionValue.value = source.value ?? undefined
  watch(() => source.value ?? undefined, () => { sessionValue.value = source.value ?? undefined }, { flush: 'sync' })
}

function listenForUnload(page: Pick<EventTarget, 'addEventListener'>) {
  // Chrome rejects pending fetches right after beforeunload, before pagehide.
  page.addEventListener('beforeunload', () => { leaving = true })
  page.addEventListener('pagehide', () => { leaving = true })
  page.addEventListener('pageshow', () => { leaving = false })
}

/** Puts text that did not reach the assistant back into the composer without losing what is there. */
function mergeIntoComposer(current: string, text: string) {
  const kept = current.trim()
  return kept && kept !== text ? `${kept} ${text}` : text
}

function activeStorage(): StorageLike | null {
  if (storageOverride) return storageOverride
  return import.meta.client ? window.sessionStorage : null
}

function storageKey(id: string) { return STORAGE_PREFIX + id }

function isConversationMessage(value: unknown): value is AssistantMessage {
  if (!value || typeof value !== 'object') return false
  const m = value as AssistantMessage
  return typeof m.id === 'string'
    && typeof m.content === 'string'
    && (m.role === 'user' || m.role === 'assistant')
}

function parseDraftList(list: unknown): DraftAction[] {
  if (!Array.isArray(list)) return []
  return list.flatMap((item) => {
    const parsed = DraftActionSchema.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
}

function isSnapshot(value: unknown): value is Snapshot {
  return !!value && typeof value === 'object'
    && Array.isArray((value as Snapshot).messages)
    && Array.isArray((value as Snapshot).draft)
    && Array.isArray((value as Snapshot).selected)
}

/**
 * Restores the saved conversation for `id`. Corrupt or foreign records are
 * dropped — a broken entry must never break the chat.
 */
function hydrate(id: string) {
  const storage = activeStorage()
  if (!storage) return
  let raw: string | null
  try { raw = storage.getItem(storageKey(id)) }
  catch { return }
  if (!raw) return
  const drop = () => { try { storage.removeItem(storageKey(id)) } catch { /* ignore */ } }

  let data: unknown
  try { data = JSON.parse(raw) }
  catch { drop(); return }
  if (!data || typeof data !== 'object'
    || (data as { v?: unknown }).v !== STORE_VERSION
    || (data as { uid?: unknown }).uid !== id) {
    drop()
    return
  }
  const saved = data as StoredConversation

  const restoredMessages = Array.isArray(saved.messages) ? saved.messages.filter(isConversationMessage) : []
  const restoredDraft    = parseDraftList(saved.draft)

  messages.value = restoredMessages
  draft.value = restoredDraft
  selected.value = new Set(
    Array.isArray(saved.selected)
      ? saved.selected.filter(s => typeof s === 'string' && restoredDraft.some(a => a.id === s))
      : [],
  )
  undoStack.value = Array.isArray(saved.undo)
    ? saved.undo.filter(isSnapshot).map(s => ({
        messages: s.messages.filter(isConversationMessage),
        draft:    parseDraftList(s.draft),
        selected: s.selected.filter(s => typeof s === 'string'),
      }))
    : []
  applied.value = new Set(Array.isArray(saved.applied) ? saved.applied.filter(s => typeof s === 'string') : [])
  writeKeys.value = new Map(Array.isArray(saved.keys)
    ? saved.keys.filter((e): e is [string, PendingWrite] => Array.isArray(e) && typeof e[0] === 'string'
      && (e[1]?.key === undefined || typeof e[1].key === 'string')
      && (e[1].sent === undefined || typeof e[1].sent === 'string')
      && (e[1].updated === undefined || (Array.isArray(e[1].updated) && e[1].updated.every(f => typeof f === 'string')))
      && (e[1].seq === undefined || (typeof e[1].seq === 'number' && Number.isSafeInteger(e[1].seq) && e[1].seq >= 1)))
    : [])
  composer.value = typeof saved.composer === 'string' ? saved.composer : ''
  error.value = saved.interrupted ? 'voice.error_interrupted' : null
  phase.value = 'idle'

  // Keep new message keys ahead of everything restored.
  messageSeq = restoredMessages.reduce((max, m) => {
    const n = Number.parseInt(m.id.startsWith('m') ? m.id.slice(1) : '', 10)
    return Number.isSafeInteger(n) && n > max ? n : max
  }, 0)
}

function snapshot(): Snapshot {
  // Edited or filtered cards keep Vue proxies inside (e.g. notifyMins), which structuredClone rejects.
  return { messages: [...messages.value], draft: JSON.parse(JSON.stringify(draft.value)) as DraftAction[], selected: [...selected.value] }
}

function restore(s: Snapshot) {
  messages.value = s.messages
  draft.value = s.draft
  selected.value = new Set(s.selected)
}

/** Clears in-memory state; `id` → also drop that account's saved record. */
function resetForAccountChange(id: string | null) {
  generation++
  if (inflight) {
    inflight.controller.abort()
    inflight = null
  }
  messages.value = []
  draft.value = []
  selected.value = new Set()
  undoStack.value = []
  applied.value = new Set()
  writeKeys.value = new Map()
  phase.value = 'idle'
  composer.value = ''
  error.value = null
  limitResetAt.value = null
  plus.value = null
  messageSeq = 0
  const storage = activeStorage()
  if (id && storage) { try { storage.removeItem(storageKey(id)) } catch { /* ignore */ } }
}

/** Writes the conversation to sessionStorage; also called directly between apply writes. */
function persist() {
  const storage = activeStorage()
  const id = uid.value
  if (!storage || !id) return
  try {
    const empty = !messages.value.length && !draft.value.length && !selected.value.size
      && !undoStack.value.length && !composer.value.trim() && !applied.value.size
    const key = storageKey(id)
    if (empty) {
      // Nothing to keep: drop a stale record instead of storing emptiness.
      if (storage.getItem(key)) storage.removeItem(key)
      return
    }
    // A turn in flight: persist what the server has seen so far, stage the
    // unsent text back into the composer and mark the turn as interrupted.
    const steady = inflight
      ? { messages: inflight.before.messages, draft: inflight.before.draft, selected: inflight.before.selected }
      // JSON.stringify reads through Vue proxies; structuredClone would throw on nested reactive arrays.
      : { messages: messages.value, draft: draft.value, selected: [...selected.value] }
    storage.setItem(key, JSON.stringify({
      v:        STORE_VERSION,
      uid:      id,
      at:       Date.now(),
      messages: steady.messages,
      draft:    steady.draft,
      selected: steady.selected,
      undo:     undoStack.value,
      applied:  [...applied.value],
      keys:     [...writeKeys.value],
      composer: inflight ? mergeIntoComposer(composer.value, inflight.input) : composer.value,
      // Kept until the user acts, so a second reload still shows why the text is back.
      interrupted: !!inflight || error.value === 'voice.error_interrupted',
    } satisfies StoredConversation))
  }
  catch { /* quota or serialization failure — keep the in-memory copy */ }
}

watch([messages, draft, selected, undoStack, composer, applied, error], persist)

/**
 * Conversation state for the voice/text assistant (VoiceCapture).
 *
 * One conversation per app, per account: VoiceCapture on the sheet, the /voice
 * page and any future surface all see the same messages, draft and composer
 * text. Calling from a new component never resets it.
 */
export function useAssistant() {
  const { locale } = useI18n()
  const projectsStore = useProjectsStore()
  const tasksStore    = useTasksStore()
  const contactsStore = useContactsStore()
  const libraryStore  = useLibraryStore()
  const financeStore  = useFinanceStore()
  const routinesStore = useRoutinesStore()

  if (!sessionBridgeBound) {
    sessionBridgeBound = true
    let source: SessionRefLike | null = null
    try { source = useUserSession().session as unknown as SessionRefLike }
    catch { /* outside a Nuxt context (unit tests): the session arrives via the hook */ }
    if (source) {
      const session = source
      forever(() => bridgeSession(session))
    }
    if (import.meta.client) listenForUnload(window)
  }

  // First call binds the account; later account changes are handled reactively.
  const initialUid = uid.value
  if (initialUid && boundUid !== initialUid) {
    resetForAccountChange(boundUid)
    boundUid = initialUid
    hydrate(initialUid)
  }
  else if (!initialUid && boundUid) {
    resetForAccountChange(boundUid)
    boundUid = null
  }

  if (!uidWatcherBound) {
    uidWatcherBound = true
    forever(() => watch(uid, () => {
      const id = uid.value
      if (id === boundUid) return
      resetForAccountChange(boundUid)
      boundUid = id
      if (id) hydrate(id)
  }, { flush: 'sync' }))
  }

  onMounted(refreshPlus)

  const needsAnswer = computed(() => messages.value.at(-1)?.question === true)

  const selectedActions = computed(() => draft.value.filter(a => selected.value.has(a.id) && !applied.value.has(a.id)))
  /** A money row without an account can't be saved when the user has several accounts. */
  const missingAccount = computed(() => selectedActions.value.some(a => a.type === 'add_transaction' && !a.accountId))
  const canApply = computed(() => phase.value === 'idle' && selectedActions.value.length > 0 && !missingAccount.value)

  async function refreshPlus() {
    try {
      plus.value = await $fetch<PlusStatusResponse>(PLUS_API.status.path, { method: PLUS_API.status.method })
    }
    catch {
      plus.value = null
    }
  }

  /** The user's wall clock: relative dates ("в пятницу") resolve against it, not the server's. */
  function clock(): TurnRequest['clock'] {
    const now = new Date()
    return {
      date:     localDateKey(now),
      time:     `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }
  }

  /** Sends one user utterance. On failure the text goes back to the composer and false is returned. */
  async function send(text: string): Promise<boolean> {
    const input = text.trim().slice(0, ASSISTANT_LIMITS.maxInputChars)
    if (!input || phase.value !== 'idle') return false

    const turn = { controller: new AbortController(), before: snapshot(), input }
    inflight = turn
    let unloading = false
    error.value = null
    limitResetAt.value = null
    phase.value = 'thinking'

    const history: HistoryMessage[] = messages.value
      .slice(-ASSISTANT_LIMITS.maxHistory)
      .map(m => ({ role: m.role, content: m.content }))
    messages.value = [...messages.value, { id: `m${++messageSeq}`, role: 'user', content: input }]

    try {
      const res = await $fetch<TurnResponse>('/api/assistant/turn', {
        method: 'POST',
        body:   { input, history, draft: toRaw(draft.value), clock: clock(), locale: locale.value === 'en' ? 'en' : 'ru' } satisfies TurnRequest,
        signal: turn.controller.signal,
      })
      if (inflight !== turn) return false

      undoStack.value = [...undoStack.value, turn.before]
      const previous = new Set(draft.value.map(a => a.id))
      // The draft is replaced wholesale, so previously-applied ids no longer
      // refer to anything: drop the guard, the user can apply fresh proposals.
      applied.value = new Set()
      selected.value = new Set(res.draft
        .filter(a => !previous.has(a.id) || selected.value.has(a.id))
        .map(a => a.id))
      // A pending key belongs to one card: the assistant may reuse an id for a different
      // task, and that one must be created, not answered with the earlier write.
      writeKeys.value = new Map([...writeKeys.value].filter(([id]) => {
        const before = draft.value.find(a => a.id === id)
        const after = res.draft.find(a => a.id === id)
        return before && after && JSON.stringify(before) === JSON.stringify(after)
      }))
      draft.value = res.draft
      messages.value = [...messages.value, { id: `m${++messageSeq}`, role: 'assistant', content: res.reply, question: res.needsAnswer }]
      if (trialAvailable.value) void refreshPlus()
      if (res.draft.some(a => a.type === 'add_transaction')) await financeStore.hydrate().catch(() => {})
      return true
    }
    catch (err) {
      // Cancelled or the account changed: whoever stopped the turn owns its text.
      if (inflight !== turn) return false
      // The page is unloading: keep the turn in flight so the saved record stays «interrupted».
      if (leaving) {
        unloading = true
        return false
      }
      restore(turn.before)
      composer.value = mergeIntoComposer(composer.value, input)
      const failure = err as { statusCode?: number; data?: { message?: string; data?: { resetAt?: string } } } | null
      const code = failure?.data?.message
      if (failure?.statusCode === 402 && code === 'plus_required') error.value = 'voice.error_plus_required'
      else if (failure?.statusCode === 429 && code === 'plus_limit') {
        error.value = 'voice.error_plus_limit'
        limitResetAt.value = failure.data?.data?.resetAt ?? null
      }
      else error.value = failure?.statusCode === 429 ? 'voice.error_busy' : 'voice.error_assistant'
      return false
    }
    finally {
      if (inflight === turn && !unloading) {
        inflight = null
        phase.value = 'idle'
      }
    }
  }

  /** Stops waiting for the current reply; returns the unsent text so it can be edited. */
  function cancelTurn(): string | null {
    const turn = inflight
    if (!turn) return null
    inflight = null
    turn.controller.abort()
    restore(turn.before)
    phase.value = 'idle'
    return turn.input
  }

  /** Reverts the last completed exchange and returns what the user said, for editing. */
  function undoLast(): string | null {
    if (phase.value !== 'idle') return null
    const prev = undoStack.value.at(-1)
    const lastUser = messages.value.findLast(m => m.role === 'user')
    if (!prev || !lastUser) return null
    undoStack.value = undoStack.value.slice(0, -1)
    restore(prev)
    error.value = null
    return lastUser.content
  }

  function toggle(id: string) {
    const next = new Set(selected.value)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    selected.value = next
  }

  function remove(id: string) {
    draft.value = draft.value.filter(a => a.id !== id)
    selected.value = new Set([...selected.value].filter(s => s !== id))
  }

  function update(id: string, patch: Partial<DraftAction>) {
    draft.value = draft.value.map(a => (a.id === id ? { ...a, ...patch } as DraftAction : a))
  }

  const WRITE_TASK_FIELDS = ['title', 'description', 'status', 'priority', 'dueDate', 'dueTime', 'projectId', 'labels', 'notifyTimes', 'recurrence'] as const

  function taskField(task: Task, key: string): unknown {
    switch (key) {
      case 'title': return task.title
      case 'description': return task.description
      case 'status': return task.status
      case 'priority': return task.priority
      case 'dueDate': return task.dueDate
      case 'dueTime': return task.dueTime
      case 'projectId': return task.projectId
      case 'labels': return task.labels
      case 'notifyTimes': return task.notifyTimes
      case 'recurrence': return task.recurrence
      default: return undefined
    }
  }

  /** Optional fields read as null (the server stores them so); arrays by value. */
  function writeValue(key: string, value: unknown): unknown {
    if (key === 'labels' || key === 'notifyTimes') return JSON.stringify(value ?? [])
    if (key === 'description' || key === 'dueDate' || key === 'dueTime' || key === 'recurrence') return value ?? null
    return value === undefined ? null : value
  }

  function fieldsEqual(task: Task, key: string, want: unknown): boolean {
    return JSON.stringify(writeValue(key, taskField(task, key))) === JSON.stringify(writeValue(key, want))
  }

  /**
   * Raises the card's write number and saves it before the request goes out,
   * so a reload cannot resend the number the server has already recorded.
   * The number must beat the server's recorded number: the task in the store
   * (carrying `writeSeq` from the last response or a refresh) is the floor,
   * the persisted card counter keeps an older record without a number at 1.
   */
  function nextWriteSeq(actionId: string, taskId?: string): number {
    const pending = writeKeys.value.get(actionId)
    const local = typeof pending?.seq === 'number' && Number.isSafeInteger(pending.seq) ? pending.seq : 0
    const server = taskId ? tasksStore.byId?.(taskId)?.writeSeq ?? 0 : 0
    const seq = Math.max(local, typeof server === 'number' && Number.isSafeInteger(server) ? server : 0) + 1
    writeKeys.value = new Map(writeKeys.value).set(actionId, { ...pending, seq })
    persist()
    return seq
  }

  /**
   * After a refusal the server's number is the truth: the card counter moves
   * up to it, so the next attempt or edit starts above it instead of losing
   * forever with a stale number.
   */
  function syncWriteSeq(actionId: string, serverSeq: number | null | undefined): void {
    if (typeof serverSeq !== 'number' || !Number.isSafeInteger(serverSeq) || serverSeq < 1) return
    const pending = writeKeys.value.get(actionId)
    const local = typeof pending?.seq === 'number' && Number.isSafeInteger(pending.seq) ? pending.seq : 0
    if (serverSeq <= local) return
    writeKeys.value = new Map(writeKeys.value).set(actionId, { ...pending, seq: serverSeq })
    persist()
  }

  /**
   * Sends one numbered task update without ever resending an outdated
   * payload. On `applied: false` the store has already re-read the task: the
   * card counter is synced to the server's number, an intent the task already
   * holds counts as saved, and otherwise the edit is replayed once — only if
   * every field it touches still holds its pre-request value, so nothing
   * newer is overwritten — with the next server number. Anything else leaves
   * the card in the draft with an error instead of «Saved».
   */
  async function writeTaskUpdate(actionId: string, taskId: string, data: Partial<Task>, idempotencyKey?: string): Promise<void> {
    const keys = Object.keys(data)
    // First of all: a hidden task has no recorded number and no «before» values.
    tasksStore.keep(taskId)
    const before = tasksStore.byId?.(taskId)
    const base: Record<string, unknown> = {}
    if (before) for (const key of keys) base[key] = taskField(before, key)

    const send = async (): Promise<'ok' | 'stale' | 'aborted'> => {
      const seq = nextWriteSeq(actionId, taskId)
      const outcome = await tasksStore.update(taskId, data, { idempotencyKey, writeSeq: seq })
      if (outcome === false) return 'aborted'
      if (outcome === 'stale') return 'stale'
      return 'ok'
    }

    const first = await send()
    if (first === 'ok') return
    // Superseded by a newer update of the same task in this tab: no retry.
    if (first === 'aborted') throw new Error('the task update was superseded by a newer one in this tab')

    // Stale: the store has already re-read the task. Sync the card counter
    // with the server's number, then decide what the refusal means.
    const actual = tasksStore.byId?.(taskId)
    syncWriteSeq(actionId, actual?.writeSeq)
    if (!actual) throw new Error('the task changed while the edit was in flight')
    // Every field the edit touches already holds the wanted value: the intent
    // is on the task, the card counts as saved.
    if (Object.entries(data).every(([key, want]) => fieldsEqual(actual, key, want))) return
    // Safe replay: every touched field still holds its pre-request value, so
    // the same intent cannot overwrite anything newer — send it once with the
    // next server number. Otherwise the edit loses to a newer write and the
    // card stays in the draft with an error, actual value already in the store.
    if (before === undefined || !keys.every(key => fieldsEqual(actual, key, base[key]))) {
      throw new Error('the task changed while the edit was in flight')
    }
    const replay = await send()
    if (replay === 'ok') return
    syncWriteSeq(actionId, tasksStore.byId?.(taskId)?.writeSeq)
    throw new Error('the task changed while the edit was in flight')
  }

  async function applyOne(action: DraftAction, createdProjects: Map<string, string>) {
    const projectRef = (id: string | null | undefined) =>
      (id && (createdProjects.get(id) ?? projectsStore.items.find(p => p.id === id)?.id)) || projectsStore.inboxId || ''

    switch (action.type) {
      case 'create_project': {
        const p = await projectsStore.add({
          name:        action.name,
          description: action.description ?? undefined,
          color:       PROJECT_COLORS[Math.floor(Math.random() * PROJECT_COLORS.length)]!,
          icon:        PROJECT_ICONS[Math.floor(Math.random() * PROJECT_ICONS.length)]!,
          status:      'active',
          type:        'project',
        })
        createdProjects.set(action.id, p.id)
        return
      }
      case 'create_task': {
        const body = {
          projectId:   projectRef(action.projectId),
          title:       action.title,
          description: action.description ?? undefined,
          status:      'todo',
          priority:    action.priority,
          dueDate:     action.dueDate ?? undefined,
          dueTime:     action.dueTime ?? undefined,
          labels:      [],
          notifyTimes: action.notifyMins,
        } satisfies Parameters<typeof tasksStore.add>[0]
        const pending = writeKeys.value.get(action.id)
        // The card, with a project created in this run under its real id (as the draft keeps it
        // afterwards). Not the resolved body: before the projects list loads, an existing project
        // resolves to Inbox, and a mismatch would move an unedited task.
        // Sorted keys: a draft restored after reload comes back in schema order.
        const card = { ...action, projectId: (action.projectId && createdProjects.get(action.projectId)) || action.projectId }
        const sent = JSON.stringify(card, Object.keys(card).sort())
        // A retry of a create that may have landed. The keyed create returns the task as the first
        // request that reached the server wrote it, plus whatever earlier updates of it landed; the
        // tab can't tell which. So bring into the task each field the user changed on the card since
        // the first send, and again each field an earlier request carried without an answer, now
        // with the card's value: it may be in the task even though the card is back to the first
        // value. Every other field may have been changed on the task meanwhile and stays as it is.
        const first = pending?.sent === undefined ? null : JSON.parse(pending.sent) as typeof card
        const fields = !first ? [] : RETRY_FIELDS.filter(k =>
          pending?.updated?.includes(k) || JSON.stringify(card[k]) !== JSON.stringify(first[k]))
        // Same columns a fresh create of the edited card would set: null clears a date, time or
        // description, [] clears reminders. The server stores them independently, so a cleared
        // time keeps the reminders exactly as a create with no time would.
        const data: Record<string, unknown> = {}
        for (const k of fields) {
          if (k === 'notifyMins') data.notifyTimes = card.notifyMins
          else if (k !== 'projectId') data[k] = card[k]
        }
        if (fields.includes('projectId')) {
          // Only a project the app knows: never fall back to Inbox for one it can't find.
          const target = card.projectId === null
            ? projectsStore.inboxId
            : [...createdProjects.values(), ...projectsStore.items.map(p => p.id)].find(id => id === card.projectId)
          if (!target) throw new Error(`Project ${card.projectId ?? 'Inbox'} is not loaded`)
          data.projectId = target
        }
        if (pending && pending.sent === undefined) {
          writeKeys.value = new Map(writeKeys.value).set(action.id, { ...pending, sent })
          persist()
        }
        else if (pending && fields.length) {
          // Saved before the requests: the create (if this is the one that lands) or the update
          // carries these fields, and if its answer is lost too, the next retry sends them again.
          writeKeys.value = new Map(writeKeys.value).set(action.id, { ...pending, updated: [...new Set([...(pending.updated ?? []), ...fields])] })
          persist()
        }
        const task = await tasksStore.add(body, { idempotencyKey: pending?.key })
        if (fields.length) await writeTaskUpdate(action.id, task.id, data as Partial<Task>, pending?.key)
        return
      }
      case 'update_task': {
        const { status, projectId, ...fields } = action.changes
        // null clears a date/time on the server; Task's optional fields can't say that in its type.
        const data = { ...fields } as Partial<Task>
        if (projectId !== undefined) data.projectId = projectRef(projectId)
        if (status && status !== 'done') data.status = status
        if (Object.keys(data).length) await writeTaskUpdate(action.id, action.taskId, data)
        // updateStatus spawns the next occurrence of a recurring task.
        if (status === 'done') await writeTaskUpdate(action.id, action.taskId, { status: 'done' })
        return
      }
      case 'create_routine':
        await routinesStore.add({
          title:         action.title,
          category:      'General',
          repeatDays:    action.repeatDays,
          preferredTime: action.preferredTime ?? undefined,
          priority:      'medium',
          active:        true,
          notifyTimes:   action.notifyTimes,
        })
        return
      case 'create_contact':
        await contactsStore.add({ name: action.name, relationship: action.relationship, company: action.company ?? undefined, tags: [] })
        return
      case 'create_note':
        await libraryStore.add({ type: action.kind, title: action.title ?? undefined, content: action.content, tags: [], favorite: false })
        return
      case 'add_transaction':
        await financeStore.addTransaction({
          kind:        action.kind,
          amountMinor: action.amountMinor,
          accountId:   action.accountId,
          toAccountId: null,
          categoryId:  action.categoryId,
          projectId:   null,
          date:        action.date,
          note:        action.note,
        })
    }
  }

  /**
   * Writes the ticked actions. Stops at the first failure. Each acknowledged
   * write leaves the draft and is saved before the next one starts, so a
   * reload between two writes can't apply the first one again.
   */
  async function apply(): Promise<boolean> {
    if (!canApply.value) return false
    const owner = generation
    phase.value = 'applying'
    error.value = null

    const ordered = [...selectedActions.value].sort((a, b) => APPLY_ORDER[a.type] - APPLY_ORDER[b.type])
    const createdProjects = new Map<string, string>()
    // References to projects created in this run now point at the real project.
    const remap = (id: string | null | undefined) => (id && createdProjects.get(id)) || id
    const unkeyed = ordered.filter(a => a.type === 'create_task' && !writeKeys.value.has(a.id))
    if (unkeyed.length) {
      const next = new Map(writeKeys.value)
      for (const a of unkeyed) {
        // getRandomValues, unlike crypto.randomUUID, also works over plain HTTP.
        const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
        next.set(a.id, { key })
      }
      writeKeys.value = next
      // Saved before the first POST: a retry after a lost reply reuses the key instead of writing twice.
      persist()
    }
    try {
      for (const action of ordered) {
        await applyOne(action, createdProjects)
        // Signed out or cleared meanwhile: the rest of the draft is gone, never write into a new conversation.
        if (generation !== owner) return false
        applied.value = new Set([...applied.value, action.id])
        const pendingKeys = new Map(writeKeys.value)
        pendingKeys.delete(action.id)
        writeKeys.value = pendingKeys
        draft.value = draft.value
          .filter(a => a.id !== action.id)
          .map((a) => {
            if (a.type === 'create_task') return { ...a, projectId: remap(a.projectId) ?? null }
            if (a.type === 'update_task' && a.changes.projectId !== undefined) return { ...a, changes: { ...a.changes, projectId: remap(a.changes.projectId) ?? null } }
            return a
          })
        selected.value = new Set([...selected.value].filter(id => id !== action.id))
        // Undoing past a write would resurrect an action that is already saved.
        undoStack.value = []
        persist()
      }
      phase.value = 'idle'
      return true
    }
    catch {
      if (generation !== owner) return false
      error.value = 'voice.error_apply'
      phase.value = 'idle'
      return false
    }
  }

  /** «Очистить»: drops the conversation, the draft and the saved copy. */
  function reset() {
    if (inflight) {
      inflight.controller.abort()
      inflight = null
    }
    resetForAccountChange(uid.value)
  }
  return {
    phase: readonly(phase),
    messages: readonly(messages),
    draft,
    composer,
    selected: readonly(selected),
    error,
    limitResetAt: readonly(limitResetAt),
    trialAvailable,
    needsAnswer,
    missingAccount,
    canApply,
    // Unsent text counts too: an interrupted first message has no history yet.
    canResume: computed(() => messages.value.length > 0 || composer.value.trim() !== ''),
    messageCount: computed(() => messages.value.length),
    selectedCount: computed(() => selectedActions.value.length),
    canUndo: computed(() => undoStack.value.length > 0 && phase.value === 'idle'),
    send,
    cancelTurn,
    undoLast,
    toggle,
    remove,
    update,
    reset,
    apply,
  }
}

/**
 * Test seams: the module normally binds the session and storage through Nuxt
 * auto-imports, which don't exist under vitest.
 */
export function __assistantTest(hooks: {
  session?: SessionRefLike | null
  storage?: StorageLike | null
  reset?: boolean
  page?: Pick<EventTarget, 'addEventListener'>
}) {
  if (hooks.session) {
    sessionValue.value = hooks.session.value ?? undefined
    bridgeSession(hooks.session)
  }
  if (hooks.storage !== undefined) storageOverride = hooks.storage
  if (hooks.page) listenForUnload(hooks.page)
  if (hooks.reset) {
    // A reload starts a fresh page.
    leaving = false
    resetForAccountChange(null)
    boundUid = null
  }
}
