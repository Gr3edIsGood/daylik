/**
 * A task repeats every `recurrenceInterval` units of its `recurrence`:
 * 'daily' with 3 is every three days, 1 is the plain daily repeat.
 */
export const MAX_RECURRENCE_INTERVAL = 365

export function isRecurrenceInterval(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_RECURRENCE_INTERVAL
}
