import { and, eq, gt, isNull, lte, or } from 'drizzle-orm'
import { db } from '../db/index'
import { aiUsage, subscriptions, users } from '../db/schema'
import {
  PLUS_LIMITS,
  type PlusPublicResponse,
  type PlusState,
  type PlusStatusResponse,
  type SubscriptionStatus,
} from '../../shared/plus'

/**
 * The single place that decides Daylik+ access and the assistant limit.
 * Settings are read from the environment on every call, like the model
 * settings in assistantModel.ts.
 */

/**
 * A reserved slot normally becomes `used` or is released within one model call
 * (45 s timeout, one retry). A reservation older than this was left by a
 * crashed process and no longer counts.
 */
export const RESERVATION_TTL_MS = 5 * 60 * 1000

const env = (name: string): string | null => process.env[name]?.trim() || null

export function isPlusEnabled(): boolean {
  return ['true', '1'].includes(process.env.PLUS_ENABLED?.trim().toLowerCase() ?? '')
}

/** Server-only settings. Contains secrets: never return it from an API. */
export function plusSettings() {
  return {
    lava: {
      apiKey:        env('LAVA_API_KEY'),
      webhookSecret: env('LAVA_WEBHOOK_SECRET'),
      offerId:       env('LAVA_OFFER_ID'),
      apiBase:       env('LAVA_API_BASE') ?? 'https://gate.lava.top',
    },
    backupStorage: {
      endpoint:        env('BACKUP_S3_ENDPOINT'),
      region:          env('BACKUP_S3_REGION'),
      bucket:          env('BACKUP_S3_BUCKET'),
      accessKeyId:     env('BACKUP_S3_ACCESS_KEY_ID'),
      secretAccessKey: env('BACKUP_S3_SECRET_ACCESS_KEY'),
    },
    seller: { name: env('PLUS_SELLER_NAME'), inn: env('PLUS_SELLER_INN') },
    supportContact: env('PLUS_SUPPORT_CONTACT'),
  }
}

/** Invoices may be created only with provider keys, seller details and a support contact. */
export function isBillingAvailable(): boolean {
  const s = plusSettings()
  return isPlusEnabled()
    && !!(s.lava.apiKey && s.lava.webhookSecret && s.lava.offerId)
    && !!(s.seller.name && s.seller.inn && s.supportContact)
}

/** Backups need external storage; without it they are off rather than kept on the server disk. */
export function isBackupStorageConfigured(): boolean {
  const { region, bucket, accessKeyId, secretAccessKey } = plusSettings().backupStorage
  return !!(region && bucket && accessKeyId && secretAccessKey)
}

export function plusPublicInfo(): PlusPublicResponse {
  const s = plusSettings()
  return { enabled: isPlusEnabled(), seller: s.seller, supportContact: s.supportContact }
}

// ─── Access ──────────────────────────────────────────────────────────────────

export interface AccessInput {
  trialStartedAt: number | null
  subscriptions: Array<{ status: string; periodEndsAt: number }>
}

export interface Access {
  state: PlusState
  /** May use Plus now; true for `trial_available` because the first turn starts the trial. */
  allowed: boolean
  accessEndsAt: number | null
  periodEndsAt: number | null
}

/** Last moment a subscription grants access, or null if it grants none. */
function subscriptionAccessEnd(status: string, periodEndsAt: number): number | null {
  switch (status as SubscriptionStatus) {
    // Room for the provider's retries of a failed renewal.
    case 'active': return periodEndsAt + PLUS_LIMITS.renewalGraceMs
    case 'cancelled': return periodEndsAt
    default: return null   // expired; revoked by a full refund or chargeback
  }
}

export function resolveAccess(input: AccessInput, now: number): Access {
  let best: { state: 'active' | 'cancelled'; end: number; period: number } | null = null
  for (const sub of input.subscriptions) {
    const end = subscriptionAccessEnd(sub.status, sub.periodEndsAt)
    if (end !== null && end > now && (!best || end > best.end)) {
      best = { state: sub.status as 'active' | 'cancelled', end, period: sub.periodEndsAt }
    }
  }
  if (best) return { state: best.state, allowed: true, accessEndsAt: best.end, periodEndsAt: best.period }

  if (input.trialStartedAt === null) return { state: 'trial_available', allowed: true, accessEndsAt: null, periodEndsAt: null }
  const trialEnd = input.trialStartedAt + PLUS_LIMITS.trialMs
  if (trialEnd > now) return { state: 'trial', allowed: true, accessEndsAt: trialEnd, periodEndsAt: null }
  return { state: 'expired', allowed: false, accessEndsAt: null, periodEndsAt: null }
}

