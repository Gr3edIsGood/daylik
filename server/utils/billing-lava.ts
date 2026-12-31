import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { plusSettings } from './entitlements'

/**
 * lava.top Public API client and webhook v3 formats. Only the fields Daylik
 * reads are declared; everything else in provider payloads is ignored.
 */

const lavaTime = z.string().transform((value, ctx) => {
  const ms = Date.parse(value)
  if (Number.isNaN(ms)) {
    ctx.addIssue({ code: 'custom', message: 'Invalid date' })
    return z.NEVER
  }
  return ms
})
const lavaId = z.string().min(1).max(128)

/** Payment intent, renewal, subscription, refund or chargeback, as sent in webhooks and GET responses. */
export const LavaObjectSchema = z.object({
  id: lavaId,
  status: z.string().optional(),
  type: z.string().optional(),
  subscriptionId: lavaId.optional(),
  firstPaymentIntentId: lavaId.optional(),
  paymentIntentId: lavaId.optional(),
  createdAt: lavaTime.optional(),
  processedAt: lavaTime.optional(),
  nextChargeAt: lavaTime.optional(),
  cancelledAt: lavaTime.optional(),
  accessEndsAt: lavaTime.optional(),
  terminatedAt: lavaTime.optional(),
  amount: z.object({ currency: z.string().max(8), total: z.number().nonnegative() }).optional(),
  buyer: z.object({ email: z.string().max(320).optional() }).optional(),
  product: z.object({ offer: z.object({ id: lavaId }).optional() }).optional(),
  attempts: z.object({ data: z.array(z.object({ id: lavaId })).optional() }).optional(),
})
export type LavaObject = z.infer<typeof LavaObjectSchema>

export const LavaEventSchema = z.object({
  version: z.literal(3),
  eventId: lavaId,
  eventType: z.string().min(1).max(64),
  createdAt: lavaTime,
  data: z.object({ object: LavaObjectSchema }),
})
export type LavaEvent = z.infer<typeof LavaEventSchema>

const LavaInvoiceSchema = z.object({ id: lavaId, paymentUrl: z.url({ protocol: /^https?$/ }) })

export class LavaResponseError extends Error {
  constructor(readonly status: number) {
    super(`lava.top responded ${status}`)
  }
}

async function lavaRequest(path: string, init: RequestInit = {}): Promise<Response> {
  const { apiBase, apiKey } = plusSettings().lava
  if (!apiKey) throw new Error('lava.top API key is not set')
  const response = await fetch(`${apiBase.replace(/\/+$/, '')}${path}`, {
    ...init,
    headers: { 'X-Api-Key': apiKey, Accept: 'application/json', ...init.headers },
    redirect: 'error',
    // Keeps a hung provider from holding the request (and a pending checkout) open.
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new LavaResponseError(response.status)
  }
  return response
}

const subscriptionPath = (id: string) => `/api/v2/subscriptions/${encodeURIComponent(id)}`

export interface LavaInvoiceRequest {
  email: string
  offerId: string
  currency: 'RUB' | 'USD'
  buyerLanguage: 'RU' | 'EN'
  returnUrls: { success: string; failure: string; cancel: string } | null
}

export async function createLavaInvoice(input: LavaInvoiceRequest): Promise<{ id: string; paymentUrl: string }> {
  const response = await lavaRequest('/api/v3/invoice', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: input.email,
      offerId: input.offerId,
      currency: input.currency,
      periodicity: 'MONTHLY',
      buyerLanguage: input.buyerLanguage,
      ...(input.returnUrls && {
        successful_return_url: input.returnUrls.success,
        failure_return_url: input.returnUrls.failure,
        cancel_return_url: input.returnUrls.cancel,
      }),
    }),
  })
  return LavaInvoiceSchema.parse(await response.json())
}

export async function getLavaPaymentIntent(id: string): Promise<LavaObject> {
  const response = await lavaRequest(`/api/v1/payment-intents/${encodeURIComponent(id)}`)
  return LavaObjectSchema.parse(await response.json())
}

export async function getLavaSubscription(id: string): Promise<LavaObject> {
  const response = await lavaRequest(subscriptionPath(id))
  return LavaObjectSchema.parse(await response.json())
}

const LavaRenewalsPageSchema = z.object({ data: z.array(LavaObjectSchema), hasMore: z.boolean().optional() })

/** Paid renewals of a subscription with their charge attempts (GET /api/v1/renewals), newest first. */
export async function listLavaRenewals(subscriptionId: string): Promise<LavaObject[]> {
  const renewals: LavaObject[] = []
  for (let after: string | undefined; ;) {
    const query = new URLSearchParams({ subscriptionId, status: 'COMPLETED', limit: '100', expand: 'attempts' })
    if (after) query.set('startingAfter', after)
    const page = LavaRenewalsPageSchema.parse(await (await lavaRequest(`/api/v1/renewals?${query}`)).json())
    renewals.push(...page.data)
    if (!page.hasMore || !page.data.length) return renewals
    after = page.data.at(-1)!.id
  }
}

/** Stops renewals; the buyer keeps access until the end of the paid period. */
export async function cancelLavaSubscription(id: string): Promise<void> {
  const response = await lavaRequest(subscriptionPath(id), { method: 'DELETE' })
  await response.body?.cancel()
}

export const LAVA_SIGNATURE_TOLERANCE_MS = 5 * 60 * 1000

/**
 * Lava-Signature is `t=<unix seconds>,v1=<hex>[,v1=<hex>…]`, where each v1 is
 * HMAC-SHA256(secret, t + "." + raw body) for the current or a recently
 * replaced secret.
 */
export function verifyLavaSignature(raw: Buffer, header: string, secret: string, now: number): boolean {
  const fields = header.split(',').map(field => field.trim())
  const timestamps = fields.filter(field => field.startsWith('t='))
  const timestamp = timestamps.length === 1 ? timestamps[0]!.slice(2) : ''
  if (!/^\d{1,12}$/.test(timestamp) || Math.abs(now - Number(timestamp) * 1000) > LAVA_SIGNATURE_TOLERANCE_MS) return false

  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest()
  return fields.some(field => /^v1=[\da-f]{64}$/i.test(field)
    && timingSafeEqual(expected, Buffer.from(field.slice(3), 'hex')))
}
