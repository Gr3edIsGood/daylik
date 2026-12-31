import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PLUS_LIMITS } from '../shared/plus'
import type { FakeLava } from '../scripts/fake-lava.mjs'
import { signLavaWebhook, startFakeLava } from '../scripts/fake-lava.mjs'
import type * as Billing from '../server/utils/billing'
import type * as Entitlements from '../server/utils/entitlements'

// Access after full refunds and chargebacks follows from the set of facts, not
// from the order webhooks arrive in or whether reconciliation found them. The
// facts are produced by the fake lava.top; events go straight to
// processBillingWebhook, signed, as the webhook route hands them over
// (billing.test.ts covers the route). The expected access is computed here from
// the facts alone. server/db opens <cwd>/.data/daylik.db on import, so server
// modules load after the chdir into the temporary directory.

const originalCwd = process.cwd()
const workDir = mkdtempSync(join(tmpdir(), 'daylik-billing-revocations-'))
const DAY = 24 * 60 * 60 * 1000
const GRACE = PLUS_LIMITS.renewalGraceMs
const API_KEY = 'test-api-key'
const SECRET = 'whsec_test_secret'
const SETTINGS: Record<string, string> = {
  PLUS_ENABLED: 'true',
  LAVA_API_KEY: API_KEY,
  LAVA_WEBHOOK_SECRET: SECRET,
  LAVA_OFFER_ID: randomUUID(),
  PLUS_SELLER_NAME: 'Seller',
  PLUS_SELLER_INN: '000000000000',
  PLUS_SUPPORT_CONTACT: 'support@example.com',
}

const at = (iso: string) => Date.parse(iso)
const NAMES = ['january', 'february', 'march'] as const
type Name = typeof NAMES[number]
/** When each payment was charged; each pays for a month from then. */
const PAID: Record<Name, number> = { january: at('2027-01-03T00:00:00Z'), february: at('2027-02-03T00:00:00Z'), march: at('2027-03-03T00:00:00Z') }
const ENDS: Record<Name, number> = { january: PAID.february, february: PAID.march, march: at('2027-04-03T00:00:00Z') }

type Event = { eventId: string; eventType: string; createdAt: string; data: { object: Record<string, any> } }

const NONE = { state: 'expired', allowed: false, accessEndsAt: null, periodEndsAt: null }
const active = (end: number) => ({ state: 'active', allowed: true, periodEndsAt: end, accessEndsAt: end + GRACE })
const cancelled = (end: number) => ({ state: 'cancelled', allowed: true, periodEndsAt: end, accessEndsAt: end })

let raw: Database.Database
let ent: typeof Entitlements
let billing: typeof Billing
let fake: FakeLava

beforeAll(async () => {
  mkdirSync(join(workDir, '.data'))
  process.chdir(workDir)
  ent = await import('../server/utils/entitlements')
  billing = await import('../server/utils/billing')
  // No webhook URL: the tests deliver every event themselves.
  fake = await startFakeLava({ apiKey: API_KEY, webhookSecret: SECRET })
  raw = new Database(join(workDir, '.data', 'daylik.db'))
})

afterAll(async () => {
  await fake.close()
  raw.close()
  process.chdir(originalCwd)
})

beforeEach(() => {
  Object.assign(process.env, SETTINGS, { LAVA_API_BASE: fake.url })
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  // Reconciliation checks every open subscription: each test sees only its own.
  raw.exec(`DELETE FROM payments; DELETE FROM subscriptions; DELETE FROM billing_events`)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const name of [...Object.keys(SETTINGS), 'LAVA_API_BASE']) delete process.env[name]
})

function deliver(event: Event) {
  const body = JSON.stringify(event)
  billing.processBillingWebhook(Buffer.from(body), signLavaWebhook(body, [SECRET]))
}

const reconcile = async () => expect((await billing.reconcileSubscriptions()).failed).toBe(0)
const paymentStatus = (providerId: string) =>
  raw.prepare(`SELECT status FROM payments WHERE provider_payment_id = ?`).pluck().get(providerId) as string | undefined

