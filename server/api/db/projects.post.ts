import { db } from '../../db/index'
import { projects } from '../../db/schema'
import { eq, and } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const body   = await readBody(event)
  const now    = new Date().toISOString()

  if (body._action === 'update') {
    const { id, _action, ...data } = body
    db.update(projects).set({ ...data, updatedAt: now })
      .where(and(eq(projects.id, id), eq(projects.userId, userId))).run()
    broadcastSync(userId, 'projects')
    return { ok: true }
  }

  if (body._action === 'delete') {
    if (body.id === `inbox-${userId}`) throw createError({ statusCode: 400, message: 'Cannot delete Inbox' })
    db.delete(projects).where(and(eq(projects.id, body.id), eq(projects.userId, userId))).run()
    broadcastSync(userId, 'projects')
    return { ok: true }
  }

  const row = {
    id:           crypto.randomUUID(),
    userId,
    name:         body.name,
    description:  body.description ?? null,
    color:        body.color ?? '#64748B',
    icon:         body.icon ?? '📂',
    status:       body.status ?? 'active',
    type:         body.type ?? 'project',
    retainerRate: body.retainerRate ?? null,
    billingCycle: body.billingCycle ?? null,
    client:       body.client ?? null,
    createdAt:    now,
    updatedAt:    now,
  }
  db.insert(projects).values(row).run()
  broadcastSync(userId, 'projects')
  return row
})
