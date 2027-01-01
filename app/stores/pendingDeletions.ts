import { defineStore } from 'pinia'

/**
 * Deletions waiting out their undo window.
 *
 * Deleting hides the item on this device and starts a 10 s timer; the usual
 * delete request goes out only when the timer runs out, the toast is closed or
 * the page is hidden. Undo just drops the entry: the item never left its list,
 * so it is back in its own place. The queue lives in memory only.
 */
export type DeletionKind =
  | 'task' | 'project' | 'routine' | 'contact' | 'contact_note'
  | 'library' | 'transaction' | 'category' | 'account' | 'share'

export interface DeletionRequest {
  kind: DeletionKind
  id: string
  /** What the toast calls the item: its name, or the start of its text. */
  label?: string
  /** The project of a task: deleting it covers the task as well. */
  projectId?: string
  url: string
  method: 'POST' | 'DELETE'
  body?: Record<string, unknown>
  /** Drops the item from the list it was loaded into, once the server deleted it. */
  settle: () => void
  /** Re-reads the list after a failed request: is the item still there? */
  exists: () => Promise<boolean>
}

export interface PendingDeletion extends DeletionRequest {
  key: number
  createdAt: number
  deadline: number
  sending: boolean
}

export interface UndoNotice {
  key: number
  kind: 'restored' | 'error' | 'info'
  /** i18n key and its parameters. */
  message: string
  params?: Record<string, string>
  /** The item the notice is about. */
  label?: string
}

export const UNDO_WINDOW_MS = 10_000
/** Pauses (hover, focus, blurred window) never hold a deletion longer than this. */
export const UNDO_LIMIT_MS = 60_000
/** Notes run to pages; a toast shows one line and a screen reader reads all of it. */
const LABEL_MAX = 120

let nextKey = 0
let timer: ReturnType<typeof setTimeout> | undefined

export const usePendingDeletions = defineStore('pendingDeletions', {
  state: () => ({
    entries:  [] as PendingDeletion[],
    notices:  [] as UndoNotice[],
    /** When the running pause began; null while the timers run. */
    pausedAt: null as number | null,
  }),

  getters: {
    /** `kind:id` of everything hidden from the screens. */
    hidden: (s) => new Set(s.entries.map(e => `${e.kind}:${e.id}`)),

    /** Time left of an entry; stands still during a pause. */
    remaining: (s) => (entry: PendingDeletion, now: number) => {
      const at = s.pausedAt === null ? now : Math.max(s.pausedAt, entry.createdAt)
      return Math.min(UNDO_WINDOW_MS, Math.max(0, entry.deadline - at))
    },
  },

  actions: {
    schedule(request: DeletionRequest) {
      if (this.hidden.has(`${request.kind}:${request.id}`)) return
      const now = Date.now()
      this.entries.push({
        ...request,
        label: request.label?.trim().slice(0, LABEL_MAX),
        key: ++nextKey, createdAt: now, deadline: now + UNDO_WINDOW_MS, sending: false,
      })
      this.arm()
    },

    /** Shows the item again. An edit of a hidden item does the same: the user still needs it. */
    cancel(kind: DeletionKind, id: string): boolean {
      const index = this.entries.findIndex(e => e.kind === kind && e.id === id && !e.sending)
      if (index === -1) return false
      this.entries.splice(index, 1)
      this.arm()
      return true
    },

    /** Shows everything again; only requests already on their way are left. */
    cancelAll() {
      this.entries = this.entries.filter(e => e.sending)
      this.arm()
    },

    undo(entry: PendingDeletion) {
      if (this.cancel(entry.kind, entry.id)) this.notify('restored', 'undo.restored', { label: entry.label })
    },

    notify(kind: UndoNotice['kind'], message: string, about: Pick<UndoNotice, 'params' | 'label'> = {}) {
      this.notices.push({ key: ++nextKey, kind, message, ...about })
    },

    dismiss(key: number) {
      this.notices = this.notices.filter(n => n.key !== key)
    },

    setPaused(paused: boolean) {
      const now = Date.now()
      if (paused) this.pausedAt ??= now
      else if (this.pausedAt !== null) {
        for (const entry of this.entries) entry.deadline += now - Math.max(this.pausedAt, entry.createdAt)
        this.pausedAt = null
      }
      this.arm()
    },

    /** One timer for the whole queue, set to the next entry that is due. */
    arm() {
      clearTimeout(timer)
      const dueAt = (e: PendingDeletion) =>
        Math.min(e.createdAt + UNDO_LIMIT_MS, this.pausedAt === null ? e.deadline : Infinity)
      const waiting = this.entries.filter(e => !e.sending)
      if (!waiting.length) return
      timer = setTimeout(() => {
        const now = Date.now()
        for (const entry of waiting) if (dueAt(entry) <= now) void this.send(entry.key)
        this.arm()
      }, Math.max(0, Math.min(...waiting.map(dueAt)) - Date.now()))
    },

    /** Sends the delete request. `keepalive` lets it outlive the page. */
    async send(key: number) {
      const entry = this.entries.find(e => e.key === key)
      if (!entry || entry.sending) return
      entry.sending = true
      try {
        await $fetch(entry.url, { method: entry.method, body: entry.body, keepalive: true, retry: 0 })
        entry.settle()
      }
      catch {
        // The answer may be lost although the server did delete the item (a
        // phone freezes the page in the background): only the list can tell.
        const exists = await entry.exists().catch(() => true)
        if (exists) this.notify('error', 'undo.delete_failed', { label: entry.label })
      }
      finally {
        this.entries = this.entries.filter(e => e.key !== key)
      }
    },

    /** Sends everything at once: the page is being hidden or closed, or the user signs out. */
    async flush() {
      // A task goes down with its project, a request of its own would only fail.
      this.entries = this.entries.filter(e =>
        e.sending || e.projectId === undefined || !this.hidden.has(`project:${e.projectId}`))
      this.arm()
      await Promise.all(this.entries.map(e => this.send(e.key)))
    },
  },
})