/**
 * A Daylik user's subscription charged on January 3rd, February 3rd and March
 * 3rd at the fake, nothing delivered yet. `attempts`: the charge attempt that
 * paid each renewal.
 */
async function paidThreeMonths(attempts: Partial<Record<Name, number>> = {}) {
  vi.setSystemTime(PAID.january)
  const user = randomUUID()
  raw.prepare(`INSERT INTO users (id, username, password_hash, created_at, trial_started_at) VALUES (?, ?, 'x', '2026-01-01T00:00:00Z', ?)`)
    .run(user, user, PAID.january - 60 * DAY)
  await billing.createCheckout(user, { email: 'buyer@example.com', currency: 'RUB' }, { origin: null, language: 'ru' })
  const checkout = raw.prepare(`SELECT * FROM payments WHERE user_id = ?`).get(user) as Record<string, unknown>
  const intentId = checkout.provider_payment_id as string
  const [january] = await fake.pay(intentId, { deliver: false }) as Event[]
  const subscriptionId = fake.intents.get(intentId).subscriptionId as string
  vi.setSystemTime(PAID.february)
  const [february] = await fake.renew(subscriptionId, { deliver: false, attempt: attempts.february }) as Event[]
  vi.setSystemTime(PAID.march)
  const [march] = await fake.renew(subscriptionId, { deliver: false, attempt: attempts.march }) as Event[]
  const ids: Record<Name, string> = { january: intentId, february: february!.data.object.id, march: march!.data.object.id }
  return { user, subscriptionId, ids, checkout, paid: { january: january!, february: february!, march: march! } }
}

describe('a full refund of an earlier payment when the subscription ends', () => {
  const refundedAt = at('2027-03-10T00:00:00Z')

  // lava.top may end a subscription on a refund (subscription.expired), or it
  // was cancelled or ended for another reason; January's refund still leaves March.
  it.each([
    ['subscription.expired', 'before'],
    ['subscription.expired', 'after'],
    ['subscription.cancelled', 'before'],
    ['subscription.cancelled', 'after'],
    ['a reconciled snapshot with terminatedAt', 'before'],
    ['a reconciled snapshot with terminatedAt', 'after'],
  ] as const)('keeps March until April 3rd without renewal grace: %s %s the refund', async (ending, order) => {
    const { user, subscriptionId, ids, paid } = await paidThreeMonths()
    NAMES.forEach(name => deliver(paid[name]))
    vi.setSystemTime(refundedAt)
    const refund = await fake.refund(ids.january, { deliver: false }) as Event[]
    const ended = ending === 'subscription.cancelled'
      ? await fake.cancel(subscriptionId, { deliver: false }) as Event[]
      : await fake.expire(subscriptionId, { deliver: false }) as Event[]
    const end = async () => ending === 'a reconciled snapshot with terminatedAt' ? reconcile() : ended.forEach(deliver)

    vi.setSystemTime(at('2027-03-15T00:00:00Z'))
    if (order === 'before') await end()
    refund.forEach(deliver)
    if (order === 'after') await end()

    expect(paymentStatus(ids.january)).toBe('refunded')
    expect(ent.getAccess(user)).toMatchObject(cancelled(ENDS.march))
    expect(ent.getAccess(user, ENDS.march - 1).allowed).toBe(true)
    expect(ent.getAccess(user, ENDS.march + 1).allowed).toBe(false)
    await reconcile()
    expect(ent.getAccess(user)).toMatchObject(cancelled(ENDS.march))
  })
})

