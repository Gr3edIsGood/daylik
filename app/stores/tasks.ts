import { defineStore } from 'pinia'
import { addMonths } from '#shared/dates'
import { localDateKey } from '~/lib/money'
import { usePendingDeletions } from './pendingDeletions'
import type { Task, TaskStatus } from '~/types'

/**
 * One in-flight update per task per tab: a newer update of the same task
 * aborts the older request before it is superseded. The server still decides
 * the final order, because a request already accepted there cannot be called
 * back — hence the write sequence the numbered updates carry.
 */
const updateControllers = new Map<string, AbortController>()

function isAborted(err: unknown, controller: AbortController): boolean {
  if (controller.signal.aborted) return true
  return err instanceof Error && err.name === 'AbortError'
}

function nextRecurrenceDate(dueDate: string | undefined, recurrence: string, interval: number): string {
  const d = dueDate ? new Date(`${dueDate}T00:00:00`) : new Date()
  switch (recurrence) {
    case 'daily':   d.setDate(d.getDate() + interval); break
    case 'weekly':  d.setDate(d.getDate() + 7 * interval); break
    case 'monthly': return addMonths(localDateKey(d), interval)
    case 'yearly':  return addMonths(localDateKey(d), 12 * interval)
  }
  return localDateKey(d)
}

/** The next occurrence of a completed recurring task, from the fields its completion saved. */
function nextOccurrence(task: Task, recurrence: NonNullable<Task['recurrence']>) {
  return {
    projectId:   task.projectId,
    title:       task.title,
    description: task.description,
    status:     'todo' as const,
    priority:    task.priority,
    dueDate:     nextRecurrenceDate(task.dueDate, recurrence, task.recurrenceInterval ?? 1),
    dueTime:     task.dueTime,
    labels:      task.labels,
    notifyTimes: task.notifyTimes,
    recurrence,
    recurrenceInterval: task.recurrenceInterval,
  }
}

export const useTasksStore = defineStore('tasks', {
  state: () => ({
    /** Everything loaded, including tasks waiting to be deleted. Screens read `items`. */
    all:    [] as Task[],
    loaded: false,
  }),

  getters: {
    /** Without tasks waiting to be deleted, on their own or with their project. */
    items: (s): Task[] => {
      const { hidden } = usePendingDeletions()
      return hidden.size
        ? s.all.filter(t => !hidden.has(`task:${t.id}`) && !hidden.has(`project:${t.projectId}`))
        : s.all
    },

    byProject(): (projectId: string) => Task[] {
      return projectId => this.items.filter(t => t.projectId === projectId)
    },

    byId(): (id: string) => Task | undefined {
      return id => this.items.find(t => t.id === id)
    },

    openByProject(): (projectId: string) => Task[] {
      return projectId => this.items.filter(
        t => t.projectId === projectId && t.status !== 'done' && t.status !== 'skipped',
      )
    },

    completedByProject(): (projectId: string) => Task[] {
      return projectId => this.items.filter(t => t.projectId === projectId && t.status === 'done')
    },
  },

  actions: {
    async hydrate() {
      if (this.loaded) return
      this.all = await $fetch('/api/db/tasks')
      this.loaded = true
    },

    /**
     * A write to a task waiting to be deleted, on its own or with its project,
     * cancels the deletion. Call it before reading the task through the
     * getters: they do not show a hidden one.
     */
    keep(id: string) {
      const pending = usePendingDeletions()
      pending.cancel('task', id)
      const task = this.all.find(t => t.id === id)
      if (task) pending.cancel('project', task.projectId)
    },

    /** `idempotencyKey`: a retry with the same key returns the task created first. */
    async add(data: Omit<Task, 'id' | 'createdAt' | 'updatedAt'>, options: { idempotencyKey?: string } = {}): Promise<Task> {
      const task = await $fetch<Task>('/api/db/tasks', { method: 'POST', body: { ...data, ...options } })
      // A keyed retry can return a task this list already holds.
      const index = this.all.findIndex(t => t.id === task.id)
      if (index >= 0) {
        this.all[index] = task
        this.keep(task.id)
      }
      else this.all.push(task)
      return task
    },

    /** Re-reads the task list; a rejected stale write must not leave a stale card on screen. */
    async refresh() {
      this.all = await $fetch<Task[]>('/api/db/tasks')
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
      const previousStatus = this.all.find((t) => t.id === id)?.status
      this.keep(id)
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
        const idx = this.all.findIndex((t) => t.id === id)
        if (idx >= 0 && typeof response.writeSeq === 'number') {
          this.all[idx] = { ...this.all[idx]!, writeSeq: response.writeSeq }
        }
        await this.refresh()
        return 'stale'
      }
      const idx = this.all.findIndex((t) => t.id === id)
      const current = this.all[idx]
      if (!current) return true
      const task: Task = {
        ...current,
        ...data,
        ...(typeof response?.writeSeq === 'number' ? { writeSeq: response.writeSeq } : {}),
        updatedAt: new Date().toISOString(),
      }
      this.all[idx] = task
      // Completing a recurring task → spawn next occurrence from the saved fields
      if (previousStatus !== 'done' && task.status === 'done' && task.recurrence) {
        const deletion = usePendingDeletions().entries.find(e => e.kind === 'task' && e.id === id)
        // Deleted while the request was on its way: nothing is spawned unless the deletion is undone.
        if (!deletion) await this.add(nextOccurrence(task, task.recurrence))
        else if (!deletion.sending) this.spawnWhenRestored(id)
      }
      return true
    },

    /**
     * The task was deleted while its completion was on its way. The next
     * occurrence waits for the deletion to be undone and is dropped as soon
     * as the deletion goes out.
     */
    spawnWhenRestored(id: string) {
      const pending = usePendingDeletions()
      const stop = pending.$subscribe(() => {
        const entry = pending.entries.find(e => e.kind === 'task' && e.id === id)
        // Still waiting to be undone.
        if (entry && !entry.sending) return
        stop()
        const task = this.all.find(t => t.id === id)
        if (!entry && task?.status === 'done' && task.recurrence) void this.add(nextOccurrence(task, task.recurrence))
      }, { detached: true, flush: 'sync' })
    },

    async updateStatus(id: string, status: TaskStatus): Promise<boolean | 'stale'> {
      return this.update(id, { status })
    },

    /** Hides the task; the request goes out after the undo window. */
    remove(id: string) {
      const task = this.byId(id)
      usePendingDeletions().schedule({
        kind: 'task', id, label: task?.title, projectId: task?.projectId,
        url: '/api/db/tasks', method: 'POST', body: { _action: 'delete', id },
        settle: () => { this.all = this.all.filter(t => t.id !== id) },
        exists: async () => {
          await this.refresh()
          return this.all.some(t => t.id === id)
        },
      })
    },
  },
})
