/** Same day N months later, clamped to the end of a shorter month (Jan 31 + 1 → Feb 28). */
export function addMonths(isoDate: string, months: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const lastDay = new Date(Date.UTC(y!, m! - 1 + months + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y!, m! - 1 + months, Math.min(d!, lastDay))).toISOString().slice(0, 10)
}
