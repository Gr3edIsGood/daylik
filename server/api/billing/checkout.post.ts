import type { BillingCheckoutResponse } from '#shared/plus'

export default defineEventHandler(async (event): Promise<BillingCheckoutResponse> => {
  const userId = await requireUserId(event)
  const body = await readBody(event).catch(() => undefined)
  try {
    return await createCheckout(userId, body, {
      origin: getHeader(event, 'origin') ?? null,
      language: getHeader(event, 'accept-language')?.trim().toLowerCase().startsWith('ru') ? 'ru' : 'en',
    })
  }
  catch (err) {
    if (err instanceof BillingRequestError) {
      throw createError({ statusCode: err.statusCode, message: err.message, data: err.data })
    }
    throw err
  }
})
