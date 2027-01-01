import { db } from '../../db/index'
import { routines, routineCompletions, routineStreaks } from '../../db/schema'
import { eq, and } from 'drizzle-orm'
import { readIdempotencyKey } from '../../utils/idempotency'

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
    db.delete(routines).where(and(eq(routines.id, body.id), eq(routines.userId, userId))).run()
    db.delete(routineStreaks).where(and(eq(routineStreaks.routineId, body.id), eq(routineStreaks.userId, userId))).run()
    broadcastSync(userId, 'routines')
    return { ok: true }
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
  const idempotencyKey = readIdempotencyKey(body)
  const inserted = db.insert(routines).values({ ...row, idempotencyKey })
    .onConflictDoNothing({ target: [routines.userId, routines.idempotencyKey] }).run()
  if (!inserted.changes) {
    // A retry of a create that already landed: return that routine; no second row, no broadcast.
    const { idempotencyKey: _key, ...existing } = db.select().from(routines)
      .where(and(eq(routines.userId, userId), eq(routines.idempotencyKey, idempotencyKey!))).get()!
    return {
      ...existing,
      repeatDays:  JSON.parse(existing.repeatDays),
      // Same migration as the list: legacy notifyAt → notifyTimes.
      notifyTimes: existing.notifyTimes ? JSON.parse(existing.notifyTimes) : (existing.notifyAt ? [existing.notifyAt] : []),
    }
  }
  broadcastSync(userId, 'routines')
  return { ...row, repeatDays: body.repeatDays ?? [], notifyTimes: body.notifyTimes ?? [] }
})
