import {
  ASSISTANT_LIMITS,
  CreateActionSchema,
  DraftActionSchema,
  type CreateAction,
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
import { isCreate, stableCard, type SavedEntry } from '~/lib/assistantCards'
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
  /** Objects this conversation saved, with the cards that created them. */
  saved:    SavedEntry[]
  /** Create cards that arrived after something was saved and wait for the user's tick. */
  unconfirmed: string[]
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
/** Objects this conversation saved; what the next turn is told, and what makes its new cards wait for a tick. */
const saved     = ref<SavedEntry[]>([])
/** Create cards that arrived after something was saved: the user decides whether they are new. */
const unconfirmed = ref(new Set<string>())
/**
 * A create that may already have landed: its idempotency key, once posted the card as
 * first sent, and the card fields a later create or update carried without the tab learning
 * whether it landed.
 * Keyed by draft id in a Map — ids come from the model, and a plain object would find
 * inherited names such as `constructor` or `__proto__`.
 */
interface PendingWrite {
  /** The idempotency key of the create; absent for a plain update card. */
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
  /**
   * A create whose reply was lost and whose id the model then reused for a different card.
   * The card is a new object with its own key; this is kept at hand for the case the user
   * says the card is an edit of that create, which only then sends its key again.
   */
  lost?: LostCreate
}

/** The create a card may be an edit of: what it sent, and whether the user said it is one. */
interface LostCreate {
  key:     string
  sent:    string
  updated?: string[]
  keep?:   boolean
}
const writeKeys = ref(new Map<string, PendingWrite>())
/** Task card fields a retried create may still have to bring into the task. */
const RETRY_FIELDS = ['title', 'description', 'priority', 'dueDate', 'dueTime', 'notifyMins', 'projectId'] as const
/** Card fields a retried create of the other kinds may still have to bring into its object. */
const CARD_RETRY_FIELDS: Record<CreateAction['type'], readonly string[]> = {
  create_task:     RETRY_FIELDS,
  create_project:  ['name', 'description'],
  create_routine:  ['title', 'repeatDays', 'preferredTime', 'notifyTimes'],
  create_contact:  ['name', 'relationship', 'company'],
  create_note:     ['kind', 'title', 'content'],
  add_transaction: ['kind', 'amountMinor', 'categoryId', 'accountId', 'date', 'note'],
}

/** getRandomValues, unlike crypto.randomUUID, also works over plain HTTP. */
function newKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * The fields a retried create must still bring into its object: those the card gained since
 * its first send, and those an earlier request of this card carried without an answer.
 */
function retriedFields(action: CreateAction, sent: string | undefined, updated: string[], fields: readonly string[]): string[] {
  if (sent === undefined) return []
  // The draft's cards are of one union type; their fields are read by name.
  const card = action as unknown as Record<string, unknown>
  const first = JSON.parse(sent) as Record<string, unknown>
  return fields.filter(key => updated.includes(key) || JSON.stringify(card[key]) !== JSON.stringify(first[key]))
}

/** What a create card sends: its own write, or the lost create it may be an edit of once the user said so. */
function writeFor(pending: PendingWrite | undefined): { key?: string; sent?: string; updated: string[]; lost?: LostCreate } {
  const lost = pending?.lost?.keep ? pending.lost : undefined
  return { key: lost?.key ?? pending?.key, sent: lost?.sent ?? pending?.sent, updated: lost?.updated ?? pending?.updated ?? [], lost }
}

/** The pending write with the fields a retry must remember, on the write it actually sends. */
function withUpdated(pending: PendingWrite, fields: string[], lost: LostCreate | undefined): PendingWrite {
  const merged = [...new Set([...(lost ? lost.updated : pending.updated) ?? [], ...fields])]
  return lost ? { ...pending, lost: { ...lost, updated: merged } } : { ...pending, updated: merged }
}

/** The turn currently waiting for the server, so it can be cancelled cleanly. */
interface Inflight {
  controller: AbortController
  before:     Snapshot
  input:      string
  /** The reply is in the conversation; only work that follows it (loading accounts) is still pending. */
  done?:      boolean
}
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
  const record = data as StoredConversation

  const restoredMessages = Array.isArray(record.messages) ? record.messages.filter(isConversationMessage) : []
  const restoredDraft    = parseDraftList(record.draft)

  messages.value = restoredMessages
  draft.value = restoredDraft
  selected.value = new Set(
    Array.isArray(record.selected)
      ? record.selected.filter(s => typeof s === 'string' && restoredDraft.some(a => a.id === s))
      : [],
  )
  undoStack.value = Array.isArray(record.undo)
    ? record.undo.filter(isSnapshot).map(s => ({
        messages: s.messages.filter(isConversationMessage),
        draft:    parseDraftList(s.draft),
        selected: s.selected.filter(s => typeof s === 'string'),
      }))
    : []
  applied.value = new Set(Array.isArray(record.applied) ? record.applied.filter(s => typeof s === 'string') : [])
  saved.value = Array.isArray(record.saved)
    ? record.saved.flatMap((entry) => {
        if (!entry || typeof entry !== 'object' || (entry.id !== null && typeof entry.id !== 'string')) return []
        const card = CreateActionSchema.safeParse(entry.card)
        return card.success ? [{ id: entry.id, card: card.data }] : []
      })
    : []
  unconfirmed.value = new Set(Array.isArray(record.unconfirmed)
    ? record.unconfirmed.filter(s => typeof s === 'string' && restoredDraft.some(a => a.id === s))
    : [])
  writeKeys.value = new Map(Array.isArray(record.keys)
    ? record.keys.filter((e): e is [string, PendingWrite] => Array.isArray(e) && typeof e[0] === 'string'
      && (e[1]?.key === undefined || typeof e[1].key === 'string')
      && (e[1].sent === undefined || typeof e[1].sent === 'string')
      && (e[1].updated === undefined || (Array.isArray(e[1].updated) && e[1].updated.every(f => typeof f === 'string')))
      && (e[1].seq === undefined || (typeof e[1].seq === 'number' && Number.isSafeInteger(e[1].seq) && e[1].seq >= 1))
      && (e[1].lost === undefined || (!!e[1].lost && typeof e[1].lost === 'object'
        && typeof e[1].lost.key === 'string' && typeof e[1].lost.sent === 'string'
        && (e[1].lost.updated === undefined || (Array.isArray(e[1].lost.updated) && e[1].lost.updated.every(f => typeof f === 'string')))
        && (e[1].lost.keep === undefined || typeof e[1].lost.keep === 'boolean'))))
    : [])
  composer.value = typeof record.composer === 'string' ? record.composer : ''
  error.value = record.interrupted ? 'voice.error_interrupted' : null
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
  saved.value = []
  unconfirmed.value = new Set()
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
      && !saved.value.length && !unconfirmed.value.size
    const key = storageKey(id)
    if (empty) {
      // Nothing to keep: drop a stale record instead of storing emptiness.
      if (storage.getItem(key)) storage.removeItem(key)
      return
    }
    // A turn still waiting for its reply: persist what the server has seen so far, stage the
    // unsent text back into the composer and mark the turn as interrupted. A turn whose reply
    // is in has nothing to stage: a record written while it loads the accounts holds the draft.
    const live = inflight && !inflight.done ? inflight : null
    const steady = live
      ? { messages: live.before.messages, draft: live.before.draft, selected: live.before.selected }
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
      saved:    saved.value,
      unconfirmed: [...unconfirmed.value],
      keys:     [...writeKeys.value],
      composer: live ? mergeIntoComposer(composer.value, live.input) : composer.value,
      // Kept until the user acts, so a second reload still shows why the text is back.
      interrupted: !!live || error.value === 'voice.error_interrupted',
    } satisfies StoredConversation))
  }
  catch { /* quota or serialization failure — keep the in-memory copy */ }
}

