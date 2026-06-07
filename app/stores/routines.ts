import { defineStore } from 'pinia'
import type { Routine, RoutineCompletion, RoutineStreak, RepeatDay } from '~/types'

const DAY_MAP: Record<number, RepeatDay> = {
  0: 'sun', 1: 'mon', 2: 'tue', 3: 'wed', 4: 'thu', 5: 'fri', 6: 'sat',
}

function todayStr() {
  return new Date().toISOString().split('T')[0]
}

function yesterdayStr() {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  return d.toISOString().split('T')[0]
}

export const useRoutinesStore = defineStore('routines', {
  state: () => ({
    items:       [] as Routine[],
    completions: [] as RoutineCompletion[],
    streaks:     [] as RoutineStreak[],
    loaded:      false,
  }),

  getters: {
    byId: (s) => (id: string) => s.items.find((r) => r.id === id),

    forToday: (s) => {
      const day = DAY_MAP[new Date().getDay()]
      return s.items.filter((r) => r.active && r.repeatDays.includes(day))
    },

    completedToday: (s) => {
      const today = todayStr()
      return new Set(s.completions.filter((c) => c.date === today).map((c) => c.routineId))
    },

    streakFor: (s) => (id: string) => s.streaks.find((st) => st.routineId === id)?.current ?? 0,

    longestStreakFor: (s) => (id: string) => s.streaks.find((st) => st.routineId === id)?.longest ?? 0,
  },

  actions: {
    async hydrate() {
      if (this.loaded) return
      const data = await $fetch<{ routines: Routine[]; completions: RoutineCompletion[]; streaks: RoutineStreak[] }>('/api/db/routines')
      this.items       = data.routines
      this.completions = data.completions
      this.streaks     = data.streaks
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

    async remove(id: string) {
      await $fetch('/api/db/routines', { method: 'POST', body: { _action: 'delete', id } })
      this.items   = this.items.filter((r) => r.id !== id)
      this.streaks = this.streaks.filter((s) => s.routineId !== id)
    },

    async toggleToday(id: string) {
      const today = todayStr()
      const { completed } = await $fetch<{ completed: boolean }>('/api/db/routines', {
        method: 'POST',
        body: { _action: 'toggle_completion', routineId: id, date: today },
      })

      if (completed) {
        this.completions.push({ routineId: id, date: today })
        await this._updateStreak(id, today, true)
      } else {
        this.completions = this.completions.filter(
          (c) => !(c.routineId === id && c.date === today),
        )
        await this._updateStreak(id, today, false)
      }
    },

    async toggleActive(id: string) {
      const r = this.items.find((r) => r.id === id)
      if (r) await this.update(id, { active: !r.active })
    },

    async _updateStreak(id: string, today: string, completing: boolean) {
      let st = this.streaks.find((s) => s.routineId === id)
      if (!st) {
        st = { routineId: id, current: 0, longest: 0 }
        this.streaks.push(st)
      }

      if (completing) {
        const wasYesterday = st.lastDate === yesterdayStr()
        st.current  = wasYesterday ? st.current + 1 : 1
        st.longest  = Math.max(st.longest, st.current)
        st.lastDate = today
      } else {
        if (st.lastDate === today) {
          st.current = Math.max(0, st.current - 1)
          const prev = [...this.completions]
            .filter((c) => c.routineId === id && c.date < today)
            .sort((a, b) => b.date.localeCompare(a.date))[0]
          st.lastDate = prev?.date
        }
      }

      await $fetch('/api/db/routines', {
        method: 'POST',
        body: {
          _action:   'update_streak',
          routineId: id,
          current:   st.current,
          longest:   st.longest,
          lastDate:  st.lastDate,
        },
      })
    },
  },
})
