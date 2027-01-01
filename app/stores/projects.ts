import { defineStore } from 'pinia'
import type { Project } from '~/types'
import { usePendingDeletions } from './pendingDeletions'
import { useTasksStore } from './tasks'

export const useProjectsStore = defineStore('projects', {
  state: () => ({
    /** Everything loaded, including projects waiting to be deleted. Screens read `items`. */
    all:    [] as Project[],
    loaded: false,
  }),

  getters: {
    items: (s): Project[] => {
      const { hidden } = usePendingDeletions()
      return hidden.size ? s.all.filter(p => !hidden.has(`project:${p.id}`)) : s.all
    },
    active():    Project[] { return this.items.filter(p => p.status === 'active') },
    projects():  Project[] { return this.items.filter(p => p.type !== 'retainer') },
    retainers(): Project[] { return this.items.filter(p => p.type === 'retainer') },
    byId():      (id: string) => Project | undefined { return id => this.items.find(p => p.id === id) },
    inboxId():   string | null { return this.items.find(p => p.name === 'Inbox')?.id ?? null },
  },

  actions: {
    async hydrate() {
      if (this.loaded) return
      this.all = await $fetch('/api/db/projects')
      this.loaded = true
    },

    /** `idempotencyKey`: a retry with the same key returns the project created first. */
    async add(data: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>, options: { idempotencyKey?: string } = {}): Promise<Project> {
      const project = await $fetch<Project>('/api/db/projects', { method: 'POST', body: { ...data, ...options } })
      // A keyed retry can return a project this list already holds, even one waiting to be deleted.
      const index = this.all.findIndex(p => p.id === project.id)
      const existing = this.all[index]
      if (existing) {
        this.all[index] = { ...existing, ...project }
        usePendingDeletions().cancel('project', project.id)
      }
      else this.all.push(project)
      return project
    },

    async update(id: string, data: Partial<Omit<Project, 'id' | 'createdAt'>>) {
      usePendingDeletions().cancel('project', id)
      await $fetch('/api/db/projects', {
        method: 'POST',
        body: { _action: 'update', id, ...data },
      })
      const idx = this.all.findIndex((p) => p.id === id)
      if (idx !== -1) {
        this.all[idx] = { ...this.all[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    /** Hides the project with its tasks; the request goes out after the undo window. */
    remove(id: string) {
      if (id.startsWith('inbox')) return
      usePendingDeletions().schedule({
        kind: 'project', id, label: this.all.find(p => p.id === id)?.name,
        url: '/api/db/projects', method: 'POST', body: { _action: 'delete', id },
        settle: () => {
          this.all = this.all.filter(p => p.id !== id)
          const tasks = useTasksStore()
          tasks.all = tasks.all.filter(t => t.projectId !== id)
        },
        exists: async () => {
          this.loaded = false
          await this.hydrate()
          return this.all.some(p => p.id === id)
        },
      })
    },
  },
})
