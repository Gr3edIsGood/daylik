import { db } from '../../db/index'
import { routines, routineCompletions, routineStreaks } from '../../db/schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)

  const items       = db.select().from(routines).where(eq(routines.userId, userId)).all()
  const completions = db.select().from(routineCompletions).where(eq(routineCompletions.userId, userId)).all()
  const streaks     = db.select().from(routineStreaks).where(eq(routineStreaks.userId, userId)).all()

  return {
    routines:    items.map(r => ({ ...r, repeatDays: JSON.parse(r.repeatDays) })),
    completions,
    streaks,
  }
})
