import { useIntervalFn, useLocalStorage, useNow } from '@vueuse/core'
import { useProjectsStore } from '~/stores/projects'
import { useRoutinesStore } from '~/stores/routines'
import { useTasksStore } from '~/stores/tasks'
import { localDateKey } from '~/lib/money'
import type { Routine, Task } from '~/types'

/** One line of the day: a task or a routine, reduced to what the timeline shows. */
export interface DayEntry {
  key:     string
  title:   string
  note:    string
  /** Left column: "15:30", "утром", "25 дек" or nothing. */
  time:    string
  /** HH:MM used for ordering; empty when the entry has no time. */
  at:      string
  done:    boolean
  /** View-only shared task: visible, but this user may not check it off. */
  locked:  boolean
  task?:    Task
  routine?: Routine
}

/** Where a part of the day sits on the timeline. */
const SLOT_TIME: Record<string, string> = {
  morning: '09:00', afternoon: '14:00', evening: '19:30', night: '22:00',
}

const LAST = '99:99'
const byTime = (a: DayEntry, b: DayEntry) =>
  (a.at || LAST).localeCompare(b.at || LAST)
  || Number(b.task?.priority === 'high') - Number(a.task?.priority === 'high')

export function useToday() {
  const tasksStore    = useTasksStore()
  const routinesStore = useRoutinesStore()
  const projectsStore = useProjectsStore()
  const { t, locale } = useI18n()
  const recurrenceLabel = useRecurrenceLabel()

  // Ticking clock: moves the "now" mark and rolls the page over at midnight.
  const now   = useNow({ scheduler: tick => useIntervalFn(tick, 15_000) })
  const today = computed(() => localDateKey(now.value))
  const clock = computed(() =>
    `${String(now.value.getHours()).padStart(2, '0')}:${String(now.value.getMinutes()).padStart(2, '0')}`)

  function taskEntry(task: Task, time: string): DayEntry {
    const project = projectsStore.byId(task.projectId)
    return {
      key:   `task:${task.id}`,
      title: task.title,
      note:  [
        project && !isInbox(project) ? project.name : '',
        recurrenceLabel(task),
        task.priority === 'high' ? t('today.important') : '',
      ].filter(Boolean).join(' · '),
      time,
      at:     task.dueTime ?? '',
      done:   task.status === 'done',
      locked: project?.sharePermission === 'view',
      task,
    }
  }

  function streakNote(routine: Routine) {
    const n = routinesStore.streakOn(routine.id, today.value)
    if (n < 2) return ''
    return t(routine.repeatDays.length === 7 ? 'today.streak_days' : 'today.streak_times', { n }, n)
  }

  const entries = computed<DayEntry[]>(() => {
    const checked = routinesStore.completedOn(today.value)
    return [
      ...routinesStore.scheduledOn(today.value).map((routine): DayEntry => ({
        key:    `routine:${routine.id}`,
        title:  routine.title,
        note:   streakNote(routine),
        time:   routine.preferredTime ? t(`today.slot.${routine.preferredTime}`) : '',
        at:     SLOT_TIME[routine.preferredTime ?? ''] ?? '',
        done:   checked.has(routine.id),
        locked: false,
        routine,
      })),
      ...tasksStore.items
        .filter(task => task.dueDate === today.value && task.status !== 'skipped')
        .map(task => taskEntry(task, task.dueTime ?? '')),
    ].sort(byTime)
  })

  const total = computed(() => entries.value.length)
  const done  = computed(() => entries.value.filter(e => e.done).length)

  const passed   = computed(() => entries.value.filter(e => e.at && e.at <= clock.value))
  const upcoming = computed(() => entries.value.filter(e => e.at > clock.value))
  const untimed  = computed(() => entries.value.filter(e => !e.at))

  // Overdue tasks leave this list once done; the ones finished here stay until
  // the page is left, so a mistaken tap can be undone.
  const settled = ref(new Set<string>())
  const overdue = computed(() => {
    const format = new Intl.DateTimeFormat(locale.value === 'ru' ? 'ru-RU' : 'en-US', { day: 'numeric', month: 'short' })
    return tasksStore.items
      .filter(task => !!task.dueDate && task.dueDate < today.value && task.status !== 'skipped'
        && (task.status !== 'done' || settled.value.has(task.id)))
      .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))
      .map(task => taskEntry(task, format.format(new Date(`${task.dueDate}T00:00:00`)).replace('.', '')))
  })

  // ── The one thing to do now ────────────────────────────────────────────────
  // "Later" sends an entry to the back of the line for the rest of the day.
  const postponed = useLocalStorage('daylik:today-later', { day: '', keys: [] as string[] })
  const postponedKeys = computed(() => (postponed.value.day === today.value ? postponed.value.keys : []))

  const queue = computed(() => {
    const rank = (e: DayEntry) => postponedKeys.value.indexOf(e.key)
    return entries.value
      .filter(e => !e.done)
      .sort((a, b) =>
        Number(a.locked) - Number(b.locked)
        || rank(a) - rank(b)
        || Number(b.task?.status === 'in_progress') - Number(a.task?.status === 'in_progress')
        || byTime(a, b))
  })
  const current = computed(() => queue.value[0] ?? null)

  function postpone(entry: DayEntry) {
    postponed.value = { day: today.value, keys: [...postponedKeys.value.filter(k => k !== entry.key), entry.key] }
  }

  // A second tap while the first is still on its way would undo it.
  const pending = ref(new Set<string>())
  async function toggle(entry: DayEntry) {
    if (entry.locked || pending.value.has(entry.key)) return
    pending.value.add(entry.key)
    try {
      if (entry.routine) await routinesStore.toggleToday(entry.routine.id)
      else if (entry.task) {
        settled.value.add(entry.task.id)
        await tasksStore.updateStatus(entry.task.id, entry.done ? 'todo' : 'done')
      }
    }
    finally {
      pending.value.delete(entry.key)
    }
  }

  return { now, clock, total, done, passed, upcoming, untimed, overdue, queue, current, postpone, toggle }
}
