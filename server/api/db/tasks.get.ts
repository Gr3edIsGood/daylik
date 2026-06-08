import { db } from '../../db/index'
import { tasks } from '../../db/schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const rows = db.select().from(tasks).where(eq(tasks.userId, userId)).all()
  return rows.map(r => ({
    ...r,
    labels:      JSON.parse(r.labels),
    notifyTimes: r.notifyTimes ? JSON.parse(r.notifyTimes) : [],
  }))
})
