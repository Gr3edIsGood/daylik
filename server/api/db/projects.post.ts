import { db } from '../../db/index'
import { projects, projectShares } from '../../db/schema'
import { eq, and } from 'drizzle-orm'
import { deleteWithUndo } from '../../utils/deletionUndo'
import { sendUserMessage } from '../../utils/syncManager'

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
    // Members are listed before the delete: afterwards their shares are gone too.
    const project = db.select({ name: projects.name }).from(projects)
      .where(and(eq(projects.id, body.id), eq(projects.userId, userId))).get()
    if (!project) throw createError({ statusCode: 404, message: 'Project not found' })
    const members = db.select({ uid: projectShares.sharedWithUserId }).from(projectShares)
      .where(and(eq(projectShares.projectId, body.id), eq(projectShares.status, 'accepted')))
      .all().map(s => s.uid).filter((uid): uid is string => Boolean(uid))

    // Deleting a project takes its tasks (every author's) and every share with
    // it, in one snapshot, so an undo brings all of them back with the same ids.
    const { undoId } = deleteWithUndo(userId, 'project', body.id, crypto.randomUUID())

    broadcastSync(userId, 'projects')
    broadcastSync(userId, 'tasks')
    for (const uid of members) {
      broadcastSync(uid, 'projects')
      broadcastSync(uid, 'tasks')
      sendUserMessage(uid, { event: 'project_deleted', name: project.name })
    }
    return { ok: true, undoId }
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