describe('a chargeback', () => {
  // January charged back on February 12th; lava.top may or may not end the subscription then.
  it.each([
    ['before', true], ['after', true], ['before', false], ['after', false],
  ] as const)('of January closes the March paid later, delivered %s it (subscription ended: %s)', async (order, endsSubscription) => {
    const { user, ids, paid } = await paidThreeMonths()
    vi.setSystemTime(at('2027-02-12T00:00:00Z'))
    const [chargeback, expired] = await fake.chargeback(ids.january, { deliver: false }) as Event[]
    const revocation = endsSubscription ? [chargeback!, expired!] : [chargeback!]

    vi.setSystemTime(at('2027-03-15T00:00:00Z'))
    deliver(paid.january)
    deliver(paid.february)
    if (order === 'before') revocation.forEach(deliver)
    deliver(paid.march)
    if (order === 'after') revocation.forEach(deliver)

    expect(ent.getAccess(user)).toMatchObject(NONE)
    await reconcile()
    expect(ent.getAccess(user)).toMatchObject(NONE)

    // A subscription bought afterwards gives access.
    await billing.createCheckout(user, { email: 'buyer@example.com', currency: 'RUB' }, { origin: null, language: 'ru' })
    const intentId = raw.prepare(`SELECT provider_payment_id FROM payments WHERE user_id = ? AND status = 'pending'`).pluck().get(user) as string
    ;(await fake.pay(intentId, { deliver: false }) as Event[]).forEach(deliver)
    expect(ent.getAccess(user)).toMatchObject(active(at('2027-04-15T00:00:00Z')))
  })
})

describe('reconciliation after a refund', () => {
  it('restores February and March whose webhooks were lost after a refund of the only known payment', async () => {
    const { user, ids, paid } = await paidThreeMonths()
    vi.setSystemTime(at('2027-03-10T00:00:00Z'))
    deliver(paid.january)
    ;(await fake.refund(ids.january, { deliver: false }) as Event[]).forEach(deliver)
    expect(ent.getAccess(user)).toMatchObject(NONE)

    await reconcile()
    expect(ent.getAccess(user)).toMatchObject(active(ENDS.march))
    expect(paymentStatus(ids.february)).toBe('succeeded')
    expect(paymentStatus(ids.march)).toBe('succeeded')
  })

  it.each(['delivered', 'lost'] as const)(
    'a full refund of March found by reconciliation ends March; the provider\'s subscription.expired %s',
    async (expiry) => {
      const { user, ids, paid } = await paidThreeMonths()
      deliver(paid.january)
      deliver(paid.february)
      vi.setSystemTime(at('2027-03-05T00:00:00Z'))
      await reconcile()
      expect(ent.getAccess(user)).toMatchObject(active(ENDS.march))

      vi.setSystemTime(at('2027-03-10T00:00:00Z'))
      const [refund, expired] = await fake.refund(ids.march, { deliver: false }) as Event[]
      expect(expired!.eventType).toBe('subscription.expired')
      deliver(refund!)
      if (expiry === 'delivered') deliver(expired!)
      expect(paymentStatus(ids.march)).toBe('refunded')
      expect(ent.getAccess(user)).toMatchObject(NONE)
      await reconcile()
      expect(ent.getAccess(user)).toMatchObject(NONE)
    },
  )

  it('a full refund of March delivered before reconciliation found its lost renewal ends March', async () => {
    const { user, ids, paid } = await paidThreeMonths()
    deliver(paid.january)
    deliver(paid.february)
    vi.setSystemTime(at('2027-03-10T00:00:00Z'))
    ;(await fake.refund(ids.march, { deliver: false }) as Event[]).forEach(deliver)

    await reconcile()
    expect(raw.prepare(`SELECT kind, status, period_ends_at FROM payments WHERE provider_payment_id = ?`).get(ids.march))
      .toEqual({ kind: 'recurring', status: 'refunded', period_ends_at: ENDS.march })
    expect(ent.getAccess(user)).toMatchObject(NONE)
  })

  it.each(['refund', 'chargeback'] as const)('links a %s of a renewal paid on its second attempt to that renewal', async (kind) => {
    const { user, ids, paid } = await paidThreeMonths({ march: 2 })
    NAMES.forEach(name => deliver(paid[name]))
    vi.setSystemTime(at('2027-03-10T00:00:00Z'))
    const [revocation, ...rest] = await fake[kind](ids.march, { deliver: false }) as Event[]
    // The refund names the paid charge attempt, which the renewal event never shows.
    const secondAttempt = fake.attempts.get(ids.march)![1]!
    expect(revocation!.data.object.paymentIntentId).toBe(secondAttempt)
    deliver(revocation!)
    rest.forEach(deliver)

    await reconcile()
    expect(paymentStatus(ids.march)).toBe(kind === 'refund' ? 'refunded' : 'chargeback')
    expect(paymentStatus(secondAttempt)).toBeUndefined()
    expect(ent.getAccess(user)).toMatchObject(NONE)
  })
})

