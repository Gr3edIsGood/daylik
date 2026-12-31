/**
 * useUndo — the queue behind the 10-second delete-undo toast.
 *
 * `track` wraps a store's delete: it shows the undo toast on success and an
 * error toast (no undo button) when the delete itself failed — the store has
 * already put the row back into its list. `undo` calls the restore endpoint;
 * a network failure keeps the toast retryable until the server-side lifetime
 * (60 s) runs out, a definite answer (410/403/409/404) replaces the button
 * with its message.
 */
export type UndoKind =
  | 'task' | 'project' | 'routine' | 'contact' | 'contact_note'
  | 'library' | 'transaction' | 'category' | 'account' | 'share'

export type UndoToastState = 'counting' | 'retry' | 'restored' | 'expired' | 'failed' | 'info'

export interface UndoToastItem {
  id: string
  kind: UndoKind
  /** Delete message, or the mapped error text once the state left `counting`. */
  message: string
  /** Extra line under the message (retry hints and the like). */
  note?: string
  undoId: string | null   // null → informational/error toast without a button
  state: UndoToastState
  /** Total lifetime of the toast in ms; the progress bar scales by it. */
  duration: number
  /** When the deletion happened on the client, for the retry window. */
  deletedAt: number
  /** Brings the object back into the stores (server already restored it). */
  onRestored?: (undoId: string) => Promise<void> | void
}

const VISIBLE_WINDOW_MS = 10_000
const SERVER_LIFETIME_MS = 60_000

export function useUndo() {
  const items = useState<UndoToastItem[]>('undo-toasts', () => [])
  const { t } = useI18n()

  function remove(id: string) {
    items.value = items.value.filter(item => item.id !== id)
  }

  function push(item: UndoToastItem) {
    // Oldest first drop beyond the viewport limit of three.
    items.value = [item, ...items.value.slice(0, 2)]
  }

  function setItem(id: string, patch: Partial<UndoToastItem>) {
    const item = items.value.find(i => i.id === id)
    if (item) Object.assign(item, patch)
  }

  /** Registers a delete made through a store: toast on success, error on failure. */
  async function track(
    kind: UndoKind,
    run: () => Promise<string | { undoId?: string } | null | void>,
    onRestored?: (undoId: string) => Promise<void> | void,
  ): Promise<string | null> {
    try {
      // Stores resolve the delete response ({ ok, undoId }); a raw string is fine too.
      const res = await run()
      const undoId = typeof res === 'string' ? res : (res as { undoId?: string } | undefined)?.undoId
      if (undoId) {
        push({
          id: undoId,
          kind,
          message: t(`undo.deleted_${kind}`),
          undoId,
          state: 'counting',
          duration: VISIBLE_WINDOW_MS,
          deletedAt: Date.now(),
          onRestored,
        })
        return undoId
      }
      return null
    }
    catch {
      push({
        id: `err-${crypto.randomUUID()}`,
        kind,
        message: t('undo.delete_failed'),
        undoId: null,
        state: 'failed',
        duration: 4000,
        deletedAt: Date.now(),
      })
      return null
    }
  }

  /** Registers a delete the caller performed itself (e.g. the share revoke fetch). */
  function add(kind: UndoKind, message: string, undoId: string, onRestored?: (undoId: string) => Promise<void> | void) {
    push({
      id: undoId,
      kind,
      message,
      undoId,
      state: 'counting',
      duration: VISIBLE_WINDOW_MS,
      deletedAt: Date.now(),
      onRestored,
    })
  }

  /** Informational toast without an action (e.g. a member's project was deleted). */
  function info(message: string) {
    push({
      id: `info-${crypto.randomUUID()}`,
      kind: 'project',
      message,
      undoId: null,
      state: 'info',
      duration: 6000,
      deletedAt: Date.now(),
    })
  }

  /**
   * The status of a failed restore decides the toast's fate: network trouble
   * keeps the button (retry until the server lifetime ends), a server answer
   * does not.
   */
  function classify(err: unknown): { text: string; retryable: boolean } {
    const e = err as { statusCode?: number, response?: { status?: number }, data?: { message?: string, statusMessage?: string } }
    const status = e.statusCode ?? e.response?.status
    if (!status) return { text: t('undo.undo_failed'), retryable: true }
    switch (e.data?.message ?? e.data?.statusMessage) {
      case 'undo.expired':               return { text: t('undo.undo_expired'), retryable: false }
      case 'undo.parent_project_deleted': return { text: t('undo.undo_parent_project'), retryable: false }
      case 'undo.parent_contact_deleted': return { text: t('undo.undo_parent_contact'), retryable: false }
      case 'undo.conflict':               return { text: t('undo.undo_conflict'), retryable: false }
      case 'undo.no_access':              return { text: t('undo.undo_no_access'), retryable: false }
      default:                            return { text: t('undo.undo_failed'), retryable: false }
    }
  }

  async function undo(toastId: string, remaining?: number) {
    const item = items.value.find(i => i.id === toastId)
    if (!item?.undoId) return
    try {
      await $fetch(`/api/undo/${item.undoId}`, { method: 'POST' })
      setItem(toastId, {
        state: 'restored',
        message: t('undo.restored'),
        note: undefined,
        duration: 1800,
      })
      await item.onRestored?.(item.undoId)
      setTimeout(() => remove(toastId), 1800)
    }
    catch (err) {
      const { text, retryable } = classify(err)
      if (retryable) {
        // Keep the toast undoable for whatever server-side window is left.
        const left = Math.max(2_000, SERVER_LIFETIME_MS - (Date.now() - item.deletedAt))
        setItem(toastId, { state: 'retry', note: text, duration: left })
      }
      else {
        setItem(toastId, { state: 'expired', message: text, note: undefined, duration: 4000 })
      }
    }
  }

  return { items, track, add, info, undo, remove }
}
