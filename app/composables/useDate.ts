const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function useDate() {
  function todayStr(): string {
    return new Date().toISOString().split('T')[0]
  }

  function formatFull(date: Date): string {
    return `${DAYS[date.getDay()]}, ${MONTHS[date.getMonth()]} ${date.getDate()}`
  }

  function formatShort(isoDate: string): string {
    const d = new Date(isoDate + 'T00:00:00')
    return `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`
  }

  function isOverdue(isoDate: string): boolean {
    return isoDate < todayStr()
  }

  function isToday(isoDate: string): boolean {
    return isoDate === todayStr()
  }

  function parseDatePhrase(phrase: string): string | undefined {
    const lower = phrase.toLowerCase().trim()
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    if (lower === 'today') return todayStr()

    if (lower === 'tomorrow') {
      const d = new Date(today)
      d.setDate(d.getDate() + 1)
      return d.toISOString().split('T')[0]
    }

    const dayNames: Record<string, number> = {
      sunday: 0, monday: 1, tuesday: 2, wednesday: 3,
      thursday: 4, friday: 5, saturday: 6,
    }

    const dayMatch = lower.match(/(?:next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i)
    if (dayMatch) {
      const targetDay = dayNames[dayMatch[1].toLowerCase()]
      const d = new Date(today)
      const delta = (targetDay - d.getDay() + 7) % 7 || 7
      d.setDate(d.getDate() + delta)
      return d.toISOString().split('T')[0]
    }

    return undefined
  }

  return { todayStr, formatFull, formatShort, isOverdue, isToday, parseDatePhrase }
}
