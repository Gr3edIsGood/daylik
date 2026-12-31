import { randomUUID } from 'node:crypto'
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, lte, notInArray, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '../db/index'
import { billingEvents, payments, pushSubscriptions, subscriptions } from '../db/schema'
import {
  PLUS_LIMITS,
  type BillingCancelResponse,
  type BillingCheckoutResponse,
  type BillingCurrency,
  type PaymentKind,
  type PaymentStatus,
  type SubscriptionStatus,
} from '../../shared/plus'
import { isBillingAvailable, isPlusEnabled, plusSettings } from './entitlements'
import { isPushConfigured, sendPush } from './push'
import {
  cancelLavaSubscription,
  createLavaInvoice,
  getLavaPaymentIntent,
  getLavaSubscription,
  LavaEventSchema,
  listLavaRenewals,
  LavaResponseError,
  verifyLavaSignature,
  type LavaObject,
} from './billing-lava'

/**
 * Daylik+ billing through lava.top: invoices, webhook v3 events, cancellation
 * and reconciliation. Access itself is decided in entitlements.ts from the
 * subscriptions table this module maintains.
 *
 * Webhooks are at-least-once and unordered. Provider events are keyed by
 * their event time: the newest decides the subscription status and an older
 * one never rolls the status or the period back; a payment status only moves
 * up its own ranking. Once a payment of a subscription is fully refunded or
 * charged back, its access is recomputed from the set of its payments and
 * whether it ended (`applyRevocations`), so a refund can shorten the period.
 * Applying the same events in any order, any number of times, ends in the
 * same state.
 */

/** Payment links live 24 h in RUB and 15 min in USD; while a link is open no second invoice is created. */
export const CHECKOUT_LINK_TTL_MS: Record<BillingCurrency, number> = { RUB: 24 * 60 * 60 * 1000, USD: 15 * 60 * 1000 }
/** Holds the checkout slot while the invoice request is in flight; frees it if that process dies. */
const CHECKOUT_RESERVATION_MS = 60 * 1000

export const BILLING_WEBHOOK_MAX_BYTES = 256 * 1024

export type BillingErrorMessage =
  | 'billing_invalid_request' | 'billing_invalid_signature' | 'billing_subscription_not_found'
  | 'billing_subscription_active' | 'billing_checkout_pending' | 'billing_unavailable'
  | 'billing_provider_error' | 'billing_event_failed'

