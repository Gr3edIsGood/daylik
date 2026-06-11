import { defineStore } from 'pinia'
import type { Task, TaskStatus } from '~/types'

function nextRecurrenceDate(dueDate: string | undefined, recurrence: string): string {
  const d = dueDate ? new Date(dueDate) : new Date()
  switch (recurrence) {
    case 'daily':   d.setDate(d.getDate() + 1); break
    case 'weekly':  d.setDate(d.getDate() + 7); break
    case 'monthly': d.setMonth(d.getMonth() + 1); break
    case 'yearly':  d.setFullYear(d.getFullYear() + 1); break
  }
  return d.toISOString().split('T')[0]
}

export const useTasksStore = defineStore('tasks', {
  state: () => ({
    items:  [] as Task[],
    loaded: false,
  }),

  getters: {
    byProject: (s) => (projectId: string) => s.items.filter((t) => t.projectId === projectId),

    byId: (s) => (id: string) => s.items.find((t) => t.id === id),

    dueToday: (s) => {
      const today = new Date().toISOString().split('T')[0]
      return s.items.filter(
        (t) => t.dueDate === today && t.status !== 'done' && t.status !== 'skipped',
      )
    },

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

    async add(data: Omit<Task, 'id' | 'createdAt' | 'updatedAt'>): Promise<Task> {
      const task = await $fetch<Task>('/api/db/tasks', { method: 'POST', body: data })
      this.items.push(task)
      return task
    },

    async update(id: string, data: Partial<Omit<Task, 'id' | 'createdAt'>>) {
      await $fetch('/api/db/tasks', { method: 'POST', body: { _action: 'update', id, ...data } })
      const idx = this.items.findIndex((t) => t.id === id)
      if (idx !== -1) {
        this.items[idx] = { ...this.items[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    async updateStatus(id: string, status: TaskStatus) {
      await this.update(id, { status })
      // If marking done and task has recurrence → spawn next occurrence
      if (status === 'done') {
        const task = this.items.find(t => t.id === id)
        if (task?.recurrence) {
          const next = nextRecurrenceDate(task.dueDate, task.recurrence)
          await this.add({
            projectId:  task.projectId,
            title:      task.title,
            description: task.description,
            status:     'todo',
            priority:   task.priority,
            dueDate:    next,
            dueTime:    task.dueTime,
            labels:     task.labels,
            notifyTimes: task.notifyTimes,
            recurrence: task.recurrence,
          })
        }
      }
    },

    async remove(id: string) {
      await $fetch('/api/db/tasks', { method: 'POST', body: { _action: 'delete', id } })
      this.items = this.items.filter((t) => t.id !== id)
    },
  },
})