describe('any delivery order of the facts', () => {
  const now = at('2027-03-04T12:00:00Z') // February's period is over, but within the renewal grace
  const refundSets: Name[][] = [[], ['january'], ['february'], ['march'], ['january', 'february'], ['january', 'march'], ['february', 'march']]
  const chargebacks = [null, 'january', 'march'] as const
  const endings = ['none', 'cancelled', 'expired'] as const
  type Ending = typeof endings[number]

  /**
   * Access from the known facts: the owner's rules, independent of the billing
   * code. `endKnown`: whether the provider's subscription events are known.
   */
  function expectedAccess(refunded: Name[], chargeback: Name | null, ending: Ending, endKnown: boolean) {
    if (chargeback) return NONE
    if (!endKnown) ending = 'none'
    if (!refunded.length) return ending === 'expired' ? NONE : ending === 'cancelled' ? cancelled(ENDS.march) : active(ENDS.march)
    const left = NAMES.filter(name => !refunded.includes(name))
    if (!left.length) return NONE
    const end = Math.max(...left.map(name => ENDS[name]))
    // The provider ends a subscription whose latest payment is refunded.
    const ended = ending !== 'none' || (endKnown && refunded.includes('march'))
    if (ended) return end > now ? cancelled(end) : NONE
    return end + GRACE > now ? active(end) : NONE
  }

  function random(seed: number) {
    return () => {
      seed = (seed + 0x6D2B79F5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }
  const permutations = <T,>(list: readonly T[]): T[][] =>
    list.length <= 1 ? [list.slice()] : list.flatMap((item, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map(rest => [item, ...rest]))
  /** Every order of up to 4 events; otherwise chronological, reversed and 6 seeded shuffles. */
  function orders<T>(list: T[], seed: number): T[][] {
    if (list.length <= 4) return permutations(list)
    const next = random(seed)
    const shuffles = Array.from({ length: 6 }, () => {
      const order = list.slice()
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1))
        ;[order[i], order[j]] = [order[j]!, order[i]!]
      }
      return order
    })
    return [list, list.slice().reverse(), ...shuffles]
  }

  const cases = refundSets.flatMap(refunded => chargebacks.flatMap(chargeback => endings.map(ending =>
    [refunded.length ? refunded.join(' + ') : 'nothing', chargeback ?? 'nothing', ending, refunded, chargeback, ending] as const)))

  it.each(cases)('refunded %s, charged back %s, ended %s', async (_, __, ___, refunded, chargeback, ending) => {
    const { user, subscriptionId, ids, paid, checkout } = await paidThreeMonths()
    // The facts happen in this order on March 4th; deliveries come in any order.
    const events: Event[] = [paid.january, paid.february, paid.march]
    let hour = 0
    const step = () => vi.setSystemTime(at('2027-03-04T00:00:00Z') + hour++ * 3_600_000)
    for (const name of refunded) {
      step()
      events.push(...await fake.refund(ids[name], { deliver: false }) as Event[])
    }
    if (chargeback) {
      step()
      events.push(...await fake.chargeback(ids[chargeback], { deliver: false }) as Event[])
    }
    const state = fake.subscriptions.get(subscriptionId)
    step()
    if (ending === 'cancelled' && state.status === 'ACTIVE' && !state.cancelledAt) events.push(...await fake.cancel(subscriptionId, { deliver: false }) as Event[])
    if (ending === 'expired' && !state.terminatedAt) events.push(...await fake.expire(subscriptionId, { deliver: false }) as Event[])
    vi.setSystemTime(now)

    const name = (event: Event) => event.eventType === 'payment.success' ? 'january'
      : event.eventType === 'subscription.recurring.payment.success' ? NAMES.find(n => ids[n] === event.data.object.id)!
        : event.eventType === 'refund.success' ? `refund ${NAMES.find(n => event.data.object.paymentIntentId === ids[n])}`
          : event.eventType === 'chargeback.initiated' ? `chargeback ${chargeback}` : event.eventType
    const variants = [
      { label: '', delivered: events, lost: false, endKnown: true },
      // Lost for good: renewals and subscription events, which reconciliation finds.
      { label: ', renewals and subscription events lost, then reconciled', delivered: events.filter(event => !event.eventType.startsWith('subscription.')), lost: true, endKnown: true },
      // The provider's cancellation or expiry not delivered yet, and no reconciliation.
      { label: ', subscription events not delivered yet', delivered: events.filter(event => !['subscription.cancelled', 'subscription.expired'].includes(event.eventType)), lost: false, endKnown: false },
    ]
    const seed = refunded.length * 97 + chargebacks.indexOf(chargeback) * 13 + endings.indexOf(ending)
    for (const { label: variant, delivered, lost, endKnown } of variants) {
      const expected = expectedAccess(refunded, chargeback, ending, endKnown)
      for (const [i, order] of orders(delivered, seed).entries()) {
        const label = `${order.map(name).join(' → ')}${variant}`
        raw.exec(`DELETE FROM payments; DELETE FROM subscriptions; DELETE FROM billing_events`)
        raw.prepare(`INSERT INTO payments (${Object.keys(checkout).join(', ')}) VALUES (${Object.keys(checkout).map(() => '?').join(', ')})`)
          .run(...Object.values(checkout))

        order.forEach(deliver)
        if (lost) await reconcile()
        expect(ent.getAccess(user), label).toMatchObject(expected)
        if (i > 0) continue
        // Repeated deliveries change nothing, and neither does another reconciliation.
        order.slice().reverse().forEach(deliver)
        if (endKnown) await reconcile()
        expect(ent.getAccess(user), `${label}, then repeated`).toMatchObject(expected)
      }
    }
  }, 60_000)
})

