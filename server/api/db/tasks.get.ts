import { db }                    from '../../db/index'
import { tasks, projects, projectShares, users } from '../../db/schema'
import { eq, and, inArray }      from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)

  // ── Project IDs accessible to this user ───────────────────────────────────
  const ownProjectIds = db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.userId, userId))
    .all()
    .map(p => p.id)

  const sharedProjectIds = db
    .select({ projectId: projectShares.projectId })
    .from(projectShares)
    .where(and(
      eq(projectShares.sharedWithUserId, userId),
      eq(projectShares.status,           'accepted'),
    ))
    .all()
    .map(s => s.projectId)

  const allIds = [...new Set([...ownProjectIds, ...sharedProjectIds])]
  if (allIds.length === 0) return []

  // ── Tasks in all accessible projects ─────────────────────────────────────
  const rows = db.select().from(tasks).where(inArray(tasks.projectId, allIds)).all()

  // Resolve display names for tasks not created by this user
  const otherIds = [...new Set(rows.filter(r => r.userId !== userId).map(r => r.userId))]
  const nameMap: Record<string, string> = {}
  if (otherIds.length) {
    db.select({ id: users.id, username: users.username, displayName: users.displayName })
      .from(users).all()
      .filter(u => otherIds.includes(u.id))
      .forEach(u => { nameMap[u.id] = u.displayName || u.username })
  }

  return rows.map(({ idempotencyKey: _key, ...r }) => ({
    ...r,
    labels:             JSON.parse(r.labels),
    notifyTimes:        r.notifyTimes ? JSON.parse(r.notifyTimes) : [],
    createdByMe:        r.userId === userId,
    createdByUsername:  r.userId !== userId ? (nameMap[r.userId] ?? 'Unknown') : undefined,
  }))
})
