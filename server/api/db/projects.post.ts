import { db } from '../../db/index'
import { projects, projectShares, pushSubscriptions, tasks, users } from '../../db/schema'
import { eq, and, inArray } from 'drizzle-orm'
import { readIdempotencyKey } from '../../utils/idempotency'
import { isPushConfigured, sendPush } from '../../utils/push'
import { sendUserMessage } from '../../utils/syncManager'

/** Tells the members of a deleted project that it is gone, on every device they subscribed. */
async function pushProjectDeleted(project: { id: string; name: string }, ownerId: string, memberIds: string[]) {
  if (!memberIds.length || !isPushConfigured()) return
  const owner = db.select({ username: users.username, displayName: users.displayName })
    .from(users).where(eq(users.id, ownerId)).get()
  const ownerName = owner?.displayName || owner?.username
  const subs = db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, memberIds)).all()
  await Promise.all(subs.map(sub => sendPush(sub, {
    title: project.name,
    body:  `Проект «${project.name}» удалён владельцем${ownerName ? ` (${ownerName})` : ''}`,
    tag:   `project-deleted-${project.id}`,
    url:   '/',
  })))
}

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
    const project = db.select({ id: projects.id, name: projects.name }).from(projects)
      .where(and(eq(projects.id, body.id), eq(projects.userId, userId))).get()
    if (!project) throw createError({ statusCode: 404, message: 'Project not found' })
    // Members are listed before the delete: their shares go with the project.
    const memberIds = db.select({ uid: projectShares.sharedWithUserId }).from(projectShares)
      .where(and(eq(projectShares.projectId, project.id), eq(projectShares.status, 'accepted')))
      .all().map(s => s.uid).filter((uid): uid is string => Boolean(uid) && uid !== userId)

    // The schema has no foreign keys: tasks of every author and all shares go here.
    db.transaction((tx) => {
      tx.delete(projectShares).where(eq(projectShares.projectId, project.id)).run()
      tx.delete(tasks).where(eq(tasks.projectId, project.id)).run()
      tx.delete(projects).where(eq(projects.id, project.id)).run()
    })

    for (const uid of [userId, ...memberIds]) {
      broadcastSync(uid, 'projects')
      broadcastSync(uid, 'tasks')
    }
    for (const uid of memberIds) sendUserMessage(uid, { event: 'project_deleted', name: project.name })
    // Not awaited: a slow push service must not hold the response. sendPush never throws.
    void pushProjectDeleted(project, userId, memberIds)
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
  const idempotencyKey = readIdempotencyKey(body)
  const inserted = db.insert(projects).values({ ...row, idempotencyKey })
    .onConflictDoNothing({ target: [projects.userId, projects.idempotencyKey] }).run()
  if (!inserted.changes) {
    // A retry of a create that already landed: return that project; no second row, no broadcast.
    const { idempotencyKey: _key, ...existing } = db.select().from(projects)
      .where(and(eq(projects.userId, userId), eq(projects.idempotencyKey, idempotencyKey!))).get()!
    return existing
  }
  broadcastSync(userId, 'projects')
  return row
})
