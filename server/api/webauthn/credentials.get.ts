import { db } from '../../db/index'
import { webauthnCredentials } from '../../db/schema'
import { eq } from 'drizzle-orm'

/** List the caller's passkeys. Public keys and counters are deliberately withheld. */
export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)

  return db.select({
    id:         webauthnCredentials.id,
    name:       webauthnCredentials.name,
    backedUp:   webauthnCredentials.backedUp,
    createdAt:  webauthnCredentials.createdAt,
    lastUsedAt: webauthnCredentials.lastUsedAt,
  })
    .from(webauthnCredentials)
    .where(eq(webauthnCredentials.userId, userId))
    .all()
})
