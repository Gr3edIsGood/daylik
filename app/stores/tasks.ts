import { defineStore } from 'pinia'
import { addMonths } from '#shared/dates'
import { localDateKey } from '~/lib/money'
import type { Task, TaskStatus } from '~/types'

/**
 * One in-flight update per task per tab: a newer update of the same task
 * aborts the older request before it is superseded. The server still decides
 * the final order, because a request already accepted there cannot be called
 * back — hence the write sequence the numbered updates carry.
 */
const updateControllers = new Map<string, AbortController>()

// Where a deleted task sat, per undoId: a restore that could not keep the
// server-side rowid puts the card back at its old place in the list.
const undoIndex = new Map<string, { id: string; index: number }>()

function isAborted(err: unknown, controller: AbortController): boolean {
  if (controller.signal.aborted) return true
  return err instanceof Error && err.name === 'AbortError'
}

function nextRecurrenceDate(dueDate: string | undefined, recurrence: string): string {
  const d = dueDate ? new Date(`${dueDate}T00:00:00`) : new Date()
  switch (recurrence) {
    case 'daily':   d.setDate(d.getDate() + 1); break
    case 'weekly':  d.setDate(d.getDate() + 7); break
    case 'monthly': return addMonths(localDateKey(d), 1)
    case 'yearly':  return addMonths(localDateKey(d), 12)
  }
  return localDateKey(d)
}

export const useTasksStore = defineStore('tasks', {
  state: () => ({
    items:  [] as Task[],
    loaded: false,
  }),

  getters: {
    byProject: (s) => (projectId: string) => s.items.filter((t) => t.projectId === projectId),

    byId: (s) => (id: string) => s.items.find((t) => t.id === id),

    openByProject: (s) => (projectId: string) =>
      s.items.filter(
        (t) => t.projectId === projectId && t.status !== 'done' && t.status !== 'skipped',
      ),

    completedByProject: (s) => (projectId: string) =>
      s.items.filter((t) => t.projectId === projectId && t.status === 'done'),
  },

  actions: {
    async hydrate() {
      if (this.loaded) return
      this.items = await $fetch('/api/db/tasks')
      this.loaded = true
    },

    /** `idempotencyKey`: a retry with the same key returns the task created first. */
    async add(data: Omit<Task, 'id' | 'createdAt' | 'updatedAt'>, options: { idempotencyKey?: string } = {}): Promise<Task> {
      const task = await $fetch<Task>('/api/db/tasks', { method: 'POST', body: { ...data, ...options } })
      // A keyed retry can return a task this list already holds.
      const index = this.items.findIndex(t => t.id === task.id)
      if (index >= 0) this.items[index] = task
      else this.items.push(task)
      return task
    },

    /** Re-reads the task list; a rejected stale write must not leave a stale card on screen. */
    async refresh() {
      this.items = await $fetch<Task[]>('/api/db/tasks')
      this.loaded = true
    },

    /**
     * Returns the write outcome: `true` applied, `false` aborted by a newer
     * update of the same task in this tab, `'stale'` when the server reports
     * the edit as outdated (`applied: false`). In the last two cases the card
     * is not saved locally, and for `'stale'` the actual value is pulled from
     * the server instead of being overwritten by this edit.
     */
    async update(id: string, data: Partial<Omit<Task, 'id' | 'createdAt'>>, options: { idempotencyKey?: string; writeSeq?: number } = {}): Promise<boolean | 'stale'> {
      const previousStatus = this.items.find((t) => t.id === id)?.status
      const controller = new AbortController()
      updateControllers.get(id)?.abort()
      updateControllers.set(id, controller)
      let response: { applied?: boolean; writeSeq?: number }
      try {
        response = await $fetch('/api/db/tasks', {
          method: 'POST',
          body:   { _action: 'update', id, ...data, ...options },
          signal: controller.signal,
        })
      }
      catch (err) {
        if (!isAborted(err, controller)) throw err
        // Superseded within this tab: the caller that replaced it owns the task now.
        return false
      }
      finally {
        if (updateControllers.get(id) === controller) updateControllers.delete(id)
      }
      if (response?.applied === false) {
        // The server's number wins over the card's counter; the refresh
        // brings the actual task (fields and writeSeq) back into the store.
        const idx = this.items.findIndex((t) => t.id === id)
        if (idx >= 0 && typeof response.writeSeq === 'number') {
          this.items[idx] = { ...this.items[idx]!, writeSeq: response.writeSeq }
        }
        await this.refresh()
        return 'stale'
      }
      const idx = this.items.findIndex((t) => t.id === id)
      const current = this.items[idx]
      if (!current) return true
      const task: Task = {
        ...current,
        ...data,
        ...(typeof response?.writeSeq === 'number' ? { writeSeq: response.writeSeq } : {}),
        updatedAt: new Date().toISOString(),
      }
      this.items[idx] = task
      // Completing a recurring task → spawn next occurrence from the saved fields
      if (previousStatus !== 'done' && task.status === 'done' && task.recurrence) {
        await this.add({
          projectId:  task.projectId,
          title:      task.title,
          description: task.description,
          status:     'todo',
          priority:   task.priority,
          dueDate:    nextRecurrenceDate(task.dueDate, task.recurrence),
          dueTime:    task.dueTime,
          labels:     task.labels,
          notifyTimes: task.notifyTimes,
          recurrence: task.recurrence,
        })
      }
      return true
    },

    async updateStatus(id: string, status: TaskStatus): Promise<boolean | 'stale'> {
      return this.update(id, { status })
    },

    /** Optimistic: the card leaves the list at once; a failed request puts it back at its index. */
    async remove(id: string): Promise<{ undoId: string } | null> {
      const index = this.items.findIndex(t => t.id === id)
      if (index === -1) return null
      const removed = this.items[index]!
      this.items.splice(index, 1)
      try {
        const res = await $fetch<{ ok: boolean; undoId: string }>('/api/db/tasks', {
          method: 'POST',
          body:  { _action: 'delete', id },
        })
        undoIndex.set(res.undoId, { id, index })
        return res
      }
      catch (err) {
        this.items.splice(Math.min(index, this.items.length), 0, removed)
        throw err
      }
    },

    /** Restores a deleted task: re-reads the list, then re-inserts at the old index. */
    async restore(undoId: string) {
      await $fetch(`/api/undo/${undoId}`, { method: 'POST' })
      this.items = await $fetch<Task[]>('/api/db/tasks')
      this.loaded = true
      const remembered = undoIndex.get(undoId)
      if (remembered) {
        undoIndex.delete(undoId)
        const at = this.items.findIndex(t => t.id === remembered.id)
        if (at > 0) {
          const [item] = this.items.splice(at, 1)
          this.items.splice(Math.min(remembered.index, this.items.length), 0, item!)
        }
      }
    },
  },
})
