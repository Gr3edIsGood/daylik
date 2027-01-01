/**
 * The client key of a create: one object per account and key, so a create the
 * assistant retries after a lost reply returns the object the first request
 * wrote instead of writing a second one. `null` when the caller sent none —
 * unkeyed creates are unaffected.
 */
export function readIdempotencyKey(body: Record<string, unknown> | null | undefined): string | null {
  const key: unknown = body?.idempotencyKey ?? null
  if (key === null) return null
  if (typeof key !== 'string' || !/^[\w-]{1,128}$/.test(key)) {
    throw createError({ statusCode: 400, message: 'Invalid idempotency key' })
  }
  return key
}
