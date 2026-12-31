/**
 * DELETE /api/share/:shareId
 *
 * Revoke a share (owner only). Works on both pending invites and accepted members.
 * Broadcasts a refresh to the revoked member so the project disappears immediately.
 */
import { db }            from '../../db/index'
import { projectShares } from '../../db/schema'
import { eq, and }       from 'drizzle-orm'
import { deleteWithUndo } from '../../utils/deletionUndo'

export default defineEventHandler(async (event) => {
  const userId  = await requireUserId(event)
  const shareId = getRouterParam(event, 'shareId')!

  const share = db.select()
    .from(projectShares)
    .where(and(eq(projectShares.id, shareId), eq(projectShares.ownerUserId, userId)))
    .get()

  if (!share) throw createError({ statusCode: 404, message: 'Share not found' })

  const sharedWithId = share.sharedWithUserId

  // The share row goes into the snapshot with its token, status and permission,
  // so an undo brings the member back exactly as they were.
  const { undoId } = deleteWithUndo(userId, 'share', shareId, crypto.randomUUID())

  // Tell the revoked member to refresh so they lose the project
  if (sharedWithId) {
    broadcastSync(sharedWithId, 'projects')
    broadcastSync(sharedWithId, 'tasks')
  }

  return { ok: true, undoId }
})
