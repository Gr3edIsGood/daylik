import { defineStore } from 'pinia'
import type { Project } from '~/types'
import { useTasksStore } from './tasks'

// Where a deleted project sat, per undoId: the restore re-reads the list and
// puts the project back at its old place.
const undoIndex = new Map<string, { id: string; index: number }>()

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

    /** Optimistic: the project leaves the list at once; a failed request puts it back at its index. */
    async remove(id: string): Promise<{ undoId: string } | null> {
      if (id.startsWith('inbox')) return null
      const index = this.items.findIndex(p => p.id === id)
      if (index === -1) return null
      const removed = this.items[index]!
      this.items.splice(index, 1)
      try {
        const res = await $fetch<{ ok: boolean; undoId: string }>('/api/db/projects', {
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

    /**
     * Restores a deleted project — with its tasks and shares on the server —
     * and re-reads both lists, since the tasks list held no rows while the
     * project was gone.
     */
    async restore(undoId: string) {
      await $fetch(`/api/undo/${undoId}`, { method: 'POST' })
      this.items = await $fetch<Project[]>('/api/db/projects')
      this.loaded = true
      const remembered = undoIndex.get(undoId)
      if (remembered) {
        undoIndex.delete(undoId)
        const at = this.items.findIndex(p => p.id === remembered.id)
        if (at > 0) {
          const [item] = this.items.splice(at, 1)
          this.items.splice(Math.min(remembered.index, this.items.length), 0, item!)
        }
      }
      const tasksStore = useTasksStore()
      tasksStore.loaded = false
      await tasksStore.hydrate()
    },
  },
})
