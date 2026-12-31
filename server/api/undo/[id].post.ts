/**
 * POST /api/undo/:id — restore a recently deleted object.
 *
 * The undoId comes from the response of the delete request. Only the user who
 * deleted the object may restore it; the server-side lifetime is 60 s.
 * The response carries no restored row data, so the internal idempotencyKey
 * stays hidden.
 */
import { notifyRestored, restoreDeletion } from '../../utils/deletionUndo'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const undoId = getRouterParam(event, 'id')!

  const result = restoreDeletion(userId, undoId)
  if (!result.alreadyRestored) notifyRestored(userId, result.kind, result.targetId)
  return { ok: true, ...(result.alreadyRestored ? { alreadyRestored: true } : {}) }
})
