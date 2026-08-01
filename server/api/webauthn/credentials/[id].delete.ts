import { db } from '../../../db/index'
import { webauthnCredentials } from '../../../db/schema'
import { eq, and } from 'drizzle-orm'

/**
 * Remove one of the caller's passkeys. Scoped by user id, so the credential id
 * in the URL is not on its own sufficient to delete anything.
 */
export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const id     = decodeURIComponent(getRouterParam(event, 'id') ?? '')

  if (!id) {
    throw createError({ statusCode: 400, message: 'Credential id is required' })
  }

  const result = db.delete(webauthnCredentials)
    .where(and(eq(webauthnCredentials.id, id), eq(webauthnCredentials.userId, userId)))
    .run()

  if (result.changes === 0) {
    throw createError({ statusCode: 404, message: 'Passkey not found' })
  }

  return { ok: true }
})
