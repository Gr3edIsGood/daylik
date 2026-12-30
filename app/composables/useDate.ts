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

  /** "8 янв., 10:51"; the year appears only when it differs from the current one. */
  function formatDateTime(iso: string): string {
    const date = new Date(iso)
    const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }
    if (date.getFullYear() !== new Date().getFullYear()) options.year = 'numeric'
    return new Intl.DateTimeFormat(locale.value === 'ru' ? 'ru-RU' : 'en-US', options).format(date)
  }

  const isOverdue = (dateKey: string) => dateKey < localDateKey()
  const isToday   = (dateKey: string) => dateKey === localDateKey()

  return { formatShort, formatDateTime, isOverdue, isToday }
}
