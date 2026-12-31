import { defineStore } from 'pinia'
import type { LibraryItem, LibraryItemType } from '~/types'

export const useLibraryStore = defineStore('library', {
  state: () => ({
    items:  [] as LibraryItem[],
    loaded: false,
  }),

  getters: {
    byId:      (s) => (id: string) => s.items.find((i) => i.id === id),
    favorites: (s) => s.items.filter((i) => i.favorite),
    byType:    (s) => (type: LibraryItemType) => s.items.filter((i) => i.type === type),

    search: (s) => (query: string) => {
      const q = query.toLowerCase().trim()
      if (!q) return s.items
      return s.items.filter(
        (i) =>
          i.title?.toLowerCase().includes(q) ||
          i.content.toLowerCase().includes(q) ||
          i.source?.toLowerCase().includes(q) ||
          i.tags.some((t) => t.toLowerCase().includes(q)),
      )
    },
  },

  actions: {
    async hydrate() {
      if (this.loaded) return
      this.items  = await $fetch('/api/db/library')
      this.loaded = true
    },

    async add(data: Omit<LibraryItem, 'id' | 'createdAt' | 'updatedAt'>): Promise<LibraryItem> {
      const item = await $fetch<LibraryItem>('/api/db/library', { method: 'POST', body: data })
      this.items.unshift(item)
      return item
    },

    async update(id: string, data: Partial<Omit<LibraryItem, 'id' | 'createdAt'>>) {
      await $fetch('/api/db/library', { method: 'POST', body: { _action: 'update', id, ...data } })
      const idx = this.items.findIndex((i) => i.id === id)
      if (idx !== -1) {
        this.items[idx] = { ...this.items[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    async toggleFavorite(id: string) {
      const item = this.items.find((i) => i.id === id)
      if (item) await this.update(id, { favorite: !item.favorite })
    },

    /** Optimistic: the row leaves the list at once; a failed request puts it back at its index. */
    async remove(id: string): Promise<{ undoId: string } | null> {
      const index = this.items.findIndex(i => i.id === id)
      if (index === -1) return null
      const removed = this.items[index]!
      this.items.splice(index, 1)
      try {
        return await $fetch<{ ok: boolean; undoId: string }>('/api/db/library', {
          method: 'POST',
          body:  { _action: 'delete', id },
        })
      }
      catch (err) {
        this.items.splice(Math.min(index, this.items.length), 0, removed)
        throw err
      }
    },

    /** Restores the item: re-reads the list. */
    async restore(undoId: string) {
      await $fetch(`/api/undo/${undoId}`, { method: 'POST' })
      this.loaded = false
      await this.hydrate()
    },
  },
})
