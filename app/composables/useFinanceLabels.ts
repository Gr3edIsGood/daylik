import type { FinanceAccount, FinanceCategory } from '~/types'

/**
 * Display labels for finance entities.
 *
 * Seeded rows carry a `slug` and are localized through i18n; anything the user
 * created keeps its typed `name` verbatim. Centralized because the page, the
 * quick-entry sheet and the Today card must agree — a category renamed in one
 * place and translated in another reads as two different categories.
 */

const LOCALE_MAP: Record<string, string> = { en: 'en-US', ru: 'ru-RU' }

export function useFinanceLabels() {
  const { t, locale } = useI18n()

  function categoryLabel(category?: FinanceCategory | null): string {
    if (!category) return t('finance.category')
    return category.slug ? t(`finance.cat.${category.slug}`) : category.name
  }

  function accountLabel(account?: FinanceAccount | null): string {
    if (!account) return t('finance.account')
    return account.slug ? t(`finance.account_labels.${account.slug}`) : account.name
  }

  /** 'YYYY-MM' → "August" / "август" for chart axes and month headers. */
  function monthLabel(month: string, style: 'long' | 'short' = 'short'): string {
    const [year, mon] = month.split('-').map(Number)
    return new Date(year, mon - 1, 1).toLocaleDateString(
      LOCALE_MAP[locale.value] ?? 'en-US',
      { month: style },
    )
  }

  /** 'YYYY-MM-DD' → "Today" / "Yesterday" / "12 Aug" for grouped entry lists. */
  function dayLabel(date: string): string {
    const now = new Date()
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    if (date === today) return t('common.today')

    const yesterday = new Date(now)
    yesterday.setDate(yesterday.getDate() - 1)
    const yKey = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`
    if (date === yKey) return t('common.yesterday')

    const [year, mon, day] = date.split('-').map(Number)
    return new Date(year, mon - 1, day).toLocaleDateString(
      LOCALE_MAP[locale.value] ?? 'en-US',
      { day: 'numeric', month: 'short' },
    )
  }

  return { categoryLabel, accountLabel, monthLabel, dayLabel }
}
