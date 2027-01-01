import { db }                    from '../../db/index'
import { projects, projectShares, users } from '../../db/schema'
import { eq, and }               from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)

  // ── Ensure inbox exists (auto-seed if missing) ───────────────────────────
  const inboxId = `inbox-${userId}`
  const hasInbox = db.select({ id: projects.id }).from(projects)
    .where(and(eq(projects.id, inboxId), eq(projects.userId, userId)))
    .get()
  if (!hasInbox) {
    const now = new Date().toISOString()
    db.insert(projects).values({
      id: inboxId, userId,
      name: 'Inbox', description: 'Uncategorized tasks',
      color: '#64748B', icon: '📥',
      status: 'active', type: 'project',
      retainerRate: null, billingCycle: null, client: null,
      createdAt: now, updatedAt: now,
    }).run()
  }

  // ── Own projects ──────────────────────────────────────────────────────────
  const own = db.select().from(projects).where(eq(projects.userId, userId)).all()

  // ── Projects shared with this user (accepted) ─────────────────────────────
  const sharedRows = db
    .select({
      project:     projects,
      permission:  projectShares.permission,
      ownerUserId: projectShares.ownerUserId,
    })
    .from(projectShares)
    .innerJoin(projects, eq(projectShares.projectId, projects.id))
    .where(and(
      eq(projectShares.sharedWithUserId, userId),
      eq(projectShares.status,           'accepted'),
    ))
    .all()

  // Resolve owner display names
  const ownerIds = [...new Set(sharedRows.map(r => r.ownerUserId))]
  const ownerMap: Record<string, string> = {}
  if (ownerIds.length) {
    db.select({ id: users.id, username: users.username, displayName: users.displayName })
      .from(users).all()
      .filter(u => ownerIds.includes(u.id))
      .forEach(u => { ownerMap[u.id] = u.displayName || u.username })
  }

  return [
    ...own.map(({ idempotencyKey: _key, ...p }) => ({
      ...p,
      isShared:       false  as const,
      sharePermission: null  as null,
      shareOwnerName:  null  as null,
    })),
    ...sharedRows.map((r) => {
      const { idempotencyKey: _key, ...project } = r.project
      return {
        ...project,
        isShared:        true as const,
        sharePermission: r.permission as 'view' | 'edit',
        shareOwnerName:  ownerMap[r.ownerUserId] ?? 'Unknown',
      }
    }),
  ]
})
