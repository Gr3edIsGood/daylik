import Database from 'better-sqlite3'
import { createServer, request as httpRequest } from 'node:http'
import https from 'node:https'
import { createDecipheriv, createECDH, hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage, Server } from 'node:http'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateVAPIDKeys } from 'web-push'
import { PLUS_LIMITS } from '../shared/plus'
import type { FakeLava } from '../scripts/fake-lava.mjs'
import { signLavaWebhook, startFakeLava } from '../scripts/fake-lava.mjs'
import type * as Billing from '../server/utils/billing'
import type * as Entitlements from '../server/utils/entitlements'
// requestBody examples of the webhook v3 route in lava.top's OpenAPI 1.24.0
// (https://gate.lava.top/docs/documentation.yaml), converted to JSON as is.
import lavaExamples from './fixtures/lava-webhook-v3-examples.json'

// The billing API runs on a real h3 server and talks over HTTP to the fake
// lava.top, which signs and delivers webhooks back to it. server/db opens
// <cwd>/.data/daylik.db on import, and the API handlers import it, so every
// server module is loaded below, after the chdir into the temporary directory;
// static imports of them would open the wrong database.

const originalCwd = process.cwd()
const workDir = mkdtempSync(join(tmpdir(), 'daylik-billing-'))
// h3 is a dependency of nuxt, not of the project; load the copy the app uses.
const h3 = createRequire(createRequire(import.meta.url).resolve('nuxt/package.json'))('h3')

const DAY = 24 * 60 * 60 * 1000
const API_KEY = 'test-api-key'
const SECRET = 'whsec_test_secret'
const OFFER_ID = randomUUID()
const SETTINGS: Record<string, string> = {
  PLUS_ENABLED: 'true',
  LAVA_API_KEY: API_KEY,
  LAVA_WEBHOOK_SECRET: SECRET,
  LAVA_OFFER_ID: OFFER_ID,
  PLUS_SELLER_NAME: 'Seller',
  PLUS_SELLER_INN: '000000000000',
  PLUS_SUPPORT_CONTACT: 'support@example.com',
}

let raw: Database.Database
let ent: typeof Entitlements
let billing: typeof Billing
let appServer: Server
let appUrl: string
let fake: FakeLava

type Row = Record<string, unknown>
const userPayments = (userId: string) => raw.prepare(`SELECT * FROM payments WHERE user_id = ? ORDER BY created_at`).all(userId) as Row[]
const paymentByProvider = (id: string) => raw.prepare(`SELECT * FROM payments WHERE provider_payment_id = ?`).get(id) as Row | undefined
const subscription = (id: string) => raw.prepare(`SELECT * FROM subscriptions WHERE id = ?`).get(id) as Row | undefined
const invoiceCalls = () => fake.calls.filter(call => call.path === '/api/v3/invoice').length

/** A user whose trial is long over, so access comes only from a subscription. */
function addUser(): string {
  const id = randomUUID()
  raw.prepare(`INSERT INTO users (id, username, password_hash, created_at, trial_started_at) VALUES (?, ?, 'x', '2026-01-01T00:00:00Z', ?)`)
    .run(id, id, Date.now() - 60 * DAY)
  return id
}

