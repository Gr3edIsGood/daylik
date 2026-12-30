import { ASSISTANT_LIMITS, DraftActionSchema, type DraftAction, type HistoryMessage, type TurnRequest, type TurnResponse } from '#shared/assistant'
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

export type AssistantPhase = 'idle' | 'thinking' | 'applying' | 'done'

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
/** Snapshots before each completed exchange; a ref so canUndo reacts. */
const undoStack = shallowRef<Snapshot[]>([])
/** Draft actions already written to the stores in this conversation. */
const applied   = ref(new Set<string>())
/** True while the mic session owns the composer (set by VoiceCapture). */
const listening = ref(false)

/** The turn currently waiting for the server, so it can be cancelled cleanly. */
interface Inflight { controller: AbortController; before: Snapshot; input: string }
let inflight: Inflight | null = null
/** Message keys only need to be unique within this conversation (crypto.randomUUID needs HTTPS). */
let messageSeq = 0
/** Which account the in-memory conversation belongs to; null → fresh. */
let boundUid: string | null = null

let uidWatcherBound = false
let sessionBridgeBound = false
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
  watch(() => source.value ?? undefined, () => { sessionValue.value = source.value ?? undefined })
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
  return { messages: [...messages.value], draft: structuredClone(toRaw(draft.value)), selected: [...selected.value] }
}

function restore(s: Snapshot) {
  messages.value = s.messages
  draft.value = draft.value.length && s.draft.length ? s.draft : s.draft
  selected.value = new Set(s.selected)
}

/** Clears in-memory state; `id` → also drop that account's saved record. */
function resetForAccountChange(id: string | null) {
  if (inflight) {
    inflight.controller.abort()
    inflight = null
  }
  messages.value = []
  draft.value = []
  selected.value = new Set()
  undoStack.value = []
  applied.value = new Set()
  phase.value = 'idle'
  composer.value = ''
  error.value = null
  listening.value = false
  messageSeq = 0
  const storage = activeStorage()
  if (id && storage) { try { storage.removeItem(storageKey(id)) } catch { /* ignore */ } }
}

