/**
 * GET /api/share/project/:projectId
 *
 * Returns all shares for a project (owner only).
 * Includes both pending invite tokens and accepted members.
 */
import { db }                    from '../../../db/index'
import { projectShares, projects, users } from '../../../db/schema'
import { eq, and }               from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId    = await requireUserId(event)
  const projectId = getRouterParam(event, 'projectId')!

  // Verify ownership
  const project = db.select({ userId: projects.userId })
    .from(projects).where(eq(projects.id, projectId)).get()
  if (!project || project.userId !== userId) {
    throw createError({ statusCode: 403, message: 'Not the project owner' })
  }

  const shares = db.select()
    .from(projectShares)
    .where(eq(projectShares.projectId, projectId))
    .all()

  // Resolve display names for accepted members
  const memberIds = shares.map(s => s.sharedWithUserId).filter(Boolean) as string[]
  const nameMap: Record<string, string> = {}
  if (memberIds.length) {
    const rows = db.select({ id: users.id, username: users.username, displayName: users.displayName })
      .from(users).all().filter(u => memberIds.includes(u.id))
    for (const u of rows) nameMap[u.id] = u.displayName || u.username
  }

  return shares.map(s => ({
    id:              s.id,
    permission:      s.permission as 'view' | 'edit',
    status:          s.status as 'pending' | 'accepted',
    token:           s.token,
    createdAt:       s.createdAt,
    sharedWithName:  s.sharedWithUserId ? (nameMap[s.sharedWithUserId] ?? 'Unknown') : null,
  }))
})