async function api(path: string, user: string | null, body?: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${appUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(user && { 'x-test-user': user }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, json: (await response.json()) as Row }
}

const checkout = (user: string, body: unknown = { email: 'buyer@example.com', currency: 'RUB' }, headers?: Record<string, string>) =>
  api('/api/billing/checkout', user, body, headers)

/** Checkout through the API, then the buyer pays; returns the ids involved. */
async function paidUser(deliver = true) {
  const user = addUser()
  expect((await checkout(user)).status).toBe(200)
  const intentId = userPayments(user)[0]!.provider_payment_id as string
  const events = await fake.pay(intentId, { deliver })
  const subscriptionId = fake.intents.get(intentId).subscriptionId as string
  return { user, intentId, subscriptionId, events }
}

const deliver = async (events: Array<{ eventId: string }>) => {
  const results = []
  for (const event of events) results.push(await fake.deliver(event))
  return results
}

beforeAll(async () => {
  mkdirSync(join(workDir, '.data'))
  process.chdir(workDir)
  ent = await import('../server/utils/entitlements')
  billing = await import('../server/utils/billing')

  for (const name of ['defineEventHandler', 'readBody', 'readRawBody', 'getHeader', 'createError'] as const) vi.stubGlobal(name, h3[name])
  vi.stubGlobal('requireUserId', async (event: unknown) => {
    const id = h3.getHeader(event, 'x-test-user')
    if (!id) throw h3.createError({ statusCode: 401, statusMessage: 'Not authenticated' })
    return id
  })
  for (const name of ['createCheckout', 'cancelBillingSubscription', 'processBillingWebhook', 'BillingRequestError', 'BILLING_WEBHOOK_MAX_BYTES'] as const) {
    vi.stubGlobal(name, billing[name])
  }

  const app = h3.createApp({
    // Deterministic JSON error bodies for the assertions below.
    onError: (error, event) => {
      const code = error as { statusCode?: number; message?: string; data?: unknown }
      h3.setResponseStatus(event, code.statusCode ?? 500)
      event.node.res.setHeader('Content-Type', 'application/json')
      event.node.res.end(JSON.stringify({ statusCode: code.statusCode ?? 500, message: code.message, data: code.data }))
    },
  })

  const router = h3.createRouter()
  router.post('/api/billing/checkout', (await import('../server/api/billing/checkout.post')).default)
  router.post('/api/billing/cancel', (await import('../server/api/billing/cancel.post')).default)
  router.post('/api/billing/webhook', (await import('../server/api/billing/webhook.post')).default)
  app.use(router)
  appServer = createServer(h3.toNodeListener(app))
  const listening = Promise.withResolvers<void>()
  appServer.listen(0, '127.0.0.1', listening.resolve)
  await listening.promise
  appUrl = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}`

  fake = await startFakeLava({ apiKey: API_KEY, webhookSecret: SECRET, webhookUrl: `${appUrl}/api/billing/webhook` })
  raw = new Database(join(workDir, '.data', 'daylik.db'))
})

afterAll(async () => {
  vi.unstubAllGlobals()
  await fake.close()
  const closed = Promise.withResolvers<void>()
  appServer.close(() => closed.resolve())
  await closed.promise
  raw.close()
  process.chdir(originalCwd)
})

beforeEach(() => {
  Object.assign(process.env, SETTINGS, { LAVA_API_BASE: fake.url })
  Object.assign(fake, { autoDeliver: true, invoiceDelayMs: 0, invoiceFailStatus: null })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const name of [...Object.keys(SETTINGS), 'LAVA_API_BASE']) delete process.env[name]
})

describe('checkout', () => {
  it('creates an invoice and links its payment id to the user before returning the link', async () => {
    const user = addUser()
    const res = await checkout(user, { email: 'buyer@example.com', currency: 'RUB' }, { origin: 'https://daylik.example' })

    expect(res.status).toBe(200)
    const [row] = userPayments(user)
    expect(row).toMatchObject({ kind: 'checkout', status: 'pending', currency: 'RUB', amount_minor: 29900, buyer_email: 'buyer@example.com' })
    expect(res.json).toEqual({ paymentId: row!.id, paymentUrl: `${fake.url}/pay/${row!.provider_payment_id}` })
    expect(row!.expires_at as number - Date.now()).toBeGreaterThan(DAY - 60_000)

    const invoice = fake.calls.findLast(call => call.path === '/api/v3/invoice')!.body
    expect(invoice).toMatchObject({
      email: 'buyer@example.com',
      offerId: OFFER_ID,
      currency: 'RUB',
      periodicity: 'MONTHLY',
      successful_return_url: 'https://daylik.example/?plus=success',
    })
  })

  it.each(['127.0.0.1', 'localhost'])('returns to an HTTP origin with the fake at %s', async (host) => {
    const base = new URL(fake.url)
    base.hostname = host
    process.env.LAVA_API_BASE = base.href
    const response = await checkout(addUser(), undefined, { origin: appUrl })
    expect(response.status).toBe(200)

    const back = await fetch(response.json.paymentUrl as string, {
      method: 'POST',
      body: new URLSearchParams({ result: 'success' }),
      redirect: 'manual',
    })

    expect(back.status).toBe(303)
    expect(back.headers.get('location')).toBe(`${appUrl}/?plus=success&status=success`)
  })

  it.each(['https://gate.lava.top', 'http://localhost.example'])(
    'only sends HTTPS return URLs to the non-loopback provider at %s',
    async (base) => {
      process.env.LAVA_API_BASE = base
      const invoiceBodies: Record<string, unknown>[] = []
      const realFetch = globalThis.fetch
      vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
        if (input !== `${base}/api/v3/invoice`) return realFetch(input, init)
        invoiceBodies.push(JSON.parse(String(init?.body)))
        return Promise.resolve(Response.json({ id: randomUUID(), paymentUrl: `${fake.url}/pay/test` }))
      })

      const users = [addUser(), addUser()] as const
      expect((await checkout(users[0], undefined, { origin: appUrl })).status).toBe(200)
      expect((await checkout(users[1], undefined, { origin: 'https://daylik.example' })).status).toBe(200)

      expect(invoiceBodies).toHaveLength(2)
      for (const name of ['successful_return_url', 'failure_return_url', 'cancel_return_url']) {
        expect(invoiceBodies[0]).not.toHaveProperty(name)
      }
      expect(invoiceBodies[1]).toMatchObject({
        successful_return_url: 'https://daylik.example/?plus=success',
        failure_return_url: 'https://daylik.example/?plus=failure',
        cancel_return_url: 'https://daylik.example/?plus=cancel',
      })
      // These invoices exist only in the stub above; the fake would answer 404 to their reconciliation.
      raw.prepare(`DELETE FROM payments WHERE user_id IN (?, ?)`).run(...users)
    },
  )

  it('does not create an invoice without lava.top keys, offer, seller details or support contact', async () => {
    const user = addUser()
    const before = invoiceCalls()
    for (const name of Object.keys(SETTINGS).filter(name => name !== 'PLUS_ENABLED')) {
      delete process.env[name]
      const res = await checkout(user)
      expect(res.status, name).toBe(503)
      expect(res.json, name).toMatchObject({ message: 'billing_unavailable', data: { reason: 'billing_not_configured' } })
      process.env[name] = SETTINGS[name]
    }
    delete process.env.PLUS_ENABLED
    expect((await checkout(user)).json).toMatchObject({ message: 'billing_unavailable', data: { reason: 'plus_disabled' } })

    expect(invoiceCalls()).toBe(before)
    expect(userPayments(user)).toEqual([])
  })

  it('rejects a bad request and an anonymous one', async () => {
    const user = addUser()
    expect((await checkout(user, { email: 'not-an-email', currency: 'RUB' })).json).toMatchObject({ statusCode: 400, message: 'billing_invalid_request' })
    expect((await checkout(user, { email: 'a@example.com', currency: 'EUR' })).status).toBe(400)
    expect((await api('/api/billing/checkout', null, { email: 'a@example.com', currency: 'RUB' })).status).toBe(401)
  })

  it('creates one invoice for two quick clicks', async () => {
    const user = addUser()
    const before = invoiceCalls()
    fake.invoiceDelayMs = 200

    const results = await Promise.all([checkout(user), checkout(user)])

    expect(results.map(r => r.status).sort()).toEqual([200, 409])
    expect(results.find(r => r.status === 409)!.json.message).toBe('billing_checkout_pending')
    expect(invoiceCalls()).toBe(before + 1)
    expect(userPayments(user)).toHaveLength(1)
  })

  it('refuses a second invoice while a subscription renews', async () => {
    const { user } = await paidUser()
    const before = invoiceCalls()

    const res = await checkout(user)

    expect(res).toMatchObject({ status: 409, json: { message: 'billing_subscription_active' } })
    expect(invoiceCalls()).toBe(before)
  })

  it('replaces an expired unpaid invoice and still credits a late payment of it to its owner', async () => {
    const user = addUser()
    expect((await checkout(user, { email: 'buyer@example.com', currency: 'USD' })).status).toBe(200)
    const [first] = userPayments(user)
    expect(first!.expires_at as number - Date.now()).toBeLessThanOrEqual(15 * 60 * 1000)
    expect((await checkout(user)).json.message).toBe('billing_checkout_pending')

    // The link has run out.
    raw.prepare(`UPDATE payments SET expires_at = ? WHERE id = ?`).run(Date.now() - 1, first!.id)
    expect((await checkout(user)).status).toBe(200)
    expect(userPayments(user).map(r => r.status)).toEqual(['expired', 'pending'])

    // The buyer pays the old link anyway.
    await fake.pay(first!.provider_payment_id as string)
    expect(paymentByProvider(first!.provider_payment_id as string)).toMatchObject({ status: 'succeeded', user_id: user })
    expect(ent.getAccess(user)).toMatchObject({ state: 'active', allowed: true })
  })

  it.each(['ACTIVE', 'CANCELLED'] as const)(
    'refuses a new invoice until a cancelled paid period ends (provider status %s)',
    async (status) => {
      const { user, subscriptionId } = await paidUser()
      await fake.cancel(subscriptionId, { status })
      const accessEndsAt = subscription(subscriptionId)!.period_ends_at as number
      const before = invoiceCalls()

      expect(await checkout(user)).toMatchObject({ status: 409, json: { message: 'billing_subscription_active' } })
      expect(invoiceCalls()).toBe(before)

      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(accessEndsAt + 1)
        expect((await checkout(user)).status).toBe(200)
      }
      finally {
        vi.useRealTimers()
      }
      expect(invoiceCalls()).toBe(before + 1)
    },
  )

  it.each(['refund', 'chargeback'] as const)('allows a new purchase right after a %s', async (kind) => {
    const { user, intentId } = await paidUser()
    await fake[kind](intentId)

    expect(ent.getAccess(user).allowed).toBe(false)
    expect((await checkout(user)).status).toBe(200)
  })

  it('lets the user retry after the provider request fails', async () => {
    const user = addUser()
    fake.invoiceFailStatus = 500
    expect((await checkout(user)).json).toMatchObject({ statusCode: 502, message: 'billing_provider_error' })
    expect(userPayments(user).map(r => r.status)).toEqual(['failed'])

    fake.invoiceFailStatus = null
    expect((await checkout(user)).status).toBe(200)
  })

  it('lets the user retry after a process died before getting the link', async () => {
    const user = addUser()
    // Reservation left by a request that never got an answer from the provider.
    const now = Date.now()
    raw.prepare(`INSERT INTO payments (id, user_id, kind, status, currency, expires_at, created_at, updated_at) VALUES (?, ?, 'checkout', 'pending', 'RUB', ?, ?, ?)`)
      .run(randomUUID(), user, now + 60_000, now, now)
    expect((await checkout(user)).json.message).toBe('billing_checkout_pending')

    raw.prepare(`UPDATE payments SET expires_at = ? WHERE user_id = ?`).run(Date.now() - 1, user)
    expect((await checkout(user)).status).toBe(200)
    expect(userPayments(user).map(r => r.status)).toEqual(['expired', 'pending'])
  })

  it('grants nothing when the buyer returns to the site with status=success', async () => {
    fake.autoDeliver = false
    const user = addUser()
    const { json } = await checkout(user, undefined, { origin: 'https://daylik.example' })

    const back = await fetch(json.paymentUrl as string, { method: 'POST', body: new URLSearchParams({ result: 'success' }), redirect: 'manual' })
    expect(back.status).toBe(303)
    expect(back.headers.get('location')).toBe('https://daylik.example/?plus=success&status=success')

    expect(ent.getPlusStatus(user)).toMatchObject({ state: 'expired', accessEndsAt: null })
    expect(userPayments(user)[0]!.status).toBe('pending')

    // Access comes from the signed webhook.
    await deliver(fake.events.slice(-1))
    expect(ent.getPlusStatus(user).state).toBe('active')
  })
})

describe('webhook signature', () => {
  const event = () => fake.event('payment.failed', { id: randomUUID() })
  const stored = (eventId: string) => raw.prepare(`SELECT * FROM billing_events WHERE event_id = ?`).get(eventId)
  const now = () => Math.floor(Date.now() / 1000)

  it('rejects a wrong secret, a missing header and a changed body', async () => {
    const e1 = event()
    expect((await fake.deliver(e1, { secrets: ['whsec_other'] })).status).toBe(401)
    expect((await fake.deliver(e1, { signature: '' })).status).toBe(401)
    const body = JSON.stringify(e1)
    const tampered = body.replace('payment.failed', 'payment.success')
    expect((await fake.deliver(e1, { raw: tampered, signature: signLavaWebhook(body, [SECRET]) })).status).toBe(401)
    expect(stored(e1.eventId)).toBeUndefined()
  })

  it('rejects a signature older or newer than 5 minutes', async () => {
    const e1 = event()
    expect((await fake.deliver(e1, { timestamp: now() - 301 })).status).toBe(401)
    expect((await fake.deliver(e1, { timestamp: now() + 301 })).status).toBe(401)
    expect(stored(e1.eventId)).toBeUndefined()
    expect((await fake.deliver(e1, { timestamp: now() - 290 })).status).toBe(200)
  })

  it('accepts any of several v1 values while a secret is being replaced', async () => {
    expect((await fake.deliver(event(), { secrets: ['whsec_old', SECRET] })).status).toBe(200)
  })

  it('rejects a signed body that is not a v3 event', async () => {
    const e1 = event()
    const rawBody = JSON.stringify({ ...e1, version: 2 })
    expect((await fake.deliver(e1, { raw: rawBody })).status).toBe(400)
    expect((await fake.deliver(e1, { raw: '{"version":' })).status).toBe(400)
  })
})

describe('webhook events', () => {
  it('applies a repeated delivery once', async () => {
    const { subscriptionId, events } = await paidUser()
    const period = subscription(subscriptionId)!.period_ends_at

    const [again] = await deliver(events)
    expect(again!.status).toBe(200)
    expect(JSON.parse(again!.body)).toEqual({ ok: true, duplicate: true })
    expect(subscription(subscriptionId)!.period_ends_at).toBe(period)

    const renewal = await fake.renew(subscriptionId, { deliver: false })
    await deliver([...renewal, ...renewal, ...renewal])
    const renewed = subscription(subscriptionId)!.period_ends_at as number
    expect(renewed).toBe(billing.addBillingMonth(Date.parse(renewal[0]!.data.object.createdAt)))
    expect(renewed).toBeGreaterThan(period as number)
    expect(raw.prepare(`SELECT count(*) AS n FROM payments WHERE provider_subscription_id = ? AND kind = 'recurring'`).get(subscriptionId)).toEqual({ n: 1 })
  })

  it.each(['ACTIVE', 'CANCELLED'] as const)(
    'keeps paid access until accessEndsAt after subscription.cancelled with status %s',
    async (status) => {
      const { user, subscriptionId } = await paidUser()
      const [event] = await fake.cancel(subscriptionId, { status })
      const accessEndsAt = Date.parse(event!.data.object.accessEndsAt)

      expect(event!.data.object.status).toBe(status)
      expect(ent.getAccess(user)).toMatchObject({ state: 'cancelled', allowed: true, accessEndsAt })
      expect(ent.getAccess(user, accessEndsAt - 1).allowed).toBe(true)
      expect(ent.getAccess(user, accessEndsAt + 1)).toMatchObject({ state: 'expired', allowed: false })
    },
  )

  it.each(['refund', 'chargeback'] as const)('still revokes a cancelled CANCELLED-status period at once on a %s', async (kind) => {
    const { user, intentId, subscriptionId } = await paidUser()
    await fake.cancel(subscriptionId, { status: 'CANCELLED' })
    expect(ent.getAccess(user).allowed).toBe(true)

    await fake[kind](intentId)

    expect(subscription(subscriptionId)!.status).toBe('revoked')
    expect(ent.getAccess(user).allowed).toBe(false)
  })

  it('ends access when a CANCELLED snapshot says access has already ended', async () => {
    const { user, subscriptionId } = await paidUser()
    const ended = Date.now() - 1000
    await fake.deliver(fake.event('subscription.cancelled', {
      id: subscriptionId, status: 'CANCELLED', cancelledAt: new Date(ended).toISOString(), accessEndsAt: new Date(ended).toISOString(),
    }))

    expect(subscription(subscriptionId)!.status).toBe('expired')
    expect(ent.getAccess(user).allowed).toBe(false)
  })

  it('keeps a cancellation that arrives before the payment it follows', async () => {
    const { user, subscriptionId, events: paid } = await paidUser(false)
    const cancelled = await fake.cancel(subscriptionId, { deliver: false })
    const accessEndsAt = Date.parse(cancelled[0]!.data.object.accessEndsAt)

    await deliver([...cancelled, ...paid])

    expect(subscription(subscriptionId)).toMatchObject({ status: 'cancelled', user_id: user, period_ends_at: accessEndsAt })
    expect(ent.getAccess(user, accessEndsAt - 1)).toMatchObject({ state: 'cancelled', allowed: true })
    expect(ent.getAccess(user, accessEndsAt + 1).allowed).toBe(false)
  })

  it('does not revive an expired subscription with older events', async () => {
    const { user, subscriptionId, events: paid } = await paidUser(false)
    const cancelled = await fake.cancel(subscriptionId, { deliver: false })
    const expired = await fake.expire(subscriptionId, { deliver: false })

    await deliver([...expired, ...cancelled, ...paid])

    expect(subscription(subscriptionId)!.status).toBe('expired')
    expect(ent.getAccess(user).allowed).toBe(false)
  })

  it('gives access until the end of the period plus the renewal grace', async () => {
    const { user, subscriptionId } = await paidUser()
    const period = subscription(subscriptionId)!.period_ends_at as number

    expect(ent.getAccess(user, period + PLUS_LIMITS.renewalGraceMs - 1).allowed).toBe(true)
    expect(ent.getAccess(user, period + PLUS_LIMITS.renewalGraceMs + 1).allowed).toBe(false)
  })

  it('ends access after a failed renewal, even if an older renewal arrives later', async () => {
    const { user, subscriptionId } = await paidUser()
    const late = await fake.renew(subscriptionId, { deliver: false })
    const period = subscription(subscriptionId)!.period_ends_at as number
    // Within the grace period while the provider retries the charge.
    expect(ent.getAccess(user, period + DAY).allowed).toBe(true)

    await fake.renew(subscriptionId, { fail: true })
    expect(subscription(subscriptionId)!.status).toBe('expired')
    expect(ent.getAccess(user).allowed).toBe(false)

    await deliver(late)
    expect(subscription(subscriptionId)!.status).toBe('expired')
    expect(ent.getAccess(user).allowed).toBe(false)
  })

  it.each(['success first', 'failure first'] as const)(
    'keeps the paid March period with renewal deliveries in order: %s',
    async (order) => {
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(new Date('2027-03-15T12:00:00Z'))
        const { user, intentId, subscriptionId } = await paidUser(false)
        const january = '2027-01-01T00:00:00Z'
        const march = '2027-03-01T00:00:00Z'
        const april = Date.parse('2027-04-01T00:00:00Z')
        const initial = fake.event('payment.success', {
          id: intentId, subscriptionId, processedAt: january,
        }, Date.parse(january))
        const success = fake.event('subscription.recurring.payment.success', {
          id: randomUUID(), subscriptionId, createdAt: march, processedAt: march,
        }, Date.parse(march))
        const failure = fake.event('subscription.recurring.payment.failed', {
          id: randomUUID(), subscriptionId, createdAt: '2027-02-01T00:00:00Z',
          processedAt: '2027-02-02T00:00:00Z',
        }, Date.parse('2027-02-02T00:00:00Z'))

        const renewals = order === 'success first' ? [success, failure] : [failure, success]
        expect((await deliver([initial, ...renewals])).map(result => result.status)).toEqual([200, 200, 200])

        expect(ent.getAccess(user)).toMatchObject({ state: 'active', allowed: true, periodEndsAt: april })
        expect(ent.getAccess(user, april - 1).allowed).toBe(true)
        expect(paymentByProvider(failure.data.object.id)).toMatchObject({ status: 'failed', user_id: user })
      }
      finally {
        vi.useRealTimers()
      }
    },
  )

  it('revokes access on a full refund but not on a partial one', async () => {
    const partial = await paidUser()
    await fake.refund(partial.intentId, { partial: true })
    expect(ent.getAccess(partial.user)).toMatchObject({ state: 'active', allowed: true })

    const full = await paidUser()
    await fake.refund(full.intentId)
    expect(paymentByProvider(full.intentId)!.status).toBe('refunded')
    expect(subscription(full.subscriptionId)!.status).toBe('revoked')
    expect(ent.getAccess(full.user).allowed).toBe(false)
  })

  describe('full refund of January with March paid', () => {
    const january = Date.parse('2027-01-01T00:00:00Z')
    const march = Date.parse('2027-03-01T00:00:00Z')
    const april = Date.parse('2027-04-01T00:00:00Z')
    const grace = PLUS_LIMITS.renewalGraceMs

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2027-03-15T12:00:00Z'))
    })
    afterEach(() => vi.useRealTimers())

    /**
     * January's first payment, March's renewal and full refunds of either,
     * built but not delivered. `linked`: the refunds name the subscription.
     */
    async function setup(januaryRefundedAt = Date.parse('2027-03-10T00:00:00Z'), linked = false) {
      const { user, intentId, subscriptionId } = await paidUser(false)
      const renewalId = randomUUID()
      const link = linked ? { subscriptionId } : {}
      const paidJanuary = () => fake.event('payment.success', {
        id: intentId, subscriptionId, processedAt: new Date(january).toISOString(),
      }, january)
      const events = {
        january: paidJanuary(),
        march: fake.event('subscription.recurring.payment.success', {
          id: renewalId, subscriptionId, createdAt: new Date(march).toISOString(),
        }, march),
        refundJanuary: fake.event('refund.success', { id: randomUUID(), paymentIntentId: intentId, type: 'FULL', ...link }, januaryRefundedAt),
        refundMarch: fake.event('refund.success', {
          id: randomUUID(), paymentIntentId: renewalId, type: 'FULL', ...link,
        }, Date.parse('2027-03-12T00:00:00Z')),
      }
      const run = async (order: ReadonlyArray<keyof typeof events>) =>
        expect((await deliver(order.map(name => events[name]))).map(result => result.status)).toEqual(order.map(() => 200))
      return { user, intentId, subscriptionId, renewalId, events, run, paidJanuary }
    }

    async function expectMarchKept(user: string, intentId: string, subscriptionId: string) {
      expect(paymentByProvider(intentId)!.status).toBe('refunded')
      expect(subscription(subscriptionId)!.status).toBe('active')
      expect(ent.getAccess(user)).toMatchObject({ state: 'active', allowed: true, periodEndsAt: april, accessEndsAt: april + grace })
      expect(ent.getAccess(user, april + grace - 1).allowed).toBe(true)
      expect(ent.getAccess(user, april + grace + 1).allowed).toBe(false)
      await expect(ent.runPlusAssistantTurn(user, async () => 'answer')).resolves.toBe('answer')
    }

    const orders = [
      ['january', 'march', 'refundJanuary'],
      ['january', 'refundJanuary', 'march'],
      ['march', 'january', 'refundJanuary'],
      ['march', 'refundJanuary', 'january'],
      ['refundJanuary', 'january', 'march'],
      ['refundJanuary', 'march', 'january'],
    ] as const

    const linking = [['without', false], ['with', true]] as const

    it.each(linking.flatMap(([label, linked]) => orders.map(order => [order.join(' → '), label, order, linked] as const)))(
      'keeps March: %s, refund %s the subscription id',
      async (_, __, order, linked) => {
        const { user, intentId, subscriptionId, events, run, paidJanuary } = await setup(undefined, linked)
        await run(order)
        await expectMarchKept(user, intentId, subscriptionId)

        // A repeated refund, its redelivery and a late January success change nothing.
        const again = fake.event('refund.success', { ...events.refundJanuary.data.object, id: randomUUID() }, Date.parse('2027-03-11T00:00:00Z'))
        expect((await deliver([events.refundJanuary, again, paidJanuary()])).map(result => result.status)).toEqual([200, 200, 200])
        await expectMarchKept(user, intentId, subscriptionId)
      },
    )

    it.each([
      ['january', 'refundJanuary', 'march'],
      ['refundJanuary', 'january', 'march'],
    ] as const)('keeps March when January was refunded before March was paid: %s → %s → %s', async (...order) => {
      const { user, intentId, subscriptionId, run } = await setup(Date.parse('2027-02-10T00:00:00Z'))
      await run(order)
      await expectMarchKept(user, intentId, subscriptionId)
    })

    const bothRefunded = [
      ['january', 'march', 'refundJanuary', 'refundMarch'],
      ['january', 'march', 'refundMarch', 'refundJanuary'],
      ['refundJanuary', 'refundMarch', 'january', 'march'],
      ['refundMarch', 'january', 'refundJanuary', 'march'],
      ['march', 'refundMarch', 'refundJanuary', 'january'],
    ] as const

    it.each(linking.flatMap(([label, linked]) => bothRefunded.map(order => [order.join(' → '), label, order, linked] as const)))(
      'ends access once both are refunded: %s, refunds %s the subscription id',
      async (_, __, order, linked) => {
        const { user, intentId, subscriptionId, renewalId, run } = await setup(undefined, linked)
        await run(order)

        expect(paymentByProvider(intentId)!.status).toBe('refunded')
        expect(paymentByProvider(renewalId)!.status).toBe('refunded')
        expect(subscription(subscriptionId)!.status).toBe('revoked')
        expect(ent.getAccess(user)).toMatchObject({ state: 'expired', allowed: false })
      },
    )

    it('keeps March when February\'s refund arrives before March\'s payment', async () => {
      const { user, subscriptionId, events, run } = await setup()
      const february = Date.parse('2027-02-01T00:00:00Z')
      const februaryId = randomUUID()
      const paidFebruary = fake.event('subscription.recurring.payment.success', {
        id: februaryId, subscriptionId, createdAt: new Date(february).toISOString(),
      }, february)
      const refundFebruary = fake.event('refund.success', { id: randomUUID(), paymentIntentId: februaryId, type: 'FULL' }, Date.parse('2027-03-10T00:00:00Z'))
      await run(['january'])
      expect((await deliver([paidFebruary, refundFebruary, events.march])).map(result => result.status)).toEqual([200, 200, 200])

      expect(paymentByProvider(februaryId)!.status).toBe('refunded')
      expect(subscription(subscriptionId)!.status).toBe('active')
      expect(ent.getAccess(user)).toMatchObject({ state: 'active', allowed: true, periodEndsAt: april, accessEndsAt: april + grace })
    })

    it('still revokes the subscription on a chargeback of January', async () => {
      const { user, intentId, subscriptionId, run } = await setup()
      await run(['january', 'march'])
      await fake.deliver(fake.event('chargeback.initiated', { id: randomUUID(), paymentIntentId: intentId }, Date.parse('2027-03-10T00:00:00Z')))

      expect(paymentByProvider(intentId)!.status).toBe('chargeback')
      expect(subscription(subscriptionId)!.status).toBe('revoked')
      expect(ent.getAccess(user).allowed).toBe(false)
    })

    it('keeps a renewal found by reconciliation after a refund', async () => {
      vi.setSystemTime(january)
      const { user, intentId, subscriptionId } = await paidUser()
      vi.setSystemTime(Date.parse('2027-02-01T00:00:00Z'))
      await fake.renew(subscriptionId)
      vi.setSystemTime(Date.parse('2027-02-10T00:00:00Z'))
      await fake.refund(intentId)
      vi.setSystemTime(march)
      await fake.renew(subscriptionId)
      // April's renewal is charged, but its webhook never arrives.
      vi.setSystemTime(april)
      await fake.renew(subscriptionId, { deliver: false })
      vi.setSystemTime(Date.parse('2027-04-05T00:00:00Z'))
      expect(ent.getAccess(user).allowed).toBe(false)

      expect((await billing.reconcileSubscriptions()).failed).toBe(0)
      const may = Date.parse('2027-05-01T00:00:00Z')
      expect(ent.getAccess(user)).toMatchObject({ state: 'active', allowed: true, periodEndsAt: may, accessEndsAt: may + grace })
    })

    it('renews and cancels as before after the refund', async () => {
      vi.setSystemTime(january)
      const { user, intentId, subscriptionId } = await paidUser()
      vi.setSystemTime(Date.parse('2027-02-01T00:00:00Z'))
      await fake.renew(subscriptionId)
      vi.setSystemTime(Date.parse('2027-02-10T00:00:00Z'))
      await fake.refund(intentId)

      expect(paymentByProvider(intentId)!.status).toBe('refunded')
      expect(fake.subscriptions.get(subscriptionId).status).toBe('ACTIVE')
      expect(ent.getAccess(user)).toMatchObject({ state: 'active', allowed: true, periodEndsAt: march })

      vi.setSystemTime(march)
      await fake.renew(subscriptionId)
      expect(ent.getAccess(user)).toMatchObject({ state: 'active', allowed: true, periodEndsAt: april })

      const cancelled = await api('/api/billing/cancel', user)
      expect(cancelled).toMatchObject({ status: 200, json: { accessEndsAt: new Date(april).toISOString() } })
      expect(ent.getAccess(user)).toMatchObject({ state: 'cancelled', allowed: true, accessEndsAt: april })
    })
  })

  it('ends access on a refund of the latest renewal that ends the subscription at the provider', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2027-01-01T00:00:00Z'))
      const { user, subscriptionId } = await paidUser()
      // Renewed when January's period ends, so only the renewal pays for the time after it.
      vi.setSystemTime(new Date('2027-02-01T00:00:00Z'))
      await fake.renew(subscriptionId)
      vi.setSystemTime(new Date('2027-02-10T00:00:00Z'))
      const renewalId = [...fake.renewals.values()].findLast(r => r.subscriptionId === subscriptionId).id
      // The fake ends the subscription on a full refund of its latest payment (subscription.expired).
      await fake.refund(renewalId)
      expect(paymentByProvider(renewalId)!.status).toBe('refunded')
      expect(subscription(subscriptionId)!.status).toBe('expired')
      expect(ent.getAccess(user).allowed).toBe(false)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('revokes access on a chargeback', async () => {
    const { user, intentId, subscriptionId } = await paidUser()
    await fake.chargeback(intentId)
    expect(paymentByProvider(intentId)!.status).toBe('chargeback')
    expect(subscription(subscriptionId)!.status).toBe('revoked')
    expect(ent.getAccess(user).allowed).toBe(false)
  })

  it('keeps a refund that arrives before the payment', async () => {
    const { user, intentId, subscriptionId, events: paid } = await paidUser(false)
    const refund = await fake.refund(intentId, { deliver: false })

    await deliver([...refund, ...paid])

    expect(paymentByProvider(intentId)).toMatchObject({ status: 'refunded', user_id: user })
    expect(subscription(subscriptionId)!.status).toBe('revoked')
    expect(ent.getAccess(user).allowed).toBe(false)
  })

  describe('full revocation of the current payment, in any delivery order relative to the cancellation', () => {
    const march = '2027-03-01T00:00:00Z'
    const refundedAt = '2027-03-06T00:00:00Z'
    const cancelledAt = '2027-03-07T00:00:00Z'
    const april = '2027-04-01T00:00:00Z'
    const orders = [
      ['payment', 'cancellation', 'revocation'],
      ['payment', 'revocation', 'cancellation'],
      ['cancellation', 'payment', 'revocation'],
      ['revocation', 'cancellation', 'payment'],
      ['cancellation', 'revocation', 'payment'],
      ['revocation', 'payment', 'cancellation'],
    ] as const

    async function scenario(kind: 'refund' | 'chargeback' | 'partial refund', order: readonly string[]) {
      const { user, intentId, subscriptionId } = await paidUser(false)
      const events = {
        payment: fake.event('payment.success', { id: intentId, subscriptionId, processedAt: march }, Date.parse(march)),
        cancellation: fake.event('subscription.cancelled', {
          id: subscriptionId, status: 'ACTIVE', firstPaymentIntentId: intentId, cancelledAt, accessEndsAt: april,
        }, Date.parse(cancelledAt)),
        revocation: kind === 'chargeback'
          ? fake.event('chargeback.initiated', { id: randomUUID(), paymentIntentId: intentId }, Date.parse(refundedAt))
          : fake.event('refund.success', {
            id: randomUUID(), paymentIntentId: intentId, type: kind === 'refund' ? 'FULL' : 'PARTIAL',
          }, Date.parse(refundedAt)),
      }
      const delivered = order.map(name => events[name as keyof typeof events])
      expect((await deliver(delivered)).map(result => result.status)).toEqual([200, 200, 200])
      // The provider still shows the cancelled subscription with paid time left.
      Object.assign(fake.subscriptions.get(subscriptionId), { status: 'ACTIVE', cancelledAt, accessEndsAt: april })
      return { user, intentId, subscriptionId, delivered }
    }

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2027-03-15T12:00:00Z'))
    })
    afterEach(() => vi.useRealTimers())

    it.each(orders.flatMap(order => (['refund', 'chargeback'] as const).map(kind => [kind, order.join(' → ')] as const)))(
      'a full %s ends access: %s',
      async (kind, order) => {
        const { user, intentId, subscriptionId, delivered } = await scenario(kind, order.split(' → '))

        expect(paymentByProvider(intentId)!.status).toBe(kind === 'refund' ? 'refunded' : 'chargeback')
        expect(subscription(subscriptionId)!.status).toBe('revoked')
        expect(ent.getAccess(user)).toMatchObject({ state: 'expired', allowed: false })

        // Neither a repeated delivery nor a reconciliation brings it back.
        await deliver(delivered)
        expect((await billing.reconcileSubscriptions()).failed).toBe(0)
        expect(subscription(subscriptionId)!.status).toBe('revoked')
        expect(ent.getAccess(user).allowed).toBe(false)
      },
    )

    it('a partial refund keeps the cancelled paid period', async () => {
      const { user, intentId } = await scenario('partial refund', ['payment', 'cancellation', 'revocation'])

      expect(paymentByProvider(intentId)!.status).toBe('succeeded')
      expect(ent.getAccess(user)).toMatchObject({ state: 'cancelled', allowed: true, accessEndsAt: Date.parse(april) })
    })
  })

  it('stores a payment made outside Daylik without an owner, even with a known buyer email', async () => {
    const user = addUser()
    await checkout(user, { email: 'shared@example.com', currency: 'RUB' })

    const [event] = await fake.externalPurchase({ email: 'shared@example.com', offerId: OFFER_ID })
    const object = event!.data.object

    expect(paymentByProvider(object.id)).toMatchObject({ kind: 'external', status: 'succeeded', user_id: null, buyer_email: 'shared@example.com' })
    expect(subscription(object.subscriptionId)).toMatchObject({ status: 'active', user_id: null })
    expect(ent.getAccess(user).allowed).toBe(false)
    expect(userPayments(user).map(r => r.status)).toEqual(['pending'])
  })

  it('ignores the seller\'s other products and unknown event types', async () => {
    const [event] = await fake.externalPurchase({ offerId: randomUUID() })
    expect(subscription(event!.data.object.subscriptionId)).toBeUndefined()

    const donation = fake.event('donation.success', { id: randomUUID() })
    expect((await fake.deliver(donation)).status).toBe(200)
    expect(raw.prepare(`SELECT processed_at FROM billing_events WHERE event_id = ?`).get(donation.eventId)).toMatchObject({ processed_at: expect.any(Number) })
  })
})

describe('webhook v3 contract: the examples of lava.top\'s schema', () => {
  type Example = { version: number; eventId: string; eventType: string; createdAt: string; data: { object: Row & { id: string } } }
  const example = lavaExamples as Record<keyof typeof lavaExamples, Example>
  const ONE_TIME = example.payment_success.data.object.id
  const SUBSCRIPTION = example.subscription_cancelled.data.object.id
  const RENEWAL = example.subscription_recurring_payment_success.data.object

  it('accepts each example with 200 and records what it says', async () => {
    // The examples name other products: no offer filter here.
    delete process.env.LAVA_OFFER_ID
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-28T00:00:00Z'))
      const send = async (name: keyof typeof lavaExamples, event: Example = example[name]) => {
        const result = await fake.deliver(event)
        expect(result.status, name).toBe(200)
        expect(JSON.parse(result.body), name).toEqual({ ok: true, duplicate: false })
      }

      // A one-time payment (the schema has no subscription signup example), its refund and chargeback.
      await send('payment_success')
      expect(paymentByProvider(ONE_TIME)).toMatchObject({
        kind: 'external', status: 'succeeded', currency: 'RUB', amount_minor: 180000, buyer_email: 'test@lava.top', user_id: null, provider_subscription_id: null,
      })
      await send('payment_failed')
      expect(paymentByProvider(example.payment_failed.data.object.id)).toMatchObject({ status: 'failed', amount_minor: 199000 })
      await send('refund_success')
      expect(paymentByProvider(ONE_TIME)!.status).toBe('refunded')
      await send('chargeback_initiated')
      expect(paymentByProvider(ONE_TIME)!.status).toBe('chargeback')

      // One subscription, in the order of the examples' createdAt.
      await send('subscription_cancelled')
      expect(subscription(SUBSCRIPTION)).toMatchObject({
        status: 'cancelled', user_id: null, currency: 'RUB',
        cancelled_at: Date.parse('2026-12-10T14:22:31Z'), period_ends_at: Date.parse('2026-12-27T09:00:00Z'),
      })
      await send('subscription_expired')
      expect(subscription(SUBSCRIPTION)).toMatchObject({ status: 'expired', ended_at: Date.parse('2026-12-27T09:05:10Z') })
      await send('subscription_recurring_payment_success')
      const paidUntil = billing.addBillingMonth(Date.parse(RENEWAL.createdAt as string))
      expect(paymentByProvider(RENEWAL.id)).toMatchObject({
        kind: 'recurring', status: 'succeeded', provider_subscription_id: SUBSCRIPTION, currency: 'RUB', amount_minor: 99000, period_ends_at: paidUntil,
      })
      // The newest event decides: a renewal paid after the expiry.
      expect(subscription(SUBSCRIPTION)).toMatchObject({ status: 'active', period_ends_at: paidUntil })

      // The renewal was paid on its second attempt (attempts.count = 2), so its
      // refund names that attempt; reconciliation links the two through
      // GET /api/v1/renewals?expand=attempts.
      const secondAttempt = randomUUID()
      fake.subscriptions.set(SUBSCRIPTION, { ...example.subscription_expired.data.object })
      fake.renewals.set(RENEWAL.id, { ...RENEWAL })
      fake.attempts.set(RENEWAL.id, [RENEWAL.id, secondAttempt])
      const refund = example.refund_success
      await send('refund_success', { ...refund, eventId: randomUUID(), data: { object: { ...refund.data.object, id: randomUUID(), paymentIntentId: secondAttempt } } })
      expect((await billing.reconcileSubscriptions()).failed).toBe(0)
      expect(paymentByProvider(RENEWAL.id)!.status).toBe('refunded')
      expect(paymentByProvider(secondAttempt)).toBeUndefined()
      expect(subscription(SUBSCRIPTION)!.status).toBe('revoked')

      await send('subscription_recurring_payment_failed')
      expect(paymentByProvider(example.subscription_recurring_payment_failed.data.object.id)).toMatchObject({
        kind: 'recurring', status: 'failed', provider_subscription_id: SUBSCRIPTION,
      })
      expect(subscription(SUBSCRIPTION)!.status).toBe('revoked')

      // Donations are stored without being applied: no payment row, no access.
      await send('donation_success')
      await send('donation_failure')
      for (const don of [example.donation_success, example.donation_failure]) {
        expect(paymentByProvider(don.data.object.id), don.eventType).toBeUndefined()
        expect(raw.prepare(`SELECT processed_at FROM billing_events WHERE event_id = ?`).get(don.eventId))
          .toMatchObject({ processed_at: expect.any(Number) })
      }
    }
    finally {
      vi.useRealTimers()
    }
  })
})

describe('payment without a Daylik owner', () => {
  const ENDPOINT = `https://push.example/${randomUUID()}`
  let OWNER: string

  // The real web-push library encrypts and sends; only its HTTPS request is
  // routed to this local push service, which decrypts what a browser would get.
  const device = createECDH('prime256v1')
  device.generateKeys()
  const authSecret = randomBytes(16)
  const vapid = generateVAPIDKeys()
  const push = { sent: [] as Array<{ endpoint: string; payload: string }>, failStatus: null as number | null }
  let pushService: Server

  /** RFC 8291 aes128gcm, as the browser decrypts a push message. */
  function decrypt(body: Buffer): string {
    const idLength = body[20]!
    const salt = body.subarray(0, 16)
    const serverKey = body.subarray(21, 21 + idLength)
    const ciphertext = body.subarray(21 + idLength)
    const info = Buffer.concat([Buffer.from('WebPush: info\0'), device.getPublicKey(), serverKey])
    const ikm = Buffer.from(hkdfSync('sha256', device.computeSecret(serverKey), authSecret, info, 32))
    const key = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
    const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
    const decipher = createDecipheriv('aes-128-gcm', key, nonce)
    decipher.setAuthTag(ciphertext.subarray(-16))
    const padded = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()])
    // The last record ends with the 0x02 delimiter and zero padding.
    return padded.subarray(0, padded.lastIndexOf(2)).toString('utf8')
  }

  beforeAll(async () => {
    // The service owner is a Daylik user like any other, with no Daylik+ of their own.
    OWNER = addUser()
    raw.prepare(`INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, '2027-01-01T00:00:00Z')`)
      .run(randomUUID(), OWNER, ENDPOINT, device.getPublicKey('base64url'), authSecret.toString('base64url'))
    pushService = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        if (push.failStatus) {
          res.writeHead(push.failStatus).end()
          return
        }
        push.sent.push({ endpoint: `https://push.example${req.url}`, payload: decrypt(Buffer.concat(chunks)) })
        res.writeHead(201).end()
      })
    })
    const listening = Promise.withResolvers<void>()
    pushService.listen(0, '127.0.0.1', listening.resolve)
    await listening.promise
  })
  afterAll(async () => {
    const closed = Promise.withResolvers<void>()
    pushService.close(() => closed.resolve())
    await closed.promise
  })
  beforeEach(() => {
    Object.assign(process.env, { PLUS_OWNER_USER_ID: OWNER, VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey })
    push.sent.length = 0
    push.failStatus = null
    const { port } = pushService.address() as AddressInfo
    vi.spyOn(https, 'request').mockImplementation(((options: https.RequestOptions, callback?: (res: IncomingMessage) => void) =>
      httpRequest({ ...options, hostname: '127.0.0.1', port, agent: undefined }, callback)) as typeof https.request)
  })
  afterEach(() => {
    for (const name of ['PLUS_OWNER_USER_ID', 'VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY']) delete process.env[name]
  })

  const flush = () => billing.billingNotificationsSettled()
  const sentTo = (endpoint: string) => push.sent.filter(sent => sent.endpoint === endpoint)

  it('sends the service owner one web push per payment, without the buyer\'s personal data, and grants nobody access', async () => {
    const [event] = await fake.externalPurchase({ email: 'private.buyer@example.com', offerId: OFFER_ID })
    const object = event!.data.object
    await flush()
    expect(sentTo(ENDPOINT)).toHaveLength(1)

    const payload = JSON.parse(sentTo(ENDPOINT)[0]!.payload) as { title: string; body: string }
    expect(payload.body).toContain(object.id)
    const text = JSON.stringify(payload)
    expect(text).not.toContain('private.buyer')
    expect(text).not.toContain('example.com')
    expect(text).not.toContain(object.subscriptionId)

    // A repeated delivery and a second success event for the same payment send nothing more.
    expect(JSON.parse((await fake.deliver(event!)).body as string)).toEqual({ ok: true, duplicate: true })
    await fake.deliver(fake.event('payment.success', object))
    await flush()
    expect(sentTo(ENDPOINT)).toHaveLength(1)

    expect(paymentByProvider(object.id)).toMatchObject({ status: 'succeeded', user_id: null })
    expect(subscription(object.subscriptionId)).toMatchObject({ user_id: null })
    expect(ent.getAccess(OWNER).allowed).toBe(false)

    // Every monthly renewal of that subscription is another payment without an owner: one message each.
    const renewal = await fake.renew(object.subscriptionId, { deliver: false })
    await deliver([...renewal, ...renewal])
    await flush()
    expect(sentTo(ENDPOINT)).toHaveLength(2)
    expect(JSON.parse(sentTo(ENDPOINT)[1]!.payload).body).toContain(renewal[0]!.data.object.id)
    expect(JSON.stringify(sentTo(ENDPOINT)[1])).not.toContain('private.buyer')
    expect(ent.getAccess(OWNER).allowed).toBe(false)
  })

  it('answers the webhook and keeps the payment when the push fails', async () => {
    push.failStatus = 500
    const warn = vi.mocked(console.warn)
    const [event] = await fake.externalPurchase({ offerId: OFFER_ID, deliver: false })

    const result = await fake.deliver(event!)
    await flush()

    expect(result.status).toBe(200)
    expect(paymentByProvider(event!.data.object.id)).toMatchObject({ status: 'succeeded', user_id: null })
    expect(warn).toHaveBeenCalledWith('[push] send failed:', 500, expect.any(String))
  })

  it.each([
    ['without PLUS_OWNER_USER_ID', () => delete process.env.PLUS_OWNER_USER_ID],
    ['when the owner has no push subscription', () => { process.env.PLUS_OWNER_USER_ID = randomUUID() }],
  ])('only logs %s', async (_, setup) => {
    setup()
    const warn = vi.mocked(console.warn)
    const [event] = await fake.externalPurchase({ offerId: OFFER_ID })
    await flush()

    expect(push.sent).toHaveLength(0)
    expect(warn).toHaveBeenCalledWith(`[billing] payment ${event!.data.object.id} has no Daylik owner; stored without access`)
  })

  it('sends nothing for a payment made through Daylik or its renewals, even one delivered before the first payment', async () => {
    const { subscriptionId, events: paid } = await paidUser(false)
    await deliver([...await fake.renew(subscriptionId, { deliver: false }), ...paid])
    await fake.renew(subscriptionId)
    await flush()
    expect(push.sent).toHaveLength(0)
  })
})