/** Mirrors the conversation into sessionStorage on every state change. */
watch([messages, draft, selected, undoStack, composer, applied], () => {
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
      : { messages: [...messages.value], draft: structuredClone(toRaw(draft.value)), selected: [...selected.value] }
    storage.setItem(key, JSON.stringify({
      v:        STORE_VERSION,
      uid:      id,
      at:       Date.now(),
      messages: steady.messages,
      draft:    steady.draft,
      selected: steady.selected,
      undo:     undoStack.value,
      applied:  [...applied.value],
      composer: inflight ? inflight.input : composer.value,
      interrupted: !!inflight,
    } satisfies StoredConversation))
  }
  catch { /* quota or serialization failure — keep the in-memory copy */ }
})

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
    try { bridgeSession(useUserSession().session as unknown as SessionRefLike) }
    catch { /* outside a Nuxt context (unit tests): the session arrives via the hook */ }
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
    watch(uid, () => {
      const id = uid.value
      if (id === boundUid) return
      resetForAccountChange(boundUid)
      boundUid = id
      if (id) hydrate(id)
    })
  }

  const needsAnswer = computed(() => messages.value.at(-1)?.question === true)

  const selectedActions = computed(() => draft.value.filter(a => selected.value.has(a.id) && !applied.value.has(a.id)))
  /** A money row without an account can't be saved when the user has several accounts. */
  const missingAccount = computed(() => selectedActions.value.some(a => a.type === 'add_transaction' && !a.accountId))
  const canApply = computed(() => phase.value === 'idle' && selectedActions.value.length > 0 && !missingAccount.value)

  /**
   * Nothing to lose: safe to dismiss the sheet from outside. An in-flight turn,
   * an active mic or any content keeps the sheet open.
   */
  const canDismiss = computed(() =>
    phase.value === 'idle'
    && !listening.value
    && !messages.value.length
    && !draft.value.length
    && !composer.value.trim())

  /** The mic session owns the composer while it runs; no hidden recording may outlive it. */
  function setListening(active: boolean) { listening.value = active }

  /** The user's wall clock: relative dates ("в пятницу") resolve against it, not the server's. */
  function clock(): TurnRequest['clock'] {
    const now = new Date()
    return {
      date:     localDateKey(now),
      time:     `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }
  }

  /** Sends one user utterance. Returns false (input kept by the caller) on failure. */
  async function send(text: string): Promise<boolean> {
    const input = text.trim().slice(0, ASSISTANT_LIMITS.maxInputChars)
    if (!input || phase.value !== 'idle') return false

    const turn = { controller: new AbortController(), before: snapshot(), input }
    inflight = turn
    error.value = null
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
      draft.value = res.draft
      messages.value = [...messages.value, { id: `m${++messageSeq}`, role: 'assistant', content: res.reply, question: res.needsAnswer }]
      if (res.draft.some(a => a.type === 'add_transaction')) await financeStore.hydrate().catch(() => {})
      return true
    }
    catch (err) {
      if (inflight !== turn) return false
      restore(turn.before)
      const rateLimited = typeof err === 'object' && err !== null && 'statusCode' in err && err.statusCode === 429
      error.value = rateLimited ? 'voice.error_busy' : 'voice.error_assistant'
      return false
    }
    finally {
      if (inflight === turn) {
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
      case 'create_task':
        await tasksStore.add({
          projectId:   projectRef(action.projectId),
          title:       action.title,
          description: action.description ?? undefined,
          status:      'todo',
          priority:    action.priority,
          dueDate:     action.dueDate ?? undefined,
          dueTime:     action.dueTime ?? undefined,
          labels:      [],
          notifyTimes: action.notifyMins,
        })
        return
      case 'update_task': {
        const { status, projectId, ...fields } = action.changes
        // null clears a date/time on the server; Task's optional fields can't say that in its type.
        const data = { ...fields } as Partial<Task>
        if (projectId !== undefined) data.projectId = projectRef(projectId)
        if (status && status !== 'done') data.status = status
        if (Object.keys(data).length) await tasksStore.update(action.taskId, data)
        // updateStatus spawns the next occurrence of a recurring task.
        if (status === 'done') await tasksStore.updateStatus(action.taskId, 'done')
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
   * Writes the ticked actions. Stops at the first failure: actions already
   * written leave the draft (a retry can't duplicate them), the rest stay.
   * Written actions are recorded, so neither collapse nor reload ever applies
   * them a second time.
   */
  async function apply(): Promise<boolean> {
    if (!canApply.value) return false
    phase.value = 'applying'
    error.value = null

    const ordered = [...selectedActions.value].sort((a, b) => APPLY_ORDER[a.type] - APPLY_ORDER[b.type])
    const createdProjects = new Map<string, string>()
    const written = new Set<string>()
    try {
      for (const action of ordered) {
        await applyOne(action, createdProjects)
        written.add(action.id)
      }
      // Everything ticked is now in the stores; the same ids must not survive
      // a collapse or reload as re-appliable actions.
      applied.value = new Set([...applied.value, ...written])
      draft.value = draft.value.filter(a => !written.has(a.id))
      selected.value = new Set([...selected.value].filter(s => !written.has(s)))
      phase.value = 'done'
      return true
    }
    catch {
      // References to projects created in this run now point at the real project.
      const remap = (id: string | null | undefined) => (id && createdProjects.get(id)) || id
      draft.value = draft.value
        .filter(a => !written.has(a.id))
        .map((a) => {
          if (a.type === 'create_task') return { ...a, projectId: remap(a.projectId) ?? null }
          if (a.type === 'update_task' && a.changes.projectId !== undefined) return { ...a, changes: { ...a.changes, projectId: remap(a.changes.projectId) ?? null } }
          return a
        })
      selected.value = new Set([...selected.value].filter(id => !written.has(id)))
      applied.value = new Set([...applied.value, ...written])
      // Undoing past a partial write would resurrect actions that are already saved.
      undoStack.value = []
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
    needsAnswer,
    missingAccount,
    canApply,
    canDismiss,
    canResume: computed(() => messages.value.length > 0),
    messageCount: computed(() => messages.value.length),
    selectedCount: computed(() => selectedActions.value.length),
    send,
    cancelTurn,
    undoLast,
    toggle,
    remove,
    update,
    reset,
    apply,
    setListening,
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
}) {
  if (hooks.session) {
    sessionValue.value = hooks.session.value ?? undefined
    bridgeSession(hooks.session)
  }
  if (hooks.storage !== undefined) storageOverride = hooks.storage
  if (hooks.reset) {
    resetForAccountChange(null)
    boundUid = null
  }
}
