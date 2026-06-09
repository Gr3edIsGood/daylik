/**
 * POST /api/share/join/:token
 *
 * Accept an invite. Requires authentication.
 * Marks the share as accepted and broadcasts the project/tasks refresh
 * to both the new member and the project owner.
 */
import { db }            from '../../../db/index'
import { projectShares } from '../../../db/schema'
import { eq, and }       from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const token  = getRouterParam(event, 'token')!

  const share = db.select()
    .from(projectShares)
    .where(and(eq(projectShares.token, token), eq(projectShares.status, 'pending')))
    .get()

  if (!share) throw createError({ statusCode: 404, message: 'Invite not found or already used' })
  if (share.ownerUserId === userId) throw createError({ statusCode: 400, message: "You already own this project" })

  // Check if already a member (accepted share already exists for this project + user)
  const existing = db.select({ id: projectShares.id })
    .from(projectShares)
    .where(and(
      eq(projectShares.projectId,        share.projectId),
      eq(projectShares.sharedWithUserId, userId),
      eq(projectShares.status,           'accepted'),
    ))
    .get()
  if (existing) {
    return { ok: true, projectId: share.projectId, alreadyMember: true }
  }

  db.update(projectShares)
    .set({ sharedWithUserId: userId, status: 'accepted' })
    .where(eq(projectShares.token, token))
    .run()

  // Sync both the new member and the owner
  broadcastSync(userId,              'projects')
  broadcastSync(userId,              'tasks')
  broadcastSync(share.ownerUserId,   'projects')

  return { ok: true, projectId: share.projectId, alreadyMember: false }
})
