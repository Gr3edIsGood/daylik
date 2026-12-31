// lava.top webhook v3. No session: authenticity comes from the Lava-Signature
// header, checked against the raw body before anything is parsed.
export default defineEventHandler(async (event) => {
  if (Number(getHeader(event, 'content-length') ?? 0) > BILLING_WEBHOOK_MAX_BYTES) {
    throw createError({ statusCode: 413, message: 'billing_invalid_request' })
  }
  const raw = (await readRawBody(event, false)) ?? Buffer.alloc(0)
  try {
    return { ok: true, ...processBillingWebhook(raw, getHeader(event, 'lava-signature')) }
  }
  catch (err) {
    if (err instanceof BillingRequestError) throw createError({ statusCode: err.statusCode, message: err.message })
    throw err
  }
})
