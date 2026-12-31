import { defineStore } from 'pinia'
import type { Contact, ContactNote } from '~/types'
import { CONTACT_COLORS } from '~/types'

function pickColor(name: string): string {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash)
  return CONTACT_COLORS[Math.abs(hash) % CONTACT_COLORS.length]
}

function daysSince(dateStr?: string): number {
  if (!dateStr) return Infinity
  return Math.floor((Date.now() - new Date(dateStr).getTime()) / (1000 * 60 * 60 * 24))
}

export const useContactsStore = defineStore('contacts', {
  state: () => ({
    items:  [] as Contact[],
    loaded: false,
  }),

  getters: {
    byId:   (s) => (id: string) => s.items.find((c) => c.id === id),
    sorted: (s) => [...s.items].sort((a, b) => a.name.localeCompare(b.name)),

    needsReconnect: (s) => s.items
      .filter((c) => daysSince(c.lastContactDate) >= 30)
      .sort((a, b) => daysSince(b.lastContactDate) - daysSince(a.lastContactDate)),
  },

  actions: {
    async hydrate() {
      if (this.loaded) return
      this.items  = await $fetch('/api/db/contacts')
      this.loaded = true
    },

    async add(data: Omit<Contact, 'id' | 'createdAt' | 'updatedAt' | 'notes' | 'color'>): Promise<Contact> {
      const contact = await $fetch<Contact>('/api/db/contacts', {
        method: 'POST',
        body: { ...data, color: pickColor(data.name) },
      })
      this.items.push(contact)
      return contact
    },

    async update(id: string, data: Partial<Omit<Contact, 'id' | 'createdAt' | 'notes'>>) {
      await $fetch('/api/db/contacts', { method: 'POST', body: { _action: 'update', id, ...data } })
      const idx = this.items.findIndex((c) => c.id === id)
      if (idx !== -1) {
        this.items[idx] = { ...this.items[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    /** Optimistic: the card leaves the list at once; a failed request puts it back at its index. */
    async remove(id: string): Promise<{ undoId: string } | null> {
      const index = this.items.findIndex(c => c.id === id)
      if (index === -1) return null
      const removed = this.items[index]!
      this.items.splice(index, 1)
      try {
        return await $fetch<{ ok: boolean; undoId: string }>('/api/db/contacts', {
          method: 'POST',
          body:  { _action: 'delete', id },
        })
      }
      catch (err) {
        this.items.splice(Math.min(index, this.items.length), 0, removed)
        throw err
      }
    },

    /** Restores the contact with its notes: re-reads the whole list. */
    async restore(undoId: string) {
      await $fetch(`/api/undo/${undoId}`, { method: 'POST' })
      this.loaded = false
      await this.hydrate()
    },

    async addNote(contactId: string, content: string): Promise<ContactNote> {
      const note = await $fetch<ContactNote>('/api/db/contacts', {
        method: 'POST',
        body: { _action: 'add_note', contactId, content },
      })
      const contact = this.items.find((c) => c.id === contactId)
      if (contact) contact.notes.unshift(note)
      return note
    },

    /** Optimistic: the note leaves the card at once; a failed request puts it back at its place. */
    async removeNote(contactId: string, noteId: string): Promise<{ undoId: string } | null> {
      const contact = this.items.find(c => c.id === contactId)
      const index = contact?.notes.findIndex(n => n.id === noteId) ?? -1
      if (!contact || index === -1) return null
      const removed = contact.notes[index]!
      contact.notes.splice(index, 1)
      try {
        return await $fetch<{ ok: boolean; undoId: string }>('/api/db/contacts', {
          method: 'POST',
          body:  { _action: 'delete_note', noteId },
        })
      }
      catch (err) {
        contact.notes.splice(Math.min(index, contact.notes.length), 0, removed)
        throw err
      }
    },

    /** Restores the note: re-reads the whole list, the card re-renders from it. */
    async restoreNote(undoId: string) {
      await $fetch(`/api/undo/${undoId}`, { method: 'POST' })
      this.loaded = false
      await this.hydrate()
    },

    async markContacted(id: string) {
      await this.update(id, { lastContactDate: new Date().toISOString().split('T')[0] })
    },
  },
})
