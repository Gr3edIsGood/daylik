/**
 * GET /api/sync/token
 *
 * Returns a short-lived (30 s) token the client uses to authenticate
 * the WebSocket connection at /_ws?t=TOKEN.
 */
export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  return { token: issueToken(userId) }
})
