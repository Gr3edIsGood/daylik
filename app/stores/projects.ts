import { defineStore } from 'pinia'
import type { Project } from '~/types'

export const useProjectsStore = defineStore('projects', {
  state: () => ({
    items:  [] as Project[],
    loaded: false,
  }),

  getters: {
    active:    (s) => s.items.filter((p) => p.status === 'active'),
    projects:  (s) => s.items.filter((p) => p.type !== 'retainer'),
    retainers: (s) => s.items.filter((p) => p.type === 'retainer'),
    byId:      (s) => (id: string) => s.items.find((p) => p.id === id),
    inboxId:   (s) => s.items.find((p) => p.name === 'Inbox')?.id ?? null,
  },

  actions: {
    async hydrate() {
      if (this.loaded) return
      this.items = await $fetch('/api/db/projects')
      this.loaded = true
    },

    async add(data: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>): Promise<Project> {
      const project = await $fetch<Project>('/api/db/projects', { method: 'POST', body: data })
      this.items.push(project)
      return project
    },

    async update(id: string, data: Partial<Omit<Project, 'id' | 'createdAt'>>) {
      await $fetch('/api/db/projects', {
        method: 'POST',
        body: { _action: 'update', id, ...data },
      })
      const idx = this.items.findIndex((p) => p.id === id)
      if (idx !== -1) {
        this.items[idx] = { ...this.items[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    async remove(id: string) {
      if (id.startsWith('inbox')) return
      await $fetch('/api/db/projects', { method: 'POST', body: { _action: 'delete', id } })
      this.items = this.items.filter((p) => p.id !== id)
    },
  },
})
