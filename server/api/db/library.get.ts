import { db } from '../../db/index'
import { libraryItems } from '../../db/schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const rows = db.select().from(libraryItems).where(eq(libraryItems.userId, userId)).all()
  return rows.map(({ idempotencyKey: _key, ...r }) => ({ ...r, tags: JSON.parse(r.tags), favorite: Boolean(r.favorite) }))
})