describe('cancel', () => {
  it('stops renewal at lava.top and keeps access until the end of the paid period', async () => {
    const { user, subscriptionId } = await paidUser()
    const period = subscription(subscriptionId)!.period_ends_at as number

    const res = await api('/api/billing/cancel', user)

    expect(res).toMatchObject({ status: 200, json: { accessEndsAt: new Date(period).toISOString() } })
    expect(fake.calls.some(call => call.method === 'DELETE' && call.path === `/api/v2/subscriptions/${subscriptionId}`)).toBe(true)
    expect(fake.subscriptions.get(subscriptionId).cancelledAt).toBeDefined()
    expect(subscription(subscriptionId)!.status).toBe('cancelled')
    expect(ent.getAccess(user, period - 1)).toMatchObject({ state: 'cancelled', allowed: true })
    // No renewal grace after a cancellation.
    expect(ent.getAccess(user, period + 1).allowed).toBe(false)

    expect((await api('/api/billing/cancel', user)).json).toMatchObject({ statusCode: 404, message: 'billing_subscription_not_found' })
  })

  it.each(['ACTIVE', 'CANCELLED'] as const)(
    'takes the provider state when the subscription was already cancelled there (status %s)',
    async (status) => {
      const { user, subscriptionId } = await paidUser()
      await fake.cancel(subscriptionId, { deliver: false, status })
      const accessEndsAt = Date.parse(fake.subscriptions.get(subscriptionId).accessEndsAt)

      const res = await api('/api/billing/cancel', user)

      expect(res).toMatchObject({ status: 200, json: { accessEndsAt: new Date(accessEndsAt).toISOString() } })
      expect(subscription(subscriptionId)!.status).toBe('cancelled')
      expect(ent.getAccess(user, accessEndsAt - 1)).toMatchObject({ state: 'cancelled', allowed: true })
      expect(ent.getAccess(user, accessEndsAt + 1).allowed).toBe(false)
    },
  )

  it('answers 404 without a subscription', async () => {
    expect((await api('/api/billing/cancel', addUser())).status).toBe(404)
  })
})