/** Raised by billing operations; API handlers map it to an HTTP error. */
export class BillingRequestError extends Error {
  constructor(
    readonly statusCode: 400 | 401 | 404 | 409 | 413 | 500 | 502 | 503,
    message: BillingErrorMessage,
    readonly data?: Record<string, string>,
  ) {
    super(message)
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

const SUBSCRIPTION_RANK: Record<SubscriptionStatus, number> = { active: 0, cancelled: 1, expired: 2, revoked: 3 }
// A chargeback after a refund still voids the whole subscription.
const PAYMENT_RANK: Record<PaymentStatus, number> = { pending: 0, expired: 1, failed: 1, succeeded: 2, refunded: 3, chargeback: 4 }

/** One month later on the same day, clamped to the end of a shorter month. */
export function addBillingMonth(ms: number): number {
  const date = new Date(ms)
  const day = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() + 1)
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  date.setUTCDate(Math.min(day, lastDay))
  return date.getTime()
}

const toMinor = (total: number | undefined) => total === undefined ? null : Math.round(total * 100)

// ─── Checkout ────────────────────────────────────────────────────────────────

const CheckoutSchema = z.object({
  email: z.email().max(254),
  currency: z.enum(['RUB', 'USD']),
})

/** Frees the checkout slot of invoices whose payment link has run out. */
function expireStaleCheckouts(tx: Tx, now: number, userId?: string) {
  tx.update(payments).set({ status: 'expired', updatedAt: now }).where(and(
    eq(payments.kind, 'checkout'),
    eq(payments.status, 'pending'),
    lte(payments.expiresAt, now),
    userId === undefined ? undefined : eq(payments.userId, userId),
  )).run()
}

/** The user's subscription that still renews and grants access, if any. */
function renewingSubscription(tx: Tx, userId: string, now: number) {
  return tx.select().from(subscriptions).where(and(
    eq(subscriptions.userId, userId),
    eq(subscriptions.status, 'active'),
    gt(subscriptions.periodEndsAt, now - PLUS_LIMITS.renewalGraceMs),
  )).orderBy(desc(subscriptions.periodEndsAt)).get()
}

function returnUrls(origin: string | null, apiBase: string) {
  if (!origin || origin.length > 480 || !/^https?:\/\/[^/?#]+$/.test(origin)) return null
  // Production lava.top requires HTTPS; only the loopback fake accepts HTTP.
  if (origin.startsWith('http://')) {
    const host = URL.parse(apiBase)?.hostname
    if (host !== '127.0.0.1' && host !== 'localhost') return null
  }
  return {
    success: `${origin}/?plus=success`,
    failure: `${origin}/?plus=failure`,
    cancel: `${origin}/?plus=cancel`,
  }
}

/**
 * Creates a lava.top invoice for the user. The payment row is reserved before
 * the provider is called, so concurrent requests cannot both create one, and
 * the provider's payment id is linked to the user before the link is returned.
 */
export async function createCheckout(
  userId: string,
  body: unknown,
  options: { origin: string | null; language: 'ru' | 'en' },
): Promise<BillingCheckoutResponse> {
  if (!isPlusEnabled()) throw new BillingRequestError(503, 'billing_unavailable', { reason: 'plus_disabled' })
  if (!isBillingAvailable()) {
    console.error('[billing] checkout refused: lava.top keys, offer id, seller details or support contact are not set')
    throw new BillingRequestError(503, 'billing_unavailable', { reason: 'billing_not_configured' })
  }
  const parsed = CheckoutSchema.safeParse(body)
  if (!parsed.success) throw new BillingRequestError(400, 'billing_invalid_request')
  const { email, currency } = parsed.data

  const paymentId = randomUUID()
  db.transaction((tx) => {
    const now = Date.now()
    expireStaleCheckouts(tx, now, userId)
    const paidAccess = tx.select({ id: subscriptions.id }).from(subscriptions).where(and(
      eq(subscriptions.userId, userId),
      or(
        and(eq(subscriptions.status, 'active'), gt(subscriptions.periodEndsAt, now - PLUS_LIMITS.renewalGraceMs)),
        and(eq(subscriptions.status, 'cancelled'), gt(subscriptions.periodEndsAt, now)),
      ),
    )).get()
    if (paidAccess) throw new BillingRequestError(409, 'billing_subscription_active')
    const open = tx.select({ expiresAt: payments.expiresAt }).from(payments)
      .where(and(eq(payments.userId, userId), eq(payments.kind, 'checkout'), eq(payments.status, 'pending')))
      .get()
    if (open) {
      throw new BillingRequestError(409, 'billing_checkout_pending', { expiresAt: new Date(open.expiresAt!).toISOString() })
    }
    tx.insert(payments).values({
      id: paymentId,
      userId,
      kind: 'checkout',
      status: 'pending',
      currency,
      amountMinor: PLUS_LIMITS.monthlyPrices[currency] * 100,
      buyerEmail: email,
      expiresAt: now + CHECKOUT_RESERVATION_MS,
      createdAt: now,
      updatedAt: now,
    }).run()
  }, { behavior: 'immediate' })

  let invoice: { id: string; paymentUrl: string }
  try {
    const { apiBase, offerId } = plusSettings().lava
    invoice = await createLavaInvoice({
      email,
      offerId: offerId!,
      currency,
      buyerLanguage: options.language === 'en' ? 'EN' : 'RU',
      returnUrls: returnUrls(options.origin, apiBase),
    })
  }
  catch (err) {
    db.update(payments).set({ status: 'failed', updatedAt: Date.now() })
      .where(and(eq(payments.id, paymentId), eq(payments.status, 'pending'))).run()
    console.error('[billing] invoice request failed:', err instanceof Error ? err.message : err)
    throw new BillingRequestError(502, 'billing_provider_error')
  }

  const now = Date.now()
  const linked = db.update(payments)
    .set({ providerPaymentId: invoice.id, expiresAt: now + CHECKOUT_LINK_TTL_MS[currency], updatedAt: now })
    .where(and(eq(payments.id, paymentId), eq(payments.status, 'pending')))
    .run()
  if (linked.changes !== 1) {
    console.error('[billing] invoice created after its checkout reservation ended; link not returned')
    throw new BillingRequestError(502, 'billing_provider_error')
  }
  return { paymentId, paymentUrl: invoice.paymentUrl }
}

// ─── State changes ───────────────────────────────────────────────────────────

interface PaymentChange {
  providerPaymentId: string
  kind: PaymentKind
  status: PaymentStatus
  /** Owner from a Daylik record; never derived from the buyer's email. */
  userId?: string | null
  subscriptionId?: string
  object?: LavaObject
  /** End of the period a successful payment pays for. */
  periodEndsAt?: number
  at: number
}

/** Inserts or advances a payment; returns the stored row. */
function recordPayment(tx: Tx, change: PaymentChange) {
  const now = Date.now()
  const { object } = change
  const row = tx.select().from(payments).where(eq(payments.providerPaymentId, change.providerPaymentId)).get()
  if (!row) {
    return tx.insert(payments).values({
      id: randomUUID(),
      providerPaymentId: change.providerPaymentId,
      userId: change.userId ?? null,
      providerSubscriptionId: change.subscriptionId ?? null,
      kind: change.kind,
      status: change.status,
      currency: object?.amount?.currency ?? null,
      amountMinor: toMinor(object?.amount?.total),
      buyerEmail: object?.buyer?.email ?? null,
      periodEndsAt: change.periodEndsAt ?? null,
      lastEventAt: change.at,
      createdAt: now,
      updatedAt: now,
    }).returning().get()
  }
  const status = PAYMENT_RANK[change.status] > PAYMENT_RANK[row.status as PaymentStatus] ? change.status : row.status
  return tx.update(payments).set({
    status,
    // A refund or chargeback that arrived first recorded its payment as external.
    kind: row.kind === 'external' ? change.kind : row.kind,
    userId: row.userId ?? change.userId ?? null,
    providerSubscriptionId: row.providerSubscriptionId ?? change.subscriptionId ?? null,
    currency: row.currency ?? object?.amount?.currency ?? null,
    amountMinor: row.amountMinor ?? toMinor(object?.amount?.total),
    buyerEmail: row.buyerEmail ?? object?.buyer?.email ?? null,
    periodEndsAt: row.periodEndsAt ?? change.periodEndsAt ?? null,
    lastEventAt: Math.max(row.lastEventAt ?? 0, change.at),
    updatedAt: now,
  }).where(eq(payments.id, row.id)).returning().get()
}

interface SubscriptionChange {
  status: SubscriptionStatus
  periodEndsAt?: number
  userId?: string | null
  currency?: string
  cancelledAt?: number
  endedAt?: number
  at: number
}

/** Applies a subscription change, then the refunds and chargebacks of its payments. */
function applySubscriptionChange(tx: Tx, id: string, change: SubscriptionChange) {
  advanceSubscription(tx, id, change)
  applyRevocations(tx, id)
}

/**
 * Inserts or advances a subscription from provider events. Deliveries arrive
 * out of order and more than once, so the newest event decides the status — a
 * renewal paid after a failure was applied revives access — and an event older
 * than the newest applied one (`lastEventAt`) only fills owner details. Here
 * the period only grows; `applyRevocations` may then shorten it.
 */
function advanceSubscription(tx: Tx, id: string, change: SubscriptionChange) {
  const now = Date.now()
  const row = tx.select().from(subscriptions).where(eq(subscriptions.id, id)).get()
  if (!row) {
    tx.insert(subscriptions).values({
      id,
      userId: change.userId ?? null,
      status: change.status,
      currency: change.currency ?? null,
      periodEndsAt: change.periodEndsAt ?? change.at,
      cancelledAt: change.cancelledAt ?? (change.status === 'cancelled' ? change.at : null),
      endedAt: change.status === 'expired' ? change.endedAt ?? change.at : null,
      lastEventAt: change.at,
      createdAt: now,
      updatedAt: now,
    }).run()
    return
  }
  // Deliveries arrive out of order: an event older than the newest applied one
  // may only fill owner details and record that the subscription was cancelled
  // or ended, never roll the status or the period back.
  if (change.at < (row.lastEventAt ?? 0)) {
    tx.update(subscriptions).set({
      userId: row.userId ?? change.userId ?? null,
      cancelledAt: row.cancelledAt ?? (change.cancelledAt ?? (change.status === 'cancelled' ? change.at : null)),
      endedAt: row.endedAt ?? (change.status === 'expired' ? change.endedAt ?? change.at : null),
    }).where(eq(subscriptions.id, id)).run()
    return
  }
  // A newer payment revives access: a failed renewal delivered before the
  // renewal that paid for the next period must not win.
  const current = row.status as SubscriptionStatus
  const status = change.at > (row.lastEventAt ?? 0)
    ? change.status
    // Same provider timestamp: deterministic tie-break by severity.
    : SUBSCRIPTION_RANK[change.status] > SUBSCRIPTION_RANK[current] ? change.status : current
  tx.update(subscriptions).set({
    userId: row.userId ?? change.userId ?? null,
    status,
    currency: row.currency ?? change.currency ?? null,
    periodEndsAt: Math.max(row.periodEndsAt, change.periodEndsAt ?? 0),
    lastEventAt: Math.max(row.lastEventAt ?? 0, change.at),
    cancelledAt: row.cancelledAt ?? (change.cancelledAt ?? (status === 'cancelled' ? change.at : null)),
    endedAt: row.endedAt ?? (status === 'expired' ? change.endedAt ?? change.at : null),
    updatedAt: now,
  }).where(eq(subscriptions.id, id)).run()
}

/**
 * Access of a subscription with a refunded or charged-back payment, derived
 * from the set of its payments and whether it ended, never from delivery order:
 * - a chargeback of any payment revokes the whole subscription;
 * - otherwise access lasts until the latest period end among paid, unrefunded
 *   payments: `active` (renewal grace applies) while the subscription renews,
 *   `cancelled` (no grace) once it was cancelled or ended at the provider;
 * - with no paid payment left the subscription is revoked.
 * Without refunds or chargebacks the provider events alone decide.
 */
/**
 * Period end a paid payment bought, recovered for rows recorded before
 * payments kept `period_ends_at` (databases created by code older than
 * 11d64f9c). The stored webhook payload holds the exact input the old code
 * used, so the value is exact and written back. Without a stored event the
 * time the success was received stands in for the paid time — that can only
 * make the period longer (late delivery), and reconciliation replaces the
 * estimate with the provider's exact dates: renewals through
 * GET /api/v1/renewals, a first payment through its intent once a refund or
 * chargeback arrives. A period is always derivable for rows this code wrote:
 * `last_event_at`/`created_at` are set on every recorded payment.
 */
function recordedPeriodEnd(tx: Tx, row: { id: string; providerPaymentId: string | null; kind: string }): number | null {
  if (!row.providerPaymentId) return null
  const event = tx.select({ payload: billingEvents.payload }).from(billingEvents).where(and(
    inArray(billingEvents.eventType, ['payment.success', 'subscription.recurring.payment.success']),
    sql`json_extract(${billingEvents.payload}, '$.data.object.id') = ${row.providerPaymentId}`,
  )).orderBy(desc(billingEvents.occurredAt)).get()
  if (!event) return null
  const parsed = z.object({
    data: z.object({
      object: z.object({
        processedAt: z.string().optional(),
        createdAt: z.string().optional(),
      }).optional(),
    }).optional(),
  }).safeParse(JSON.parse(event.payload))
  const object = parsed.success ? parsed.data.data?.object : undefined
  // A renewal is charged when the previous period ends; a first payment when it was processed.
  const at = Date.parse((row.kind === 'recurring' ? object?.createdAt : object?.processedAt) ?? object?.createdAt ?? object?.processedAt ?? '')
  return Number.isNaN(at) ? null : addBillingMonth(at)
}

function applyRevocations(tx: Tx, id: string) {
  const rows = tx.select({
    id: payments.id,
    kind: payments.kind,
    providerPaymentId: payments.providerPaymentId,
    status: payments.status,
    periodEndsAt: payments.periodEndsAt,
    lastEventAt: payments.lastEventAt,
    createdAt: payments.createdAt,
  }).from(payments).where(and(
    eq(payments.providerSubscriptionId, id),
    inArray(payments.status, ['succeeded', 'refunded', 'chargeback']),
  )).all()
  if (!rows.some(r => r.status !== 'succeeded')) return
  const row = tx.select().from(subscriptions).where(eq(subscriptions.id, id)).get()
  if (!row) return
  const now = Date.now()
  if (rows.some(r => r.status === 'chargeback')) {
    tx.update(subscriptions).set({ status: 'revoked', endedAt: row.endedAt ?? now, updatedAt: now })
      .where(eq(subscriptions.id, id)).run()
    return
  }
  const paid: number[] = []
  for (const r of rows.filter(r => r.status === 'succeeded')) {
    if (r.periodEndsAt != null) { paid.push(r.periodEndsAt); continue }
    const fromEvent = recordedPeriodEnd(tx, r)
    if (fromEvent != null) {
      paid.push(fromEvent)
      // Exactly what the code that recorded the payment would have stored: keep it.
      tx.update(payments).set({ periodEndsAt: fromEvent, updatedAt: now }).where(eq(payments.id, r.id)).run()
      continue
    }
    paid.push(addBillingMonth(r.lastEventAt ?? r.createdAt))
  }
  const end = paid.length ? Math.max(...paid) : null
  // Cancelled or ended during the latest paid period; a failed renewal before
  // a later paid one does not count.
  const start = end === null ? 0 : new Date(end).setUTCMonth(new Date(end).getUTCMonth() - 1)
  const ended = Math.max(row.cancelledAt ?? 0, row.endedAt ?? 0) >= start
  tx.update(subscriptions).set({
    status: end === null ? 'revoked' : !ended ? 'active' : end > now ? 'cancelled' : 'expired',
    periodEndsAt: end ?? row.periodEndsAt,
    updatedAt: now,
  }).where(eq(subscriptions.id, id)).run()
}

/**
 * First payment of a subscription (payment.success / payment.failed). Returns
 * the provider id of a newly paid payment that has no Daylik owner.
 */
function applyFirstPayment(tx: Tx, object: LavaObject, at: number, succeeded: boolean): string | undefined {
  const previous = tx.select({ status: payments.status }).from(payments)
    .where(eq(payments.providerPaymentId, object.id)).get()?.status
  const payment = recordPayment(tx, {
    providerPaymentId: object.id,
    kind: 'external',
    status: succeeded ? 'succeeded' : 'failed',
    subscriptionId: object.subscriptionId,
    object,
    periodEndsAt: succeeded ? addBillingMonth(object.processedAt ?? at) : undefined,
    at,
  })
  if (!succeeded || !object.subscriptionId) return
  // Bought on the public lava.top page rather than through Daylik: kept for the seller, grants nobody access.
  const ownerless = !payment.userId && previous !== 'succeeded' && payment.status === 'succeeded'
  if (!payment.userId) console.warn(`[billing] payment ${object.id} has no Daylik owner; stored without access`)

  applySubscriptionChange(tx, object.subscriptionId, {
    status: 'active',
    userId: payment.userId,
    currency: object.amount?.currency,
    periodEndsAt: payment.periodEndsAt!,
    at,
  })
  if (payment.userId) {
    // Renewals reported before the first payment get the owner too.
    tx.update(payments).set({ userId: payment.userId })
      .where(and(eq(payments.providerSubscriptionId, object.subscriptionId), isNull(payments.userId))).run()
  }
  return ownerless ? object.id : undefined
}

/**
 * Renewal result: sent once per renewal, after a success or after the last
 * failed attempt. Returns the provider id of a newly paid renewal of a
 * subscription bought outside Daylik.
 */
function applyRenewal(tx: Tx, object: LavaObject, at: number, succeeded: boolean): string | undefined {
  const subscriptionId = object.subscriptionId
  if (!subscriptionId) return
  const owner = tx.select({ userId: subscriptions.userId }).from(subscriptions)
    .where(eq(subscriptions.id, subscriptionId)).get()?.userId ?? null
  const previous = tx.select({ status: payments.status }).from(payments)
    .where(eq(payments.providerPaymentId, object.id)).get()?.status
  const payment = recordPayment(tx, {
    providerPaymentId: object.id,
    kind: 'recurring',
    status: succeeded ? 'succeeded' : 'failed',
    userId: owner,
    subscriptionId,
    object,
    // A renewal is created when the previous period ends.
    periodEndsAt: succeeded ? addBillingMonth(object.createdAt ?? object.processedAt ?? at) : undefined,
    at,
  })

  if (!succeeded) {
    // No retries remain; the grace period exists only for them.
    applySubscriptionChange(tx, subscriptionId, { status: 'expired', endedAt: at, at })
    return
  }
  applySubscriptionChange(tx, subscriptionId, {
    status: 'active',
    currency: object.amount?.currency,
    periodEndsAt: payment.periodEndsAt!,
    at,
  })
  if (payment.userId || previous === 'succeeded' || payment.status !== 'succeeded') return
  // Only once the first payment is known to be ownerless: a Daylik checkout's
  // renewal may arrive before its first payment and must not look ownerless.
  const externalFirst = tx.select({ id: payments.id }).from(payments).where(and(
    eq(payments.providerSubscriptionId, subscriptionId),
    eq(payments.kind, 'external'),
    eq(payments.status, 'succeeded'),
    isNull(payments.userId),
  )).get()
  if (!externalFirst) return
  console.warn(`[billing] renewal ${object.id} has no Daylik owner; stored without access`)
  return object.id
}

/**
 * Subscription object from subscription.* events or GET /api/v2/subscriptions/{id}.
 * `event` forces the state the event announces even if its object lags behind.
 */
function applySubscriptionObject(
  tx: Tx,
  id: string,
  object: LavaObject,
  at: number,
  event?: 'subscription.cancelled' | 'subscription.expired',
) {
  const firstPayment = object.firstPaymentIntentId
    ? tx.select({ userId: payments.userId }).from(payments).where(eq(payments.providerPaymentId, object.firstPaymentIntentId)).get()
    : undefined
  const base = {
    userId: firstPayment?.userId ?? null,
    currency: object.amount?.currency,
    cancelledAt: object.cancelledAt,
    at,
  }
  const cancelled = event === 'subscription.cancelled' || object.cancelledAt != null || object.status === 'CANCELLED'
  if (event === 'subscription.expired' || object.status === 'FAILED' || object.terminatedAt != null
    || (object.status === 'CANCELLED' && (object.accessEndsAt ?? at) <= at)) {
    applySubscriptionChange(tx, id, { ...base, status: 'expired', endedAt: object.terminatedAt ?? object.accessEndsAt ?? at })
    return
  }
  // The documented live cancellation shape is ACTIVE + cancelledAt. Honor a
  // future accessEndsAt even if the provider labels the snapshot CANCELLED.
  if (cancelled) {
    applySubscriptionChange(tx, id, { ...base, status: 'cancelled', periodEndsAt: object.accessEndsAt })
  }
  // Active and renewing: renewals whose webhook never arrived are recorded by
  // reconciliation from GET /api/v1/renewals, with their own period.
}

/**
 * Full refund or chargeback of a payment (paymentIntentId: the first payment
 * or a renewal). An unknown payment is kept, so its success arriving later
 * stays revoked; `applyRevocations` derives the subscription's access.
 */
function revokePayment(tx: Tx, object: LavaObject, status: 'refunded' | 'chargeback', at: number) {
  if (!object.paymentIntentId) return
  const payment = recordPayment(tx, { providerPaymentId: object.paymentIntentId, kind: 'external', status, subscriptionId: object.subscriptionId, at })
  if (payment.providerSubscriptionId) applyRevocations(tx, payment.providerSubscriptionId)
}

/** Applies one event; returns the provider id of a new payment without a Daylik owner. */
function applyEvent(tx: Tx, type: string, object: LavaObject, at: number): string | undefined {
  const offerId = plusSettings().lava.offerId
  // The seller's other lava.top products report to the same webhook.
  if (offerId && object.product?.offer?.id && object.product.offer.id !== offerId) return

  switch (type) {
    case 'payment.success': return applyFirstPayment(tx, object, at, true)
    case 'payment.failed': return applyFirstPayment(tx, object, at, false)
    case 'subscription.recurring.payment.success': return applyRenewal(tx, object, at, true)
    case 'subscription.recurring.payment.failed': applyRenewal(tx, object, at, false); return
    case 'subscription.cancelled':
    case 'subscription.expired':
      applySubscriptionObject(tx, object.id, object, at, type)
      return
    case 'refund.success':
      // A partial refund leaves the subscription in place.
      if (object.type === 'FULL') revokePayment(tx, object, 'refunded', at)
      return
    case 'chargeback.initiated': revokePayment(tx, object, 'chargeback', at); return
    default: // donations and future event types: stored, nothing to apply
  }
}

// ─── Webhook ─────────────────────────────────────────────────────────────────

/**
 * Verifies and applies one webhook v3 delivery. Synchronous, so it answers
 * well within the provider's 10-second limit. A delivery of an event that was
 * already applied changes nothing.
 */
export function processBillingWebhook(raw: Buffer, signature: string | undefined, now = Date.now()): { duplicate: boolean } {
  const secret = plusSettings().lava.webhookSecret
  if (!secret) {
    console.error('[billing] webhook refused: LAVA_WEBHOOK_SECRET is not set')
    throw new BillingRequestError(503, 'billing_unavailable')
  }
  if (raw.length > BILLING_WEBHOOK_MAX_BYTES) throw new BillingRequestError(413, 'billing_invalid_request')
  if (!signature || !verifyLavaSignature(raw, signature, secret, now)) {
    throw new BillingRequestError(401, 'billing_invalid_signature')
  }

  const payload = raw.toString('utf8')
  let parsed
  try {
    parsed = LavaEventSchema.safeParse(JSON.parse(payload))
  }
  catch {
    throw new BillingRequestError(400, 'billing_invalid_request')
  }
  if (!parsed.success) throw new BillingRequestError(400, 'billing_invalid_request')
  const { eventId, eventType, createdAt, data: { object } } = parsed.data

  let result: { duplicate: boolean; ownerless?: string }
  try {
    result = db.transaction((tx) => {
      tx.insert(billingEvents).values({
        eventId,
        eventType,
        providerPaymentId: object.paymentIntentId ?? object.firstPaymentIntentId ?? (eventType.startsWith('payment.') ? object.id : null),
        providerSubscriptionId: object.subscriptionId ?? (eventType.startsWith('subscription.') && !eventType.includes('payment') ? object.id : null),
        occurredAt: createdAt,
        receivedAt: now,
        payload,
      }).onConflictDoNothing().run()
      const stored = tx.select({ processedAt: billingEvents.processedAt }).from(billingEvents)
        .where(eq(billingEvents.eventId, eventId)).get()
      if (stored?.processedAt != null) return { duplicate: true }

      const ownerless = applyEvent(tx, eventType, object, createdAt)
      tx.update(billingEvents).set({ processedAt: now, error: null }).where(eq(billingEvents.eventId, eventId)).run()
      return { duplicate: false, ownerless }
    }, { behavior: 'immediate' })
  }
  catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.error(`[billing] webhook ${eventType} ${eventId} failed:`, message)
    // Kept unprocessed with the error, so the provider's retry applies it again.
    db.insert(billingEvents).values({ eventId, eventType, occurredAt: createdAt, receivedAt: now, payload, error: message })
      .onConflictDoUpdate({ target: billingEvents.eventId, set: { error: message } }).run()
    throw new BillingRequestError(500, 'billing_event_failed')
  }
  // After the commit and without waiting: the provider gets its answer whatever the push service does.
  if (result.ownerless) {
    const sending = notifyOwnerlessPayment(result.ownerless)
    pendingNotifications.add(sending)
    void sending.finally(() => pendingNotifications.delete(sending))
  }
  return { duplicate: result.duplicate }
}

const pendingNotifications = new Set<Promise<void>>()

/** Resolves once every notification started so far has been sent or has failed. */
export async function billingNotificationsSettled(): Promise<void> {
  await Promise.all(pendingNotifications)
}

/**
 * Tells the service owner (PLUS_OWNER_USER_ID) by web push that a payment has
 * no Daylik owner. Says nothing about the buyer: no email or other personal data.
 */
async function notifyOwnerlessPayment(providerPaymentId: string) {
  try {
    const ownerId = plusSettings().ownerUserId
    const recipients = ownerId && isPushConfigured()
      ? db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, ownerId)).all()
      : []
    if (!recipients.length) return
    const payment = db.select({ amountMinor: payments.amountMinor, currency: payments.currency }).from(payments)
      .where(eq(payments.providerPaymentId, providerPaymentId)).get()
    const amount = payment?.amountMinor != null && payment.currency
      ? ` ${(payment.amountMinor / 100).toFixed(2)} ${payment.currency}`
      : ''
    const payload = {
      title: 'Daylik+: оплата без владельца',
      body: `Платёж${amount} ${providerPaymentId} оплачен не через Daylik; доступ не выдан.`,
      tag: `billing-ownerless-${providerPaymentId}`,
      url: '/',
    }
    for (const recipient of recipients) await sendPush(recipient, payload)
  }
  catch (err) {
    console.warn('[billing] ownerless payment notification failed:', err instanceof Error ? err.message : String(err))
  }
}

