import { localDateKey } from '~/lib/money'

/** Helpers for local YYYY-MM-DD day keys. */
export function useDate() {
  const { locale } = useI18n()

  /** "25 дек" / "Dec 25" */
  function formatShort(dateKey: string): string {
    return new Date(`${dateKey}T00:00:00`)
      .toLocaleDateString(locale.value === 'ru' ? 'ru-RU' : 'en-US', { day: 'numeric', month: 'short' })
      .replace('.', '')
  }

  const isOverdue = (dateKey: string) => dateKey < localDateKey()
  const isToday   = (dateKey: string) => dateKey === localDateKey()

  return { formatShort, isOverdue, isToday }
}
