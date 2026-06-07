import { db } from '../../db/index'
import { projects } from '../../db/schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  return db.select().from(projects).where(eq(projects.userId, userId)).all()
})