// ─── Cancel ──────────────────────────────────────────────────────────────────

function accessEnd(id: string): number {
  const row = db.select().from(subscriptions).where(eq(subscriptions.id, id)).get()!
  if (row.status === 'cancelled') return row.periodEndsAt
  if (row.status === 'active') return row.periodEndsAt + PLUS_LIMITS.renewalGraceMs
  return row.endedAt ?? row.updatedAt
}

/** Stops renewal of the user's subscription; access lasts until the end of the paid period. */
export async function cancelBillingSubscription(userId: string): Promise<BillingCancelResponse> {
  // Not tied to PLUS_ENABLED: subscribers must be able to stop renewals even if Plus is switched off.
  if (!plusSettings().lava.apiKey) throw new BillingRequestError(503, 'billing_unavailable', { reason: 'billing_not_configured' })
  const subscription = db.transaction(tx => renewingSubscription(tx, userId, Date.now()))
  if (!subscription) throw new BillingRequestError(404, 'billing_subscription_not_found')

  try {
    await cancelLavaSubscription(subscription.id)
  }
  catch (err) {
    // 400: already cancelled or no longer active at the provider; take its state from there.
    if (!(err instanceof LavaResponseError && err.status === 400)) {
      console.error('[billing] cancel failed:', err instanceof Error ? err.message : err)
      throw new BillingRequestError(502, 'billing_provider_error')
    }
    let object: LavaObject
    try {
      object = await getLavaSubscription(subscription.id)
    }
    catch (fetchErr) {
      console.error('[billing] cancel check failed:', fetchErr instanceof Error ? fetchErr.message : fetchErr)
      throw new BillingRequestError(502, 'billing_provider_error')
    }
    if (object.status === 'ACTIVE' && !object.cancelledAt) throw new BillingRequestError(502, 'billing_provider_error')
    db.transaction(tx => applySubscriptionObject(tx, subscription.id, object, Date.now()), { behavior: 'immediate' })
    return { accessEndsAt: new Date(accessEnd(subscription.id)).toISOString() }
  }

  const now = Date.now()
  db.transaction(tx => applySubscriptionChange(tx, subscription.id, { status: 'cancelled', cancelledAt: now, at: now }), { behavior: 'immediate' })
  return { accessEndsAt: new Date(accessEnd(subscription.id)).toISOString() }
}

