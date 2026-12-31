import type { BillingCancelResponse } from '#shared/plus'

export default defineEventHandler(async (event): Promise<BillingCancelResponse> => {
  const userId = await requireUserId(event)
  try {
    return await cancelBillingSubscription(userId)
  }
  catch (err) {
    if (err instanceof BillingRequestError) {
      throw createError({ statusCode: err.statusCode, message: err.message, data: err.data })
    }
    throw err
  }
})