describe('a database recorded before payments kept their period', () => {
  const refundedAt = at('2027-03-10T00:00:00Z')

  /**
   * A subscription paid like the code before 11d64f9c recorded it: no payment
   * keeps its period, and the subscription's own period was grown by the
   * latest renewal. The webhook payloads stay, as the old code stored them.
   */
  async function legacyThreeMonths() {
    const state = await paidThreeMonths()
    NAMES.forEach(name => deliver(state.paid[name]))
    raw.exec(`UPDATE payments SET period_ends_at = NULL`)
    raw.prepare(`UPDATE subscriptions SET period_ends_at = ?`).run(ENDS.march)
    return state
  }

  it.each(['before', 'after'] as const)(
    'keeps March until April 3rd after a refund of January: subscription.expired %s the refund', async (order) => {
      const { user, subscriptionId, ids } = await legacyThreeMonths()
      vi.setSystemTime(refundedAt)
      const refund = await fake.refund(ids.january, { deliver: false }) as Event[]
      const [expired] = await fake.expire(subscriptionId, { deliver: false }) as Event[]

      if (order === 'before') refund.forEach(deliver)
      deliver(expired!)
      if (order === 'after') refund.forEach(deliver)

      expect(paymentStatus(ids.january)).toBe('refunded')
      expect(ent.getAccess(user)).toMatchObject(cancelled(ENDS.march))
      expect(ent.getAccess(user, ENDS.march - 1).allowed).toBe(true)
      expect(ent.getAccess(user, ENDS.march + 1).allowed).toBe(false)
      await reconcile()
      expect(ent.getAccess(user)).toMatchObject(cancelled(ENDS.march))
    },
  )

  it('keeps March until April 3rd after a refund of January and a reconciled snapshot with terminatedAt', async () => {
    const { user, subscriptionId, ids } = await legacyThreeMonths()
    vi.setSystemTime(refundedAt)
    ;(await fake.refund(ids.january, { deliver: false }) as Event[]).forEach(deliver)
    await fake.expire(subscriptionId, { deliver: false }) // provider state only, its event is lost
    vi.setSystemTime(at('2027-03-15T00:00:00Z'))

    await reconcile()
    expect(ent.getAccess(user)).toMatchObject(cancelled(ENDS.march))
    // Reconciliation backfills the exact periods of the payments that still
    // pay; a refunded payment's period is never needed for access.
    expect(raw.prepare(`SELECT period_ends_at FROM payments WHERE provider_payment_id = ?`).pluck().get(ids.march)).toBe(ENDS.march)
    await reconcile()
    expect(ent.getAccess(user)).toMatchObject(cancelled(ENDS.march))
  })

  it('a refund of the last paid period closes the access', async () => {
    const { user, ids } = await legacyThreeMonths()
    vi.setSystemTime(refundedAt)
    // Only the refund: the provider's subscription.expired that lava.top sends
    // along with it must not close the access in its place.
    const [refund] = await fake.refund(ids.march, { deliver: false }) as Event[]
    deliver(refund!)

    expect(paymentStatus(ids.march)).toBe('refunded')
    expect(ent.getAccess(user)).toMatchObject(NONE)
    await reconcile()
    expect(ent.getAccess(user)).toMatchObject(NONE)
  })

  it('derives the periods from the success times when no webhook payload is stored', async () => {
    const { user, subscriptionId, ids, paid } = await paidThreeMonths()
    // Each success delivered at its own time: it stands in for the paid time.
    NAMES.forEach(name => { vi.setSystemTime(PAID[name]); deliver(paid[name]) })
    raw.exec(`UPDATE payments SET period_ends_at = NULL`)
    raw.prepare(`UPDATE subscriptions SET period_ends_at = ?`).run(ENDS.march)
    raw.exec(`DELETE FROM billing_events`)

    vi.setSystemTime(refundedAt)
    ;(await fake.refund(ids.january, { deliver: false }) as Event[]).forEach(deliver)
    const [expired] = await fake.expire(subscriptionId, { deliver: false }) as Event[]
    deliver(expired!)

    expect(ent.getAccess(user)).toMatchObject(cancelled(ENDS.march))
    // An estimate is not recorded as if the period were known.
    expect(raw.prepare(`SELECT count(*) FROM payments WHERE period_ends_at IS NOT NULL`).pluck().get()).toBe(0)
  })
})