// ─── Reconciliation ──────────────────────────────────────────────────────────

// An invoice can be paid up to a day after checkout, and a renewal is charged
// before the subscription ends. Two weeks covers that plus the provider's
// ~3 days of retries and multiple missed daily runs.
const RECONCILE_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000

async function reconcileFirstPayment(id: string, providerId: string, now: number) {
  const intent = await getLavaPaymentIntent(providerId)
  if (intent.id !== providerId) throw new Error('Unexpected payment intent ID')
  if (intent.status !== 'COMPLETED' || !intent.subscriptionId) return

  const subscription = await getLavaSubscription(intent.subscriptionId)
  if (subscription.id !== intent.subscriptionId || subscription.firstPaymentIntentId !== providerId) {
    throw new Error('Subscription does not match the first payment')
  }
  const paidAt = intent.processedAt ?? subscription.createdAt
  if (paidAt == null) throw new Error('Completed payment has no confirmed payment date')

  db.transaction((tx) => {
    // A webhook can settle or revoke the invoice while the provider calls are in
    // flight. A refund or chargeback that arrived before payment.success did
    // leaves the row neither pending nor expired — the payment itself is still
    // worth recording, the revocation then applies by itself.
    const unapplied = tx.select({ id: payments.id }).from(payments).where(and(
      eq(payments.id, id), isNotNull(payments.userId),
      inArray(payments.status, ['pending', 'expired', 'refunded', 'chargeback']),
    )).get()
    if (!unapplied) return
    applyFirstPayment(tx, { ...intent, processedAt: paidAt }, paidAt, true)
    applySubscriptionObject(tx, subscription.id, subscription, now)
  }, { behavior: 'immediate' })
}