export function getAccess(userId: string, now = Date.now()): Access {
  const user = db.select({ trialStartedAt: users.trialStartedAt }).from(users).where(eq(users.id, userId)).get()
  const subs = db.select({ status: subscriptions.status, periodEndsAt: subscriptions.periodEndsAt })
    .from(subscriptions).where(eq(subscriptions.userId, userId)).all()
  return resolveAccess({ trialStartedAt: user?.trialStartedAt ?? null, subscriptions: subs }, now)
}

// ─── Assistant limit ─────────────────────────────────────────────────────────

export interface UsageSnapshot {
  remaining: number
  /**
   * When the oldest used turn leaves the window. Live reservations reduce
   * `remaining` but do not stretch this; when no turn is used it is null.
   */
  resetAt: number | null
}

export function getUsage(userId: string, now = Date.now()): UsageSnapshot {
  // Occupied slots: used turns inside the window and reservations within the TTL.
  const rows = db.select({ status: aiUsage.status, createdAt: aiUsage.createdAt })
    .from(aiUsage)
    .where(and(
      eq(aiUsage.userId, userId),
      or(
        and(eq(aiUsage.status, 'used'), gt(aiUsage.createdAt, now - PLUS_LIMITS.assistantWindowMs)),
        and(eq(aiUsage.status, 'reserved'), gt(aiUsage.createdAt, now - RESERVATION_TTL_MS)),
      ),
    ))
    .all()
  const oldestUsed = rows.reduce((min, r) => r.status === 'used' ? Math.min(min, r.createdAt) : min, Infinity)
  return {
    remaining: Math.max(0, PLUS_LIMITS.assistantTurns - rows.length),
    resetAt: oldestUsed === Infinity ? null : oldestUsed + PLUS_LIMITS.assistantWindowMs,
  }
}

/** Raised before the model is called; the API maps it to an HTTP error. */
export class PlusAccessError extends Error {
  constructor(
    readonly statusCode: 402 | 429,
    message: 'plus_required' | 'plus_limit',
    readonly data?: { resetAt: string },
  ) {
    super(message)
  }
}

/**
 * Runs one paid assistant turn under Plus rules. With Plus disabled `run` is
 * called unconditionally and nothing is recorded.
 *
 * The slot is reserved in an IMMEDIATE transaction, so concurrent requests,
 * including from other processes, cannot both take the last slot. A failed
 * `run` releases the slot and does not start the trial; a success marks the
 * slot used and starts the trial once.
 */
export async function runPlusAssistantTurn<T>(userId: string, run: () => Promise<T>): Promise<T> {
  if (!isPlusEnabled()) return run()

  const reservationId = db.transaction((tx) => {
    const now = Date.now()
    if (!getAccess(userId, now).allowed) throw new PlusAccessError(402, 'plus_required')

    tx.delete(aiUsage).where(and(
      eq(aiUsage.userId, userId),
      or(
        lte(aiUsage.createdAt, now - PLUS_LIMITS.assistantWindowMs),
        and(eq(aiUsage.status, 'reserved'), lte(aiUsage.createdAt, now - RESERVATION_TTL_MS)),
      ),
    )).run()

    const usage = getUsage(userId, now)
    if (usage.remaining <= 0) {
      // With no used turns the limit can still be full of live reservations; then there is no reset time.
      const data = usage.resetAt === null ? undefined : { resetAt: new Date(usage.resetAt).toISOString() }
      throw new PlusAccessError(429, 'plus_limit', data)
    }
    return tx.insert(aiUsage).values({ userId, status: 'reserved', createdAt: now })
      .returning({ id: aiUsage.id }).get().id
  }, { behavior: 'immediate' })

  let result: T
  try {
    result = await run()
  }
  catch (err) {
    db.delete(aiUsage).where(eq(aiUsage.id, reservationId)).run()
    throw err
  }

  db.transaction((tx) => {
    // The slot keeps counting from when it was reserved.
    tx.update(aiUsage).set({ status: 'used' }).where(eq(aiUsage.id, reservationId)).run()
    tx.update(users).set({ trialStartedAt: Date.now() })
      .where(and(eq(users.id, userId), isNull(users.trialStartedAt))).run()
  }, { behavior: 'immediate' })
  return result
}

export function getPlusStatus(userId: string, now = Date.now()): PlusStatusResponse {
  const enabled = isPlusEnabled()
  const access = getAccess(userId, now)
  const usage = enabled ? getUsage(userId, now) : null
  const iso = (ms: number | null) => ms === null ? null : new Date(ms).toISOString()
  return {
    enabled,
    state: access.state,
    accessEndsAt: iso(access.accessEndsAt),
    periodEndsAt: iso(access.periodEndsAt),
    remaining: usage?.remaining ?? null,
    resetAt: iso(usage?.resetAt ?? null),
    billingAvailable: isBillingAvailable(),
    backupsAvailable: enabled && isBackupStorageConfigured(),
  }
}
