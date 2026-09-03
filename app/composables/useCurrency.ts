import { formatMoney, SUPPORTED_CURRENCIES, type CurrencyCode, type MoneyFormatOptions } from '~/lib/money'

/**
 * Display currency for the finance module.
 *
 * v1 is deliberately single-currency: the code is a FORMATTING choice, not a
 * conversion. Nothing is stored per-transaction and switching it never
 * re-values existing rows — the settings row says so out loud. Multi-currency
 * needs FX rates and a per-row currency column; that is not this.
 */

const STORAGE_KEY = 'daylik:finance'

const LOCALE_MAP: Record<string, string> = { en: 'en-US', ru: 'ru-RU' }

const state = ref<{ currency: CurrencyCode }>({ currency: 'RUB' })
let initialized = false

export function useCurrency() {
  if (import.meta.client && !initialized) {
    initialized = true
    try {
      const stored = localStorage.getItem(STORAGE_KEY)
      if (stored) {
        const parsed = JSON.parse(stored) as { currency?: string }
        if (parsed.currency && SUPPORTED_CURRENCIES.includes(parsed.currency as CurrencyCode)) {
          state.value.currency = parsed.currency as CurrencyCode
        }
      }
    } catch { /* corrupt entry — keep the default */ }
  }

  const { locale } = useI18n()

  function setCurrency(code: CurrencyCode) {
    state.value.currency = code
    if (import.meta.client) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.value))
    }
  }

  /** Format minor units in the user's currency and UI locale. */
  function money(minorUnits: number, options: Omit<MoneyFormatOptions, 'locale'> = {}) {
    return formatMoney(minorUnits, state.value.currency, {
      ...options,
      locale: LOCALE_MAP[locale.value] ?? 'en-US',
    })
  }

  return { currency: computed(() => state.value.currency), setCurrency, money }
}
