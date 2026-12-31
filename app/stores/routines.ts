import { defineStore } from 'pinia'
import { localDateKey, shiftPeriodKey } from '~/lib/money'
import type { Routine, RoutineCompletion, RepeatDay } from '~/types'

const DAY_MAP: Record<number, RepeatDay> = {
  0: 'sun', 1: 'mon', 2: 'tue', 3: 'wed', 4: 'thu', 5: 'fri', 6: 'sat',
}

/** Weekday of a local YYYY-MM-DD key. */
function weekdayOf(dateKey: string): RepeatDay {
  return DAY_MAP[new Date(`${dateKey}T00:00:00`).getDay()]!
}

export const useRoutinesStore = defineStore('routines', {
  state: () => ({
    items:       [] as Routine[],
    completions: [] as RoutineCompletion[],
    loaded:      false,
  }),

  getters: {
    byId: (s) => (id: string) => s.items.find((r) => r.id === id),

    /** Active routines scheduled for a local YYYY-MM-DD day. */
    scheduledOn: (s) => (dateKey: string) => {
      const day = weekdayOf(dateKey)
      return s.items.filter((r) => r.active && r.repeatDays.includes(day))
    },

    completedOn: (s) => (dateKey: string) =>
      new Set(s.completions.filter((c) => c.date === dateKey).map((c) => c.routineId)),

    /**
     * Scheduled days in a row that were completed, ending on `dateKey`. Days the
     * routine does not repeat on are skipped, and a day still in progress does
     * not break the streak.
     */
    streakOn: (s) => (id: string, dateKey: string) => {
      const routine = s.items.find((r) => r.id === id)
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
      this.items       = data.routines
      this.completions = data.completions
      this.loaded      = true
    },

    async add(data: Omit<Routine, 'id' | 'createdAt' | 'updatedAt'>): Promise<Routine> {
      const routine = await $fetch<Routine>('/api/db/routines', { method: 'POST', body: data })
      this.items.push(routine)
      return routine
    },

    async update(id: string, data: Partial<Omit<Routine, 'id' | 'createdAt'>>) {
      await $fetch('/api/db/routines', { method: 'POST', body: { _action: 'update', id, ...data } })
      const idx = this.items.findIndex((r) => r.id === id)
      if (idx !== -1) {
        this.items[idx] = { ...this.items[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    /** Optimistic: the row leaves the list at once; a failed request puts it back at its index. */
    async remove(id: string): Promise<{ undoId: string } | null> {
      const index = this.items.findIndex(r => r.id === id)
      if (index === -1) return null
      const removed = this.items[index]!
      this.items.splice(index, 1)
      try {
        return await $fetch<{ ok: boolean; undoId: string }>('/api/db/routines', {
          method: 'POST',
          body:  { _action: 'delete', id },
        })
      }
      catch (err) {
        this.items.splice(Math.min(index, this.items.length), 0, removed)
        throw err
      }
    },

    /** Restores the routine with its completions and streak: re-reads both lists. */
    async restore(undoId: string) {
      await $fetch(`/api/undo/${undoId}`, { method: 'POST' })
      this.loaded = false
      await this.hydrate()
    },

    async toggleToday(id: string) {
      const today = localDateKey()
      const { completed } = await $fetch<{ completed: boolean }>('/api/db/routines', {
        method: 'POST',
        body: { _action: 'toggle_completion', routineId: id, date: today },
      })

      if (completed) this.completions.push({ routineId: id, date: today })
      else this.completions = this.completions.filter((c) => !(c.routineId === id && c.date === today))
    },

    async toggleActive(id: string) {
      const r = this.items.find((r) => r.id === id)
      if (r) await this.update(id, { active: !r.active })
    },
  },
})
