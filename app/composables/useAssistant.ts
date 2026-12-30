import {
  ASSISTANT_LIMITS,
  type DraftAction,
  type HistoryMessage,
  type TurnRequest,
  type TurnResponse,
} from '#shared/assistant'
import { PLUS_API, type PlusStatusResponse } from '#shared/plus'
import { useContactsStore } from '~/stores/contacts'
import { useFinanceStore } from '~/stores/finance'
import { useLibraryStore } from '~/stores/library'
import { useProjectsStore } from '~/stores/projects'
import { useRoutinesStore } from '~/stores/routines'
import { useTasksStore } from '~/stores/tasks'
import { PROJECT_COLORS, PROJECT_ICONS, type Task } from '~/types'
import { localDateKey } from '~/lib/money'

/**
 * Conversation state for the voice/text assistant (VoiceCapture).
 *
 * The conversation is component-local: closing the sheet or logging out
 * unmounts it, so nothing leaks into the next session. Nothing is written
 * until apply(); a reply that arrives after the user moved on (new input,
 * undo, reset) is discarded instead of replacing the newer draft.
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

export function useAssistant() {
  const { locale } = useI18n()
  const projectsStore = useProjectsStore()
  const tasksStore    = useTasksStore()
  const routinesStore = useRoutinesStore()
  const contactsStore = useContactsStore()
  const libraryStore  = useLibraryStore()
  const financeStore  = useFinanceStore()

  const phase    = ref<AssistantPhase>('idle')
  const messages = ref<AssistantMessage[]>([])
  const draft    = ref<DraftAction[]>([])
  /** Ids of draft actions the user keeps ticked; new actions start ticked. */
  const selected = ref(new Set<string>())
  /** i18n key of the last failure, or null. */
  const error    = ref<string | null>(null)
  /** When the next assistant turn becomes available after `voice.error_plus_limit`. */
  const limitResetAt = ref<string | null>(null)
  /** Daylik+ access; null until loaded or when the status request fails. */
  const plus = shallowRef<PlusStatusResponse | null>(null)
  const trialAvailable = computed(() => plus.value?.enabled === true && plus.value.state === 'trial_available')
  const needsAnswer = computed(() => messages.value.at(-1)?.question === true)
  /** Message keys only need to be unique within this conversation (crypto.randomUUID needs HTTPS). */
  let messageSeq = 0

  /** Snapshots before each completed exchange; a ref so canUndo reacts. */
  const undoStack = shallowRef<Snapshot[]>([])
  /** The turn currently waiting for the server, so it can be cancelled cleanly. */
  let inflight: { controller: AbortController; before: Snapshot; input: string } | null = null

  const selectedActions = computed(() => draft.value.filter(a => selected.value.has(a.id)))
  /** A money row without an account can't be saved when the user has several accounts. */
  const missingAccount = computed(() => selectedActions.value.some(a => a.type === 'add_transaction' && !a.accountId))
  const canApply = computed(() => phase.value === 'idle' && selectedActions.value.length > 0 && !missingAccount.value)

  function snapshot(): Snapshot {
    return { messages: [...messages.value], draft: structuredClone(toRaw(draft.value)), selected: [...selected.value] }
  }

  function restore(s: Snapshot) {
    messages.value = s.messages
    draft.value = s.draft
    selected.value = new Set(s.selected)
  }

  async function refreshPlus() {
    try {
      plus.value = await $fetch<PlusStatusResponse>(PLUS_API.status.path, { method: PLUS_API.status.method })
    }
    catch {
      plus.value = null
    }
  }

  function clock(): TurnRequest['clock'] {
    const now = new Date()
    return {
      date:     localDateKey(now),
      time:     `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    }
  }

  /** Sends one user utterance. Returns false (input kept by the caller) on failure. */
  async function send(text: string): Promise<boolean> {
    const input = text.trim().slice(0, ASSISTANT_LIMITS.maxInputChars)
    if (!input || phase.value !== 'idle') return false

    const turn = { controller: new AbortController(), before: snapshot(), input }
    inflight = turn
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
      selected.value = new Set(res.draft
        .filter(a => !previous.has(a.id) || selected.value.has(a.id))
        .map(a => a.id))
      draft.value = res.draft
      messages.value = [...messages.value, { id: `m${++messageSeq}`, role: 'assistant', content: res.reply, question: res.needsAnswer }]
      if (trialAvailable.value) void refreshPlus()
      if (res.draft.some(a => a.type === 'add_transaction')) await financeStore.hydrate().catch(() => {})
      return true
    }
    catch (err) {
      if (inflight !== turn) return false
      restore(turn.before)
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
   */
  async function apply(): Promise<boolean> {
    if (!canApply.value) return false
    phase.value = 'applying'
    error.value = null

    const ordered = [...selectedActions.value].sort((a, b) => APPLY_ORDER[a.type] - APPLY_ORDER[b.type])
    const createdProjects = new Map<string, string>()
    const applied = new Set<string>()
    try {
      for (const action of ordered) {
        await applyOne(action, createdProjects)
        applied.add(action.id)
      }
      phase.value = 'done'
      return true
    }
    catch {
      // References to projects created in this run now point at the real project.
      const remap = (id: string | null | undefined) => (id && createdProjects.get(id)) || id
      draft.value = draft.value
        .filter(a => !applied.has(a.id))
        .map((a) => {
          if (a.type === 'create_task') return { ...a, projectId: remap(a.projectId) ?? null }
          if (a.type === 'update_task' && a.changes.projectId !== undefined) return { ...a, changes: { ...a.changes, projectId: remap(a.changes.projectId) ?? null } }
          return a
        })
      selected.value = new Set([...selected.value].filter(id => !applied.has(id)))
      // Undoing past a partial write would resurrect actions that are already saved.
      undoStack.value = []
      error.value = 'voice.error_apply'
      phase.value = 'idle'
      return false
    }
  }

  function reset() {
    cancelTurn()
    messages.value = []
    draft.value = []
    selected.value = new Set()
    undoStack.value = []
    error.value = null
    limitResetAt.value = null
    phase.value = 'idle'
  }

  onMounted(refreshPlus)
  onBeforeUnmount(() => inflight?.controller.abort())

  return {
    phase: readonly(phase),
    messages: readonly(messages),
    draft,
    selected: readonly(selected),
    error,
    limitResetAt: readonly(limitResetAt),
    trialAvailable,
    needsAnswer,
    missingAccount,
    canApply,
    selectedCount: computed(() => selectedActions.value.length),
    canUndo: computed(() => undoStack.value.length > 0 && phase.value === 'idle'),
    send,
    cancelTurn,
    undoLast,
    toggle,
    remove,
    update,
    apply,
    reset,
  }
}
