import { defineStore } from 'pinia'
import type { Contact, ContactNote } from '~/types'
import { CONTACT_COLORS } from '~/types'
import { usePendingDeletions } from './pendingDeletions'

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
    /** Everything loaded, including contacts and notes waiting to be deleted. Screens read `items`. */
    all:    [] as Contact[],
    loaded: false,
  }),

  getters: {
    items: (s): Contact[] => {
      const { hidden } = usePendingDeletions()
      if (!hidden.size) return s.all
      return s.all
        .filter(c => !hidden.has(`contact:${c.id}`))
        .map(c => c.notes.some(n => hidden.has(`contact_note:${n.id}`))
          ? { ...c, notes: c.notes.filter(n => !hidden.has(`contact_note:${n.id}`)) }
          : c)
    },

    byId():   (id: string) => Contact | undefined { return id => this.items.find(c => c.id === id) },
    sorted(): Contact[] { return [...this.items].sort((a, b) => a.name.localeCompare(b.name)) },

    needsReconnect(): Contact[] {
      return this.items
        .filter(c => daysSince(c.lastContactDate) >= 30)
        .sort((a, b) => daysSince(b.lastContactDate) - daysSince(a.lastContactDate))
    },
  },

  actions: {
    async hydrate() {
      if (this.loaded) return
      this.all    = await $fetch('/api/db/contacts')
      this.loaded = true
    },

    /** `idempotencyKey`: a retry with the same key returns the contact created first. */
    async add(data: Omit<Contact, 'id' | 'createdAt' | 'updatedAt' | 'notes' | 'color'>, options: { idempotencyKey?: string } = {}): Promise<Contact> {
      const contact = await $fetch<Contact>('/api/db/contacts', {
        method: 'POST',
        body: { ...data, color: pickColor(data.name), ...options },
      })
      // A keyed retry can return a contact this list already holds, even one waiting to be deleted.
      const index = this.all.findIndex(c => c.id === contact.id)
      const existing = this.all[index]
      if (existing) {
        this.all[index] = { ...existing, ...contact }
        usePendingDeletions().cancel('contact', contact.id)
      }
      else this.all.push(contact)
      return contact
    },

    async update(id: string, data: Partial<Omit<Contact, 'id' | 'createdAt' | 'notes'>>) {
      usePendingDeletions().cancel('contact', id)
      await $fetch('/api/db/contacts', { method: 'POST', body: { _action: 'update', id, ...data } })
      const idx = this.all.findIndex((c) => c.id === id)
      if (idx !== -1) {
        this.all[idx] = { ...this.all[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    /** Hides the contact; the request goes out after the undo window. */
    remove(id: string) {
      usePendingDeletions().schedule({
        kind: 'contact', id, label: this.all.find(c => c.id === id)?.name,
        url: '/api/db/contacts', method: 'POST', body: { _action: 'delete', id },
        settle: () => { this.all = this.all.filter(c => c.id !== id) },
        exists: async () => {
          this.loaded = false
          await this.hydrate()
          return this.all.some(c => c.id === id)
        },
      })
    },

    async addNote(contactId: string, content: string): Promise<ContactNote> {
      usePendingDeletions().cancel('contact', contactId)
      const note = await $fetch<ContactNote>('/api/db/contacts', {
        method: 'POST',
        body: { _action: 'add_note', contactId, content },
      })
      const contact = this.all.find((c) => c.id === contactId)
      if (contact) contact.notes.unshift(note)
      return note
    },

    /** Hides the note; the request goes out after the undo window. */
    removeNote(contactId: string, noteId: string) {
      usePendingDeletions().schedule({
        kind: 'contact_note', id: noteId,
        label: this.all.find(c => c.id === contactId)?.notes.find(n => n.id === noteId)?.content,
        url: '/api/db/contacts', method: 'POST', body: { _action: 'delete_note', noteId },
        settle: () => {
          const contact = this.all.find(c => c.id === contactId)
          if (contact) contact.notes = contact.notes.filter(n => n.id !== noteId)
        },
        exists: async () => {
          this.loaded = false
          await this.hydrate()
          return this.all.some(c => c.notes.some(n => n.id === noteId))
        },
      })
    },

    async markContacted(id: string) {
      await this.update(id, { lastContactDate: new Date().toISOString().split('T')[0] })
    },
  },
})
