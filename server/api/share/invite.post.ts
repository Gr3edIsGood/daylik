/**
 * POST /api/share/invite
 * Body: { projectId: string, permission: 'view' | 'edit' }
 *
 * Creates (or replaces) a pending invite token for the project.
 * Only the project owner can call this.
 * Returns { token, link } — the link is the full join URL.
 */
import { db }            from '../../db/index'
import { projects, projectShares } from '../../db/schema'
import { eq, and }       from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const body   = await readBody<{ projectId: string; permission: 'view' | 'edit' }>(event)

  if (!body.projectId) throw createError({ statusCode: 400, message: 'projectId required' })
  if (!['view', 'edit'].includes(body.permission)) throw createError({ statusCode: 400, message: 'invalid permission' })

  // Must be owner
  const project = db.select({ userId: projects.userId })
    .from(projects).where(eq(projects.id, body.projectId)).get()
  if (!project || project.userId !== userId) {
    throw createError({ statusCode: 403, message: 'Not the project owner' })
  }

  // Delete existing PENDING token for same project+permission (replace it)
  db.delete(projectShares)
    .where(and(
      eq(projectShares.projectId,   body.projectId),
      eq(projectShares.ownerUserId, userId),
      eq(projectShares.permission,  body.permission),
      eq(projectShares.status,      'pending'),
    ))
    .run()

  const token = crypto.randomUUID()
  const row = {
    id:               crypto.randomUUID(),
    projectId:        body.projectId,
    ownerUserId:      userId,
    sharedWithUserId: null,
    permission:       body.permission,
    token,
    status:           'pending',
    createdAt:        new Date().toISOString(),
  }
  db.insert(projectShares).values(row).run()

  const origin = getHeader(event, 'origin') ?? getHeader(event, 'referer')?.replace(/\/$/, '') ?? ''
  return { token, link: `${origin}/join/${token}` }
})
