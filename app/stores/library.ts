import { defineStore } from 'pinia'
import type { LibraryItem, LibraryItemType } from '~/types'
import { usePendingDeletions } from './pendingDeletions'

export const useLibraryStore = defineStore('library', {
  state: () => ({
    /** Everything loaded, including items waiting to be deleted. Screens read `items`. */
    all:    [] as LibraryItem[],
    loaded: false,
  }),

  getters: {
    items: (s): LibraryItem[] => {
      const { hidden } = usePendingDeletions()
      return hidden.size ? s.all.filter(i => !hidden.has(`library:${i.id}`)) : s.all
    },
    byId():      (id: string) => LibraryItem | undefined { return id => this.items.find(i => i.id === id) },
    favorites(): LibraryItem[] { return this.items.filter(i => i.favorite) },
    byType():    (type: LibraryItemType) => LibraryItem[] { return type => this.items.filter(i => i.type === type) },

    search(): (query: string) => LibraryItem[] {
      return (query) => {
        const q = query.toLowerCase().trim()
        if (!q) return this.items
        return this.items.filter(
          (i) =>
            i.title?.toLowerCase().includes(q) ||
            i.content.toLowerCase().includes(q) ||
            i.source?.toLowerCase().includes(q) ||
            i.tags.some((t) => t.toLowerCase().includes(q)),
        )
      }
    },
  },

  actions: {
    async hydrate() {
      if (this.loaded) return
      this.all    = await $fetch('/api/db/library')
      this.loaded = true
    },

    /** `idempotencyKey`: a retry with the same key returns the item created first. */
    async add(data: Omit<LibraryItem, 'id' | 'createdAt' | 'updatedAt'>, options: { idempotencyKey?: string } = {}): Promise<LibraryItem> {
      const item = await $fetch<LibraryItem>('/api/db/library', { method: 'POST', body: { ...data, ...options } })
      // A keyed retry can return an item this list already holds, even one waiting to be deleted.
      const index = this.all.findIndex(i => i.id === item.id)
      const existing = this.all[index]
      if (existing) {
        this.all[index] = { ...existing, ...item }
        usePendingDeletions().cancel('library', item.id)
      }
      else this.all.unshift(item)
      return item
    },

    async update(id: string, data: Partial<Omit<LibraryItem, 'id' | 'createdAt'>>) {
      usePendingDeletions().cancel('library', id)
      await $fetch('/api/db/library', { method: 'POST', body: { _action: 'update', id, ...data } })
      const idx = this.all.findIndex((i) => i.id === id)
      if (idx !== -1) {
        this.all[idx] = { ...this.all[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    async toggleFavorite(id: string) {
      const item = this.all.find((i) => i.id === id)
      if (item) await this.update(id, { favorite: !item.favorite })
    },

    /** Hides the item; the request goes out after the undo window. */
    remove(id: string) {
      const item = this.all.find(i => i.id === id)
      usePendingDeletions().schedule({
        kind: 'library', id, label: item?.title || item?.content,
        url: '/api/db/library', method: 'POST', body: { _action: 'delete', id },
        settle: () => { this.all = this.all.filter(i => i.id !== id) },
        exists: async () => {
          this.loaded = false
          await this.hydrate()
          return this.all.some(i => i.id === id)
        },
      })
    },
  },
})