describe('reconciliation', () => {
  it('catches renewals, cancellations and expiries whose webhooks never arrived', async () => {
    const renewed = await paidUser()
    const cancelled = await paidUser()
    const expired = await paidUser()
    const period = subscription(renewed.subscriptionId)!.period_ends_at as number
    await fake.renew(renewed.subscriptionId, { deliver: false })
    await fake.cancel(cancelled.subscriptionId, { deliver: false })
    await fake.expire(expired.subscriptionId, { deliver: false })

    const result = await billing.reconcileSubscriptions()

    expect(result.failed).toBe(0)
    expect(subscription(renewed.subscriptionId)).toMatchObject({
      status: 'active',
      period_ends_at: Date.parse(fake.subscriptions.get(renewed.subscriptionId).nextChargeAt),
    })
    expect(subscription(renewed.subscriptionId)!.period_ends_at).toBeGreaterThan(period)
    expect(subscription(cancelled.subscriptionId)!.status).toBe('cancelled')
    expect(subscription(expired.subscriptionId)!.status).toBe('expired')
  })

  it('keeps access until accessEndsAt for a CANCELLED snapshot whose webhook never arrived', async () => {
    const { user, subscriptionId } = await paidUser()
    await fake.cancel(subscriptionId, { deliver: false, status: 'CANCELLED' })
    const accessEndsAt = Date.parse(fake.subscriptions.get(subscriptionId).accessEndsAt)

    expect((await billing.reconcileSubscriptions()).failed).toBe(0)

    expect(subscription(subscriptionId)!.status).toBe('cancelled')
    expect(ent.getAccess(user, accessEndsAt - 1)).toMatchObject({ state: 'cancelled', allowed: true })
    expect(ent.getAccess(user, accessEndsAt + 1).allowed).toBe(false)
  })

  it.each(['pending', 'expired'] as const)(
    'recovers a paid %s invoice whose payment webhook never arrived, once',
    async (rowStatus) => {
      const { user, intentId, subscriptionId, events } = await paidUser(false)
      raw.prepare(`UPDATE payments SET status = ? WHERE provider_payment_id = ?`).run(rowStatus, intentId)
      expect(ent.getAccess(user).allowed).toBe(false)

      expect((await billing.reconcileSubscriptions()).failed).toBe(0)

      expect(paymentByProvider(intentId)).toMatchObject({ status: 'succeeded', user_id: user, provider_subscription_id: subscriptionId })
      expect(ent.getAccess(user)).toMatchObject({ state: 'active', allowed: true })
      const period = subscription(subscriptionId)!.period_ends_at

      // Neither a second run nor the late webhook adds a payment or extends the period.
      const reads = fake.calls.length
      await billing.reconcileSubscriptions()
      expect(fake.calls.slice(reads).some(call => call.path === `/api/v1/payment-intents/${intentId}`)).toBe(false)
      await deliver(events)
      expect(subscription(subscriptionId)!.period_ends_at).toBe(period)
      expect(raw.prepare(`SELECT count(*) AS n FROM payments WHERE provider_payment_id = ?`).get(intentId)).toEqual({ n: 1 })
      expect(userPayments(user)).toHaveLength(1)

      // The next renewal finds the owner.
      const [renewal] = await fake.renew(subscriptionId)
      expect(paymentByProvider(renewal!.data.object.id)).toMatchObject({ kind: 'recurring', status: 'succeeded', user_id: user })
    },
  )

  it('grants nothing for an unpaid invoice and keeps checking others when one lookup fails', async () => {
    const unpaid = addUser()
    expect((await checkout(unpaid)).status).toBe(200)
    const unpaidId = userPayments(unpaid)[0]!.provider_payment_id as string
    const broken = addUser()
    expect((await checkout(broken)).status).toBe(200)
    const brokenId = userPayments(broken)[0]!.provider_payment_id as string
    fake.intents.delete(brokenId)
    const { user: paid, intentId } = await paidUser(false)

    const result = await billing.reconcileSubscriptions()

    expect(result.failed).toBeGreaterThanOrEqual(1)
    expect(paymentByProvider(unpaidId)!.status).toBe('pending')
    expect(ent.getAccess(unpaid).allowed).toBe(false)
    expect(ent.getAccess(broken).allowed).toBe(false)
    expect(paymentByProvider(intentId)!.status).toBe('succeeded')
    expect(ent.getAccess(paid).allowed).toBe(true)
  })

  it('does not look up invoices older than the reconciliation window', async () => {
    const { user, intentId } = await paidUser(false)
    raw.prepare(`UPDATE payments SET created_at = ? WHERE provider_payment_id = ?`).run(Date.now() - 15 * DAY, intentId)
    const reads = fake.calls.length

    await billing.reconcileSubscriptions()

    expect(fake.calls.slice(reads).some(call => call.path === `/api/v1/payment-intents/${intentId}`)).toBe(false)
    expect(ent.getAccess(user).allowed).toBe(false)
  })
})
