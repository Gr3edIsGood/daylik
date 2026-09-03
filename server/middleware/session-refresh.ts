/**
 * Slides the session cookie's expiry forward while the user is active.
 *
 * h3 pins the cookie's `expires` to `session.createdAt + maxAge` and only
 * rewrites the cookie when the session is *written* to. On its own that makes
 * the 30-day window absolute — an actively-used app still logs the user out
 * 30 days after login. Re-stamping `createdAt` (at most once a day, so we're
 * not re-sealing on every request) turns it into a rolling window: active
 * users stay signed in, abandoned sessions still lapse 30 days after last use.
 */

const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000

export default defineEventHandler(async (event) => {
  const path = event.path || ''
  if (!path.startsWith('/api/')) return
  // These set/clear the cookie themselves — don't race them.
  if (path.startsWith('/api/_auth/') || path.startsWith('/api/auth/')) return

  const session = await getUserSession(event)
  if (!session?.user?.id) return

  // h3 keeps the live session record (with createdAt) on the event context.
  // Guarded access: if the internals ever move, we silently fall back to the
  // plain absolute expiry rather than breaking the request.
  const sessionName = useRuntimeConfig(event).session?.name || 'nuxt-session'
  const record = (event.context as any).sessions?.[sessionName]
  if (!record?.createdAt) return
  if (Date.now() - record.createdAt < REFRESH_AFTER_MS) return

  record.createdAt = Date.now()
  await setUserSession(event, {})
})
