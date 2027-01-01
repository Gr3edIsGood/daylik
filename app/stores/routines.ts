import { defineStore } from 'pinia'
import { localDateKey, shiftPeriodKey } from '~/lib/money'
import type { Routine, RoutineCompletion, RepeatDay } from '~/types'
import { usePendingDeletions } from './pendingDeletions'

const DAY_MAP: Record<number, RepeatDay> = {
  0: 'sun', 1: 'mon', 2: 'tue', 3: 'wed', 4: 'thu', 5: 'fri', 6: 'sat',
}

/** Weekday of a local YYYY-MM-DD key. */
function weekdayOf(dateKey: string): RepeatDay {
  return DAY_MAP[new Date(`${dateKey}T00:00:00`).getDay()]!
}

export const useRoutinesStore = defineStore('routines', {
  state: () => ({
    /** Everything loaded, including routines waiting to be deleted. Screens read `items`. */
    all:         [] as Routine[],
    completions: [] as RoutineCompletion[],
    loaded:      false,
  }),

  getters: {
    items: (s): Routine[] => {
      const { hidden } = usePendingDeletions()
      return hidden.size ? s.all.filter(r => !hidden.has(`routine:${r.id}`)) : s.all
    },

    byId(): (id: string) => Routine | undefined {
      return id => this.items.find(r => r.id === id)
    },

    /** Active routines scheduled for a local YYYY-MM-DD day. */
    scheduledOn(): (dateKey: string) => Routine[] {
      return (dateKey) => {
        const day = weekdayOf(dateKey)
        return this.items.filter(r => r.active && r.repeatDays.includes(day))
      }
    },

    completedOn: (s) => (dateKey: string) =>
      new Set(s.completions.filter((c) => c.date === dateKey).map((c) => c.routineId)),

    /**
     * Scheduled days in a row that were completed, ending on `dateKey`. Days the
     * routine does not repeat on are skipped, and a day still in progress does
     * not break the streak.
     */
    streakOn: (s) => (id: string, dateKey: string) => {
      const routine = s.all.find((r) => r.id === id)
      const dates = new Set(s.completions.filter((c) => c.routineId === id).map((c) => c.date))
      if (!routine || !dates.size) return 0

      let streak = dates.has(dateKey) ? 1 : 0
      const first = [...dates].reduce((a, b) => (a < b ? a : b))
      for (let day = shiftPeriodKey(dateKey, 'day', -1); day >= first; day = shiftPeriodKey(day, 'day', -1)) {
        if (dates.has(day)) streak++
        else if (routine.repeatDays.includes(weekdayOf(day))) break
      }
      return streak
    },
  },

  actions: {
    async hydrate() {
      if (this.loaded) return
      const data = await $fetch<{ routines: Routine[]; completions: RoutineCompletion[] }>('/api/db/routines')
      this.all         = data.routines
      this.completions = data.completions
      this.loaded      = true
    },

    /** `idempotencyKey`: a retry with the same key returns the routine created first. */
    async add(data: Omit<Routine, 'id' | 'createdAt' | 'updatedAt'>, options: { idempotencyKey?: string } = {}): Promise<Routine> {
      const routine = await $fetch<Routine>('/api/db/routines', { method: 'POST', body: { ...data, ...options } })
      // A keyed retry can return a routine this list already holds, even one waiting to be deleted.
      const index = this.all.findIndex(r => r.id === routine.id)
      const existing = this.all[index]
      if (existing) {
        this.all[index] = { ...existing, ...routine }
        usePendingDeletions().cancel('routine', routine.id)
      }
      else this.all.push(routine)
      return routine
    },

    async update(id: string, data: Partial<Omit<Routine, 'id' | 'createdAt'>>) {
      usePendingDeletions().cancel('routine', id)
      await $fetch('/api/db/routines', { method: 'POST', body: { _action: 'update', id, ...data } })
      const idx = this.all.findIndex((r) => r.id === id)
      if (idx !== -1) {
        this.all[idx] = { ...this.all[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    /** Hides the routine; the request goes out after the undo window. */
    remove(id: string) {
      usePendingDeletions().schedule({
        kind: 'routine', id, label: this.all.find(r => r.id === id)?.title,
        url: '/api/db/routines', method: 'POST', body: { _action: 'delete', id },
        settle: () => { this.all = this.all.filter(r => r.id !== id) },
        exists: async () => {
          this.loaded = false
          await this.hydrate()
          return this.all.some(r => r.id === id)
        },
      })
    },

    async toggleToday(id: string) {
      usePendingDeletions().cancel('routine', id)
      const today = localDateKey()
      const { completed } = await $fetch<{ completed: boolean }>('/api/db/routines', {
        method: 'POST',
        body: { _action: 'toggle_completion', routineId: id, date: today },
      })

      if (completed) this.completions.push({ routineId: id, date: today })
      else this.completions = this.completions.filter((c) => !(c.routineId === id && c.date === today))
    },

    async toggleActive(id: string) {
      const r = this.all.find((r) => r.id === id)
      if (r) await this.update(id, { active: !r.active })
    },
  },
})
