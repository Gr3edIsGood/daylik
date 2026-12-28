import { ALL_DAYS, type RepeatDay } from '~/types'

/** Short weekday names in the UI language, keyed by repeat day. */
export function useWeekdayLabels() {
  const { locale } = useI18n()
  return computed(() => {
    const format = new Intl.DateTimeFormat(locale.value === 'ru' ? 'ru-RU' : 'en-US', { weekday: 'short' })
    // 2024-01-01 is a Monday, the first entry of ALL_DAYS.
    return Object.fromEntries(ALL_DAYS.map((day, i) => [day, format.format(new Date(2024, 0, 1 + i))])) as Record<RepeatDay, string>
  })
}