describe('a first payment whose success was lost', () => {
  const refundedAt = at('2027-03-10T00:00:00Z')

  /**
   * A Daylik checkout whose payment.success webhook was lost for good: the
   * checkout row holds the only local trace of the first payment, and the
   * February and March renewals arrive without an owner.
   */
  async function lostFirstPayment() {
    vi.setSystemTime(PAID.january)
    const user = randomUUID()
    raw.prepare(`INSERT INTO users (id, username, password_hash, created_at, trial_started_at) VALUES (?, ?, 'x', '2026-01-01T00:00:00Z', ?)`)
      .run(user, user, PAID.january - 60 * DAY)
    await billing.createCheckout(user, { email: 'buyer@example.com', currency: 'RUB' }, { origin: null, language: 'ru' })
    const checkout = raw.prepare(`SELECT * FROM payments WHERE user_id = ?`).get(user) as Record<string, unknown>
    const intentId = checkout.provider_payment_id as string
    await fake.pay(intentId, { deliver: false }) // the success event is lost, never delivered
    const subscriptionId = fake.intents.get(intentId).subscriptionId as string
    vi.setSystemTime(PAID.february)
    const [february] = await fake.renew(subscriptionId, { deliver: false }) as Event[]
    vi.setSystemTime(PAID.march)
    const [march] = await fake.renew(subscriptionId, { deliver: false }) as Event[]
    const ids = { january: intentId, february: february!.data.object.id, march: march!.data.object.id }
    return { user, subscriptionId, ids, paid: { february: february!, march: march! } }
  }

  it.each(['before', 'after'] as const)(
    'a refund of January leaves March paid once reconciliation records the first payment: refund %s the renewals', async (order) => {
      const { user, subscriptionId, ids, paid } = await lostFirstPayment()
      vi.setSystemTime(refundedAt)
      const refund = await fake.refund(ids.january, { deliver: false }) as Event[]
      if (order === 'before') refund.forEach(deliver)
      vi.setSystemTime(PAID.february); deliver(paid.february)
      vi.setSystemTime(PAID.march); deliver(paid.march)
      if (order === 'after') refund.forEach(deliver)

      // Nothing owns the subscription before the first payment is recorded.
      expect(ent.getAccess(user)).toMatchObject(NONE)
      await reconcile()
      expect(ent.getAccess(user)).toMatchObject(active(ENDS.march))
      expect(raw.prepare(`SELECT status, period_ends_at, provider_subscription_id FROM payments WHERE provider_payment_id = ?`).get(ids.january))
        .toEqual({ status: 'refunded', period_ends_at: ENDS.january, provider_subscription_id: subscriptionId })
      expect(raw.prepare(`SELECT count(*) FROM payments WHERE user_id = ?`).pluck().get(user)).toBe(3)
      expect(raw.prepare(`SELECT user_id, status FROM subscriptions WHERE id = ?`).get(subscriptionId))
        .toEqual({ user_id: user, status: 'active' })
    },
  )

  it.each(['before', 'after'] as const)(
    'a refund of January plus the provider ending the subscription keeps March: subscription.expired %s the refund', async (order) => {
      const { user, subscriptionId, ids, paid } = await lostFirstPayment()
      vi.setSystemTime(refundedAt)
      const refund = await fake.refund(ids.january, { deliver: false }) as Event[]
      const [expired] = await fake.expire(subscriptionId, { deliver: false }) as Event[]
      if (order === 'before') refund.forEach(deliver)
      vi.setSystemTime(at('2027-03-11T00:00:00Z')); deliver(expired!)
      vi.setSystemTime(PAID.february); deliver(paid.february)
      vi.setSystemTime(PAID.march); deliver(paid.march)
      if (order === 'after') refund.forEach(deliver)

      await reconcile()
      expect(ent.getAccess(user)).toMatchObject(cancelled(ENDS.march))
      expect(ent.getAccess(user, ENDS.march + 1).allowed).toBe(false)
      expect(paymentStatus(ids.january)).toBe('refunded')
    },
  )

  it.each(['before', 'after'] as const)(
    'a chargeback of January closes the whole subscription: subscription.cancelled %s the renewals', async (order) => {
      const { user, subscriptionId, ids, paid } = await lostFirstPayment()
      // The cancellation is created while the subscription is still active at
      // the provider; the chargeback event then follows on its own.
      const [cancelledEvent] = await fake.cancel(subscriptionId, { deliver: false }) as Event[]
      const [chargeback] = await fake.chargeback(ids.january, { deliver: false }) as Event[]
      if (order === 'before') {
        deliver(chargeback!)
        vi.setSystemTime(PAID.february); deliver(paid.february)
        vi.setSystemTime(PAID.march); deliver(paid.march)
        vi.setSystemTime(at('2027-03-11T00:00:00Z')); deliver(cancelledEvent!)
      }
      else {
        vi.setSystemTime(PAID.february); deliver(paid.february)
        vi.setSystemTime(PAID.march); deliver(paid.march)
        vi.setSystemTime(at('2027-03-11T00:00:00Z')); deliver(cancelledEvent!)
        deliver(chargeback!)
      }

      await reconcile()
      expect(ent.getAccess(user)).toMatchObject(NONE)
      expect(ent.getAccess(user, ENDS.march - 1).allowed).toBe(false)
      expect(paymentStatus(ids.january)).toBe('chargeback')
      expect(raw.prepare(`SELECT status FROM subscriptions WHERE id = ?`).pluck().get(subscriptionId)).toBe('revoked')
    },
  )
})