/**
 * Compares every subscription that still grants or may grant access with
 * lava.top. Catches events whose webhook retries ran out (about three days):
 * paid renewals are recorded with their period, then the subscription state.
 * A subscription revoked by refunds, or ended within the lookback, is
 * included too: a renewal whose webhook was lost may still pay for a period
 * after a refund of an earlier one. One with a chargeback is final.
 */
export async function reconcileSubscriptions(now = Date.now()): Promise<{ checked: number; failed: number }> {
  if (!plusSettings().lava.apiKey) return { checked: 0, failed: 0 }
  db.transaction(tx => expireStaleCheckouts(tx, now), { behavior: 'immediate' })

  const chargedBack = db.select({ id: payments.providerSubscriptionId }).from(payments)
    .where(and(eq(payments.status, 'chargeback'), isNotNull(payments.providerSubscriptionId)))
  const open = db.select({ id: subscriptions.id }).from(subscriptions).where(or(
    inArray(subscriptions.status, ['active', 'cancelled']),
    and(
      notInArray(subscriptions.id, chargedBack),
      or(isNull(subscriptions.endedAt), gte(subscriptions.endedAt, now - RECONCILE_LOOKBACK_MS)),
    ),
    // Revoked by refunds, so never ended by the provider: a lost renewal may
    // still pay for a period after the refund, but once nothing has touched
    // the row for two weeks reconciliation stops re-reading it.
    and(eq(subscriptions.status, 'revoked'), isNull(subscriptions.endedAt),
      gte(subscriptions.updatedAt, now - RECONCILE_LOOKBACK_MS)),
  )).all()
  let failed = 0
  for (const { id } of open) {
    try {
      const renewals = await listLavaRenewals(id)
      const object = await getLavaSubscription(id)
      db.transaction((tx) => {
        for (const renewal of renewals) {
          const known = tx.select({ status: payments.status, periodEndsAt: payments.periodEndsAt }).from(payments)
            .where(eq(payments.providerPaymentId, renewal.id)).get()
          const paidAt = renewal.processedAt ?? renewal.createdAt
          // Rows without a recorded period are applied again: it backfills the
          // exact one for rows recorded before payments kept it, and upgrades a
          // refund that arrived before its renewal. Other known payments keep
          // their state.
          if (paidAt != null && (!known || known.periodEndsAt == null)) {
            applyRenewal(tx, { ...renewal, subscriptionId: renewal.subscriptionId ?? id }, paidAt, true)
          }
          // A refund or chargeback names the paid charge attempt; a renewal paid
          // on a later attempt is known by its first attempt's id only.
          for (const attempt of renewal.attempts?.data ?? []) {
            if (attempt.id === renewal.id) continue
            const orphan = tx.select().from(payments).where(and(
              eq(payments.providerPaymentId, attempt.id),
              inArray(payments.status, ['refunded', 'chargeback']),
            )).get()
            if (!orphan) continue
            tx.delete(payments).where(eq(payments.id, orphan.id)).run()
            recordPayment(tx, { providerPaymentId: renewal.id, kind: 'recurring', status: orphan.status as PaymentStatus, subscriptionId: id, at: orphan.lastEventAt ?? Date.now() })
            applyRevocations(tx, id)
          }
        }
        applySubscriptionObject(tx, id, object, Date.now())
      }, { behavior: 'immediate' })
    }
    catch (err) {
      failed++
      console.error(`[billing] reconcile ${id} failed:`, err instanceof Error ? err.message : err)
    }
  }
  // Checkouts whose success or a revocation arrived but was never applied:
  // pending/expired invoices, and rows a refund or chargeback reached before
  // payment.success did — then the row is neither pending nor expired and the
  // payment id is the only link to its subscription.
  const unapplied = db.select({ id: payments.id, providerId: payments.providerPaymentId }).from(payments)
    .where(and(
      eq(payments.kind, 'checkout'),
      inArray(payments.status, ['pending', 'expired', 'refunded', 'chargeback']),
      isNotNull(payments.providerPaymentId),
      isNotNull(payments.userId),
      isNull(payments.providerSubscriptionId),
      or(
        gte(payments.createdAt, now - RECONCILE_LOOKBACK_MS),
        // A revocation may reach an old checkout; its arrival time is recent.
        and(inArray(payments.status, ['refunded', 'chargeback']),
          gte(payments.lastEventAt, now - RECONCILE_LOOKBACK_MS)),
      ),
    )).all()
  for (const { id, providerId } of unapplied) {
    try {
      await reconcileFirstPayment(id, providerId!, now)
    }
    catch (err) {
      failed++
      console.error(`[billing] reconcile payment ${providerId} failed:`, err instanceof Error ? err.message : err)
    }
  }
  return { checked: open.length + unapplied.length, failed }
}
