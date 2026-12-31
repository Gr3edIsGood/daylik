import { db } from '../../db/index'
import { routines, routineCompletions, routineStreaks } from '../../db/schema'
import { eq, and } from 'drizzle-orm'
import { deleteWithUndo } from '../../utils/deletionUndo'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const body   = await readBody(event)
  const now    = new Date().toISOString()

  if (body._action === 'update') {
    const { id, _action, ...data } = body
    const setData: Record<string, any> = {
      ...data,
      repeatDays: JSON.stringify(data.repeatDays ?? []),
      updatedAt:  now,
    }
    if (data.notifyTimes !== undefined) {
      setData.notifyTimes = data.notifyTimes?.length ? JSON.stringify(data.notifyTimes) : null
      setData.notifyAt    = null  // clear legacy field when notifyTimes is explicitly written
    }
    db.update(routines).set(setData).where(and(eq(routines.id, id), eq(routines.userId, userId))).run()
    broadcastSync(userId, 'routines')
    return { ok: true }
  }

  if (body._action === 'delete') {
    // Kept in the snapshot with the routine: completions (the check-mark
    // history) and the streak row, which the old delete left behind.
    const exists = db.select({ id: routines.id }).from(routines)
      .where(and(eq(routines.id, body.id), eq(routines.userId, userId))).get()
    if (!exists) throw createError({ statusCode: 404, message: 'Routine not found' })
    const { undoId } = deleteWithUndo(userId, 'routine', body.id, crypto.randomUUID())
    broadcastSync(userId, 'routines')
    return { ok: true, undoId }
  }

  if (body._action === 'toggle_completion') {
    const { routineId, date } = body
    const existing = db.select().from(routineCompletions)
      .where(and(
        eq(routineCompletions.userId, userId),
        eq(routineCompletions.routineId, routineId),
        eq(routineCompletions.date, date),
      )).get()

    if (existing) {
      db.delete(routineCompletions).where(eq(routineCompletions.id, existing.id)).run()
      return { completed: false }
    }
    db.insert(routineCompletions).values({ id: crypto.randomUUID(), userId, routineId, date }).run()
    return { completed: true }
  }

  if (body._action === 'update_streak') {
    const { routineId, current, longest, lastDate } = body
    db.insert(routineStreaks)
      .values({ id: crypto.randomUUID(), userId, routineId, current, longest, lastDate })
      .onConflictDoUpdate({
        target: [routineStreaks.userId, routineStreaks.routineId],
        set: { current, longest, lastDate },
      }).run()
    return { ok: true }
  }

  const row = {
    id:            crypto.randomUUID(),
    userId,
    title:         body.title,
    category:      body.category ?? 'General',
    repeatDays:    JSON.stringify(body.repeatDays ?? []),
    preferredTime: body.preferredTime ?? null,
    notifyAt:      null,  // deprecated — always use notifyTimes for new rows
    notifyTimes:   body.notifyTimes?.length ? JSON.stringify(body.notifyTimes) : null,
    priority:      body.priority ?? 'medium',
    active:        body.active ?? true,
    createdAt:     now,
    updatedAt:     now,
  }
  db.insert(routines).values(row).run()
  broadcastSync(userId, 'routines')
  return { ...row, repeatDays: body.repeatDays ?? [], notifyTimes: body.notifyTimes ?? [] }
})
