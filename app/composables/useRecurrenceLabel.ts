import type { Task } from '~/types'

/** "Каждый день", "Раз в 3 дня" or nothing for a task that does not repeat. */
export function useRecurrenceLabel() {
  const { t } = useI18n()
  return ({ recurrence, recurrenceInterval: n = 1 }: Pick<Task, 'recurrence' | 'recurrenceInterval'>) => {
    if (!recurrence) return ''
    if (n === 1) return t(`task.recurrence.${recurrence}`)
    return t('task.recurrence_every', { n, unit: t(`task.recurrence_units.${recurrence}`, n) })
  }
}
