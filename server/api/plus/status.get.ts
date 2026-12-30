import type { PlusStatusResponse } from '#shared/plus'

export default defineEventHandler(async (event): Promise<PlusStatusResponse> => {
  const userId = await requireUserId(event)
  return getPlusStatus(userId)
})