watch([messages, draft, selected, undoStack, composer, applied, saved, unconfirmed, error], persist)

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

  /**
   * The saved object is no longer in the list this tab shows: deleted, or waiting out its
   * undo window. A list that never loaded says nothing.
   */
  function gone(entry: SavedEntry): boolean {
    const id = entry.id
    if (!id) return false
    switch (entry.card.type) {
      case 'create_task':     return tasksStore.loaded && !tasksStore.items.some(t => t.id === id)
      case 'create_project':  return projectsStore.loaded && !projectsStore.items.some(p => p.id === id)
      case 'create_routine':  return routinesStore.loaded && !routinesStore.items.some(r => r.id === id)
      case 'create_contact':  return contactsStore.loaded && !contactsStore.items.some(c => c.id === id)
      case 'create_note':     return libraryStore.loaded && !libraryStore.items.some(i => i.id === id)
      case 'add_transaction': return financeStore.loaded && !financeStore.transactions.some(t => t.id === id)
    }
  }

  /** What the model is told about this conversation: every object known to exist, with the card that created it. */
  function savedForRequest(): NonNullable<TurnRequest['saved']> {
    return saved.value.flatMap(entry => (entry.id
      ? [{ id: entry.id, card: entry.card, ...(gone(entry) ? { deleted: true } : {}) }]
      : []))
  }

  /** Sends one user utterance. On failure the text goes back to the composer and false is returned. */
  async function send(text: string): Promise<boolean> {
    const input = text.trim().slice(0, ASSISTANT_LIMITS.maxInputChars)
    if (!input || phase.value !== 'idle') return false

    const turn: Inflight = { controller: new AbortController(), before: snapshot(), input }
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
        body:   { input, history, draft: toRaw(draft.value), saved: savedForRequest(), clock: clock(), locale: locale.value === 'en' ? 'en' : 'ru' } satisfies TurnRequest,
        signal: turn.controller.signal,
      })
      if (inflight !== turn) return false

      undoStack.value = [...undoStack.value, turn.before]
      const previous = new Set(draft.value.map(a => a.id))
      // The draft is replaced wholesale, so previously-applied ids no longer
      // refer to anything: drop the guard, the user can apply fresh proposals.
      applied.value = new Set()
      // A create card under an id the draft no longer holds is a new operation. Nothing ties it
      // to a request already carried out — the model reuses ids such as t1 and n1, and a second
      // identical expense is legitimate — so once this conversation has saved something, every
      // new create card waits for the user's tick. Cards the draft already held keep their ticks.
      const fresh = res.draft.filter(a => !previous.has(a.id) && isCreate(a) && saved.value.length > 0).map(a => a.id)
      selected.value = new Set(res.draft
        .filter(a => previous.has(a.id) ? selected.value.has(a.id) : !fresh.includes(a.id))
        .map(a => a.id))
      unconfirmed.value = new Set([...unconfirmed.value]
        .filter(id => res.draft.some(a => a.id === id) && !selected.value.has(id))
        .concat(fresh))
      // A pending write belongs to its card: the create the model returns unchanged under the
      // same id is the same operation, so a retry after a lost reply reaches the object the
      // first request wrote. An update card keeps its write number only while the model returns
      // it unchanged. A write whose card the reply dropped is over. What either may have written
      // is remembered as saved.
      const keys = new Map<string, PendingWrite>()
      const remember = (sent: string) => {
        saved.value = [...saved.value, { id: null, card: JSON.parse(sent) as CreateAction }].slice(-ASSISTANT_LIMITS.maxSaved)
      }
      for (const [id, pending] of writeKeys.value) {
        const after = res.draft.find(a => a.id === id)
        if (!after) {
          if (pending.sent !== undefined) remember(pending.sent)
          continue
        }
        if (after.type === 'update_task') {
          const before = draft.value.find(a => a.id === id)
          if (before && JSON.stringify(before) === JSON.stringify(after)) keys.set(id, pending)
          continue
        }
        // Nothing was sent yet, or the same card came back: still one create.
        if (pending.sent === undefined || stableCard(after) === pending.sent) keys.set(id, pending)
        // A different card under the id of a create whose reply was lost: an edit of that create,
        // or a new object? An id says nothing — the model reuses t1 and n1 — and the content
        // decides nothing either, a second identical expense is legitimate. So the card is a new
        // object with its own key, and the lost create is kept at hand for the user's choice.
        else {
          remember(pending.sent)
          keys.set(id, { key: newKey(), lost: { key: pending.key!, sent: pending.sent, updated: pending.updated } })
        }
      }
      // Every create is keyed when it first appears, so a copied tab applies the same card with the same key.
      for (const a of res.draft) {
        if (isCreate(a) && !keys.has(a.id)) keys.set(a.id, { key: newKey() })
      }
      writeKeys.value = keys
      draft.value = res.draft
      messages.value = [...messages.value, { id: `m${++messageSeq}`, role: 'assistant', content: res.reply, question: res.needsAnswer }]
      // The exchange is over; a money card only makes the turn wait for the accounts. What is
      // saved from here on is this conversation, not a request the page left unanswered.
      turn.done = true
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
    // The user has decided about this card; it no longer needs the note.
    if (unconfirmed.value.has(id)) unconfirmed.value = new Set([...unconfirmed.value].filter(s => s !== id))
  }

  function remove(id: string) {
    draft.value = draft.value.filter(a => a.id !== id)
    selected.value = new Set([...selected.value].filter(s => s !== id))
    unconfirmed.value = new Set([...unconfirmed.value].filter(s => s !== id))
  }

  function update(id: string, patch: Partial<DraftAction>) {
    draft.value = draft.value.map(a => (a.id === id ? { ...a, ...patch } as DraftAction : a))
  }

  /**
   * The user decides what a card is that the model returned under the id of a create whose
   * reply was lost: an edit of that create (`true`), or a new object (`false`, the default).
   */
  function keepCreated(id: string) {
    const pending = writeKeys.value.get(id)
    if (!pending?.lost) return
    writeKeys.value = new Map(writeKeys.value).set(id, { ...pending, lost: { ...pending.lost, keep: !pending.lost.keep } })
  }

  /** Create cards that may be an edit of a create whose reply was lost: `true` once the user said they are. */
  const retry = computed(() => new Map(draft.value.flatMap((a) => {
    const lost = writeKeys.value.get(a.id)?.lost
    return lost ? [[a.id, lost.keep === true] as const] : []
  })))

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

  /**
   * Writes one create card with its key. A retry of a create that may already have landed
   * returns the object the first request wrote; the fields the card gained since that request
   * are then brought into it, so an edit after a lost reply is never silently dropped.
   * `keep` returns the fields the update endpoint must always carry (it would otherwise clear them).
   */
  async function createCard<T extends { id: string }>(
    action: CreateAction,
    add: (options: { idempotencyKey?: string }) => Promise<T>,
    update: (id: string, data: Record<string, unknown>) => Promise<unknown>,
    keep: (item: T) => Record<string, unknown> = () => ({}),
  ): Promise<T> {
    const pending = writeKeys.value.get(action.id)
    const write = writeFor(pending)
    const fields = retriedFields(action, write.sent, write.updated, CARD_RETRY_FIELDS[action.type])
    if (pending && write.sent === undefined) {
      // Saved before the request: a retry after a lost reply reuses the key instead of writing twice.
      writeKeys.value = new Map(writeKeys.value).set(action.id, { ...pending, sent: stableCard(action) })
      persist()
    }
    else if (pending && fields.length) {
      // Saved before the requests: if their answers are lost too, the next retry sends these fields again.
      writeKeys.value = new Map(writeKeys.value).set(action.id, withUpdated(pending, fields, write.lost))
      persist()
    }
    const item = await add({ idempotencyKey: write.key })
    if (fields.length) {
      const data = keep(item)
      for (const key of fields) data[action.type === 'create_note' && key === 'kind' ? 'type' : key] = (action as unknown as Record<string, unknown>)[key]
      await update(item.id, data)
    }
    return item
  }

  /** Writes one card; returns the object a create made. */
  async function applyOne(action: DraftAction, createdProjects: Map<string, string>): Promise<{ id: string } | undefined> {
    const projectRef = (id: string | null | undefined) =>
      (id && (createdProjects.get(id) ?? projectsStore.items.find(p => p.id === id)?.id)) || projectsStore.inboxId || ''

    switch (action.type) {
      case 'create_project': {
        const p = await createCard(action,
          options => projectsStore.add({
            name:        action.name,
            description: action.description ?? undefined,
            color:       PROJECT_COLORS[Math.floor(Math.random() * PROJECT_COLORS.length)]!,
            icon:        PROJECT_ICONS[Math.floor(Math.random() * PROJECT_ICONS.length)]!,
            status:      'active',
            type:        'project',
          }, options),
          (id, data) => projectsStore.update(id, data as Parameters<typeof projectsStore.update>[1]))
        createdProjects.set(action.id, p.id)
        return p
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
        const write = writeFor(pending)
        const first = write.sent === undefined ? null : JSON.parse(write.sent) as typeof card
        const fields = !first ? [] : RETRY_FIELDS.filter(k =>
          write.updated.includes(k) || JSON.stringify(card[k]) !== JSON.stringify(first[k]))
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
        if (pending && write.sent === undefined) {
          writeKeys.value = new Map(writeKeys.value).set(action.id, { ...pending, sent })
          persist()
        }
        else if (pending && fields.length) {
          // Saved before the requests: the create (if this is the one that lands) or the update
          // carries these fields, and if its answer is lost too, the next retry sends them again.
          writeKeys.value = new Map(writeKeys.value).set(action.id, withUpdated(pending, fields, write.lost))
          persist()
        }
        const task = await tasksStore.add(body, { idempotencyKey: write.key })
        if (fields.length) await writeTaskUpdate(action.id, task.id, data as Partial<Task>, write.key)
        return task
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
        return await createCard(action,
          options => routinesStore.add({
            title:         action.title,
            category:      'General',
            repeatDays:    action.repeatDays,
            preferredTime: action.preferredTime ?? undefined,
            priority:      'medium',
            active:        true,
            notifyTimes:   action.notifyTimes,
          }, options),
          (id, data) => routinesStore.update(id, data as Parameters<typeof routinesStore.update>[1]),
          item => ({ repeatDays: item.repeatDays }))
      case 'create_contact':
        return await createCard(action,
          options => contactsStore.add({ name: action.name, relationship: action.relationship, company: action.company ?? undefined, tags: [] }, options),
          (id, data) => contactsStore.update(id, data as Parameters<typeof contactsStore.update>[1]),
          item => ({ tags: item.tags }))
      case 'create_note':
        return await createCard(action,
          options => libraryStore.add({ type: action.kind, title: action.title ?? undefined, content: action.content, tags: [], favorite: false }, options),
          (id, data) => libraryStore.update(id, data as Parameters<typeof libraryStore.update>[1]),
          item => ({ tags: item.tags }))
      case 'add_transaction':
        return await createCard(action,
          options => financeStore.addTransaction({
            kind:        action.kind,
            amountMinor: action.amountMinor,
            accountId:   action.accountId,
            toAccountId: null,
            categoryId:  action.categoryId,
            projectId:   null,
            date:        action.date,
            note:        action.note,
          }, options),
          (id, data) => financeStore.updateTransaction(id, data as Parameters<typeof financeStore.updateTransaction>[1]))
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
    // A create the turns never keyed (a draft restored from an older record).
    const unkeyed = ordered.filter(a => isCreate(a) && !writeKeys.value.has(a.id))
    if (unkeyed.length) {
      const next = new Map(writeKeys.value)
      for (const a of unkeyed) next.set(a.id, { key: newKey() })
      writeKeys.value = next
      // Saved before the first POST: a retry after a lost reply reuses the key instead of writing twice.
      persist()
    }
    try {
      for (const action of ordered) {
        const created = await applyOne(action, createdProjects)
        // Signed out or cleared meanwhile: the rest of the draft is gone, never write into a new conversation.
        if (generation !== owner) return false
        // The next turn is told what was saved; a write whose answer never came counts too.
        if (isCreate(action)) {
          const card = JSON.parse(stableCard(action)) as CreateAction
          saved.value = [...saved.value, { id: created?.id ?? null, card }].slice(-ASSISTANT_LIMITS.maxSaved)
        }
        if (unconfirmed.value.has(action.id)) unconfirmed.value = new Set([...unconfirmed.value].filter(id => id !== action.id))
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
    unconfirmed: readonly(unconfirmed),
    retry,
    keepCreated,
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

/** What `useAssistant()` hands to a surface: the conversation, the draft and the actions on them. */
export type AssistantChat = ReturnType<typeof useAssistant>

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
