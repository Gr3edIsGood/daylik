/**
 * Money helpers.
 *
 * Every amount in the finance module is an INTEGER of minor units
 * (kopecks/cents). Floats are never persisted: summing a month of `real`
 * columns drifts by fractions of a cent and the totals stop reconciling.
 * Conversion to/from human input happens only at the edges — here.
 */

export const SUPPORTED_CURRENCIES = ['RUB', 'USD', 'EUR', 'GBP', 'KZT', 'GEL', 'AMD', 'TRY'] as const

export type CurrencyCode = typeof SUPPORTED_CURRENCIES[number]

export interface MoneyFormatOptions {
  /** BCP-47 tag driving grouping and symbol placement. Default 'ru-RU'. */
  locale?: string
  /** Render '+' in front of positive values (income rows, deltas). */
  signed?: boolean
  /** Omit the currency symbol — for bar labels and the numpad display. */
  bare?: boolean
  /** Short form for chart axes: 180 000 ₽ → 180 тыс. ₽ */
  compact?: boolean
}

/**
 * Format minor units for display.
 *
 * Fraction digits are decided by the value: whole amounts render without
 * ",00" (the common case — most entries are round), anything with kopecks
 * renders both digits rather than silently rounding them away.
 */
export function formatMoney(
  minorUnits: number,
  currency: string,
  options: MoneyFormatOptions = {},
): string {
  const { locale = 'ru-RU', signed = false, bare = false, compact = false } = options

  const digits = minorUnits % 100 === 0 ? 0 : 2
  const value = minorUnits / 100

  const formatted = new Intl.NumberFormat(locale, {
    style: bare ? 'decimal' : 'currency',
    currency: bare ? undefined : currency,
    minimumFractionDigits: compact ? 0 : digits,
    maximumFractionDigits: compact ? 1 : digits,
    notation: compact ? 'compact' : 'standard',
  }).format(value)

  return signed && minorUnits > 0 ? `+${formatted}` : formatted
}

/**
 * Parse typed/spoken input into minor units.
 *
 * Accepts "450", "450,5", "450.50", "1 200,30", "1 200" (incl. NBSP grouping).
 * Returns null for anything that isn't a non-negative amount, so callers can
 * reject instead of silently storing 0. Parsing is string-based: the fraction
 * is padded and concatenated rather than multiplied, so "19.99" can't land on
 * 1998 the way Math.round(19.99 * 100) can on some inputs.
 */
export function parseAmountInput(raw: string): number | null {
  const cleaned = raw.replace(/[\s\u00A0\u202F]/g, '').replace(',', '.')
  if (!cleaned || !/^\d*\.?\d*$/.test(cleaned) || cleaned === '.') return null

  const [whole = '', fraction = ''] = cleaned.split('.')
  if (fraction.length > 2) return null

  const minor = Number(`${whole || '0'}${fraction.padEnd(2, '0')}`)
  return Number.isSafeInteger(minor) ? minor : null
}

/** YYYY-MM of the current local month — not UTC, which shifts the boundary. */
export function currentMonthKey(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

/** Local YYYY-MM-DD; `toISOString()` would roll the date back in UTC+N evenings. */
export function localDateKey(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

/** Shift a YYYY-MM key by whole months (negative = back). */
export function shiftMonthKey(month: string, delta: number): string {
  const [year, mon] = month.split('-').map(Number)
  const d = new Date(year, (mon - 1) + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

// ─── Periods (day / month / year) ─────────────────────────────────────────────

export type PeriodGranularity = 'day' | 'month' | 'year'

/** Key length per granularity: YYYY-MM-DD / YYYY-MM / YYYY. */
const PERIOD_LEN: Record<PeriodGranularity, number> = { day: 10, month: 7, year: 4 }

/** Current period key for the granularity — local time, never UTC. */
export function currentPeriodKey(g: PeriodGranularity, now = new Date()): string {
  return localDateKey(now).slice(0, PERIOD_LEN[g])
}

/** Shift a period key by one unit of its granularity (negative = back). */
export function shiftPeriodKey(key: string, g: PeriodGranularity, delta: number): string {
  if (g === 'year') return String(Number(key.slice(0, 4)) + delta)
  if (g === 'month') return shiftMonthKey(key.slice(0, 7), delta)
  // Day walks through a Date to stay honest across month and year boundaries.
  const [year, mon, day] = key.split('-').map(Number)
  const d = new Date(year, mon - 1, day + delta)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function reprojectPeriodKey(key: string, g: PeriodGranularity, now = new Date()): string {
  let out = key.slice(0, PERIOD_LEN[g])
  // Growing a year to a month or a month to a day anchors on the 1st, so the
  // user never lands on an arbitrary mid-month date after switching views.
  if (out.length === 4) out += '-01-01'
  else if (out.length === 7) out += '-01'
  const nowKey = currentPeriodKey(g, now)
  return out > nowKey ? nowKey : out
}
