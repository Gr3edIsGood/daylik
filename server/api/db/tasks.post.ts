import { db } from '../../db/index'
import { tasks } from '../../db/schema'
import { eq, and } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const body   = await readBody(event)
  const now    = new Date().toISOString()

  if (body._action === 'update') {
    const { id, _action, ...data } = body
    db.update(tasks).set({
      ...data,
      labels:      JSON.stringify(data.labels ?? []),
      notifyTimes: data.notifyTimes !== undefined
        ? (data.notifyTimes?.length ? JSON.stringify(data.notifyTimes) : null)
        : undefined,
      updatedAt: now,
    }).where(and(eq(tasks.id, id), eq(tasks.userId, userId))).run()
    broadcastSync(userId, 'tasks')
    return { ok: true }
  }

  if (body._action === 'delete') {
    db.delete(tasks).where(and(eq(tasks.id, body.id), eq(tasks.userId, userId))).run()
    broadcastSync(userId, 'tasks')
    return { ok: true }
  }

  const inboxId = `inbox-${userId}`
  const row = {
    id:          crypto.randomUUID(),
    userId,
    projectId:   body.projectId ?? inboxId,
    title:       body.title,
    description: body.description ?? null,
    status:      body.status ?? 'todo',
    priority:    body.priority ?? 'medium',
    dueDate:     body.dueDate ?? null,
    dueTime:     body.dueTime ?? null,
    labels:      JSON.stringify(body.labels ?? []),
    notifyTimes: body.notifyTimes?.length ? JSON.stringify(body.notifyTimes) : null,
    createdAt:   now,
    updatedAt:   now,
  }
  db.insert(tasks).values(row).run()
  broadcastSync(userId, 'tasks')
  return { ...row, labels: body.labels ?? [], notifyTimes: body.notifyTimes ?? [] }
})
