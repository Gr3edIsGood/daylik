import { defineStore } from 'pinia'
import { addMonths } from '#shared/dates'
import { localDateKey } from '~/lib/money'
import type { Task, TaskStatus } from '~/types'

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

    async update(id: string, data: Partial<Omit<Task, 'id' | 'createdAt'>>) {
      const previousStatus = this.items.find((t) => t.id === id)?.status
      await $fetch('/api/db/tasks', { method: 'POST', body: { _action: 'update', id, ...data } })
      const idx = this.items.findIndex((t) => t.id === id)
      const current = this.items[idx]
      if (!current) return
      const task: Task = { ...current, ...data, updatedAt: new Date().toISOString() }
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
    },

    async updateStatus(id: string, status: TaskStatus) {
      await this.update(id, { status })
    },

    async remove(id: string) {
      await $fetch('/api/db/tasks', { method: 'POST', body: { _action: 'delete', id } })
      this.items = this.items.filter((t) => t.id !== id)
    },
  },
})
