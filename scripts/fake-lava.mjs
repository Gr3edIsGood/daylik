#!/usr/bin/env node
// Local stand-in for the lava.top Public API and its v3 webhooks, for tests and
// manual checks. Never talks to the real lava.top.
//
//   LAVA_API_KEY=test-key LAVA_WEBHOOK_SECRET=whsec_test \
//   FAKE_LAVA_WEBHOOK_URL=http://localhost:3000/api/billing/webhook \
//   node scripts/fake-lava.mjs [--port 4010]
//
// Point the app at it with LAVA_API_BASE=http://127.0.0.1:4010 and the same
// key and secret. Open http://127.0.0.1:4010/ for the list of payments and
// subscriptions with buttons that send each webhook; the same actions are
// available as POST /_fake/... (see README text printed on start).

import { createHmac, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

const MONTHLY = 'MONTHLY'
const PRICES = { RUB: 299, USD: 5, EUR: 5 }
const PRODUCT_ID = '5d6b2f0e-7a3c-4e1b-9c8d-2f4a6b8c0d1e'
const PAYMENT_DATA = { method: 'CARD', card: { last4: '4242' } }
/** Amount of a completed charge: the fee and the author's net appear only once paid. */
const paidAmount = ({ currency, total }) => ({ currency, total, fee: Math.round(total * 10) / 100, net: Math.round(total * 90) / 100, feePayer: 'AUTHOR' })

const iso = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')

function addMonth(ms) {
  const date = new Date(ms)
  const day = date.getUTCDate()
  date.setUTCDate(1)
  date.setUTCMonth(date.getUTCMonth() + 1)
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  date.setUTCDate(Math.min(day, lastDay))
  return date.getTime()
}

/** Lava-Signature header value for `raw` signed with each secret at `t` (Unix seconds). */
export function signLavaWebhook(raw, secrets, t = Math.floor(Date.now() / 1000)) {
  const v1 = secrets.map(secret => `v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`)
  return [`t=${t}`, ...v1].join(',')
}

/**
 * Handle of the running fake, as tests and the dashboard see it.
 * @typedef {Object} FakeLava
 * @property {string} url Base address, e.g. http://127.0.0.1:4010.
 * @property {Map<string, object>} intents Payment intents by id.
 * @property {Map<string, object>} subscriptions Subscriptions by id.
 * @property {Map<string, object>} renewals Renewals by id.
 * @property {Map<string, string[]>} attempts Charge attempt ids of each renewal, first to last; the first is the renewal id.
 * @property {object[]} events Every event produced, oldest last.
 * @property {Array<{method: string, path: string, body: object|null}>} calls API calls received.
 * @property {string|null} webhookUrl Where webhooks are delivered.
 * @property {boolean} autoDeliver Whether new events are delivered at once.
 * @property {number} invoiceDelayMs How long POST /api/v3/invoice waits.
 * @property {number|null} invoiceFailStatus HTTP status POST /api/v3/invoice answers with.
 * @property {(event: object, options?: object) => Promise<{status: number, body: unknown}>} deliver
 * @property {(events: object[], deliver?: boolean) => Promise<object[]>} emit
 * @property {(eventType: string, object: object, createdAt?: number) => object} event
 * @property {(intentId: string, options?: {fail?: boolean, deliver?: boolean}) => Promise<object[]>} pay
 * @property {(options?: {email?: string, currency?: string, offerId?: string, deliver?: boolean}) => Promise<object[]>} externalPurchase
 * @property {(subscriptionId: string, options?: {fail?: boolean, attempt?: number, deliver?: boolean}) => Promise<object[]>} renew
 * @property {(subscriptionId: string, options?: {deliver?: boolean, status?: 'ACTIVE'|'CANCELLED'}) => Promise<object[]>} cancel
 * @property {(subscriptionId: string, options?: {deliver?: boolean}) => Promise<object[]>} expire
 * @property {(paymentId: string, options?: {partial?: boolean, deliver?: boolean}) => Promise<object[]>} refund
 * @property {(paymentId: string, options?: {deliver?: boolean}) => Promise<object[]>} chargeback
 * @property {() => Promise<void>} close
 */

/**
 * Starts the fake. Webhooks go to `webhookUrl` when set and `autoDeliver` is
 * on; every action also returns the events it produced, so a test can deliver
 * them itself (repeated, reordered, re-signed) with `deliver`.
 * @returns {Promise<FakeLava>}
 */
export async function startFakeLava({
  port = 0,
  host = '127.0.0.1',
  apiKey,
  webhookSecret,
  webhookUrl = null,
  autoDeliver = true,
  log = () => {},
} = {}) {
  if (!apiKey || !webhookSecret) throw new Error('fake lava.top needs apiKey and webhookSecret')

  const intents = new Map()        // payment intent id → intent
  const subscriptions = new Map()  // subscription id → subscription
  const renewals = new Map()       // renewal id → renewal
  const attemptIds = new Map()     // renewal id → charge attempt ids, first to last
  const events = []                // every event produced, newest last
  const calls = []                 // API calls received: { method, path, body }

  const fake = {
    url: '',
    intents,
    subscriptions,
    renewals,
    attempts: attemptIds,
    events,
    calls,
    webhookUrl,
    autoDeliver,
    /** Milliseconds POST /api/v3/invoice waits before answering. */
    invoiceDelayMs: 0,
    /** HTTP status POST /api/v3/invoice answers with instead of creating an invoice. */
    invoiceFailStatus: null,

    /** Builds an envelope; `createdAt` overrides the event time (ms). */
    event(eventType, object, createdAt = Date.now()) {
      const event = { version: 3, eventId: randomUUID(), eventType, createdAt: iso(createdAt), data: { object } }
      events.push(event)
      return event
    },

    /**
     * Sends one event to the app. Options: `secrets` (default: the webhook
     * secret), `timestamp` (Unix seconds), `raw` (body to send instead of the
     * event), `signature` (header value to send as is), `attempt`.
     */
    async deliver(event, options = {}) {
      if (!fake.webhookUrl) throw new Error('no webhook URL configured')
      const raw = options.raw ?? JSON.stringify(event)
      const signature = options.signature ?? signLavaWebhook(raw, options.secrets ?? [webhookSecret], options.timestamp)
      const response = await fetch(fake.webhookUrl, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'LavaTop-Webhooks/3',
          'Lava-Event-Id': event.eventId,
          'Lava-Event-Type': event.eventType,
          'Lava-Delivery-Attempt': String(options.attempt ?? 1),
          'Lava-Signature': signature,
        },
        body: raw,
      })
      const text = await response.text()
      log(`webhook ${event.eventType} ${event.eventId} → ${response.status}`)
      return { status: response.status, body: text }
    },

    async emit(list, deliver = fake.autoDeliver) {
      if (deliver && fake.webhookUrl) {
        for (const event of list) await fake.deliver(event)
      }
      return list
    },

    /** Buyer pays (or fails to pay) the invoice on the payment page. */
    async pay(intentId, { fail = false, deliver } = {}) {
      const intent = intents.get(intentId)
      if (!intent) throw new Error(`unknown payment intent ${intentId}`)
      if (intent.status !== 'IN_PROGRESS') throw new Error(`payment intent ${intentId} is ${intent.status}`)
      const now = Date.now()
      intent.processedAt = iso(now)
      if (fail) {
        intent.status = 'FAILED'
        intent.failure = { code: 'ERROR_011', message: 'Declined' }
        return fake.emit([fake.event('payment.failed', intentObject(intent), now)], deliver)
      }
      intent.status = 'COMPLETED'
      Object.assign(intent, { amount: paidAmount(intent.amount), paymentData: PAYMENT_DATA })
      const subscription = {
        id: randomUUID(),
        firstPaymentIntentId: intent.id,
        status: 'ACTIVE',
        source: 'API',
        createdAt: iso(now),
        period: MONTHLY,
        amount: { currency: intent.amount.currency, total: intent.amount.total },
        buyer: { email: intent.buyer.email },
        product: intent.product,
        nextChargeAt: iso(addMonth(now)),
      }
      subscriptions.set(subscription.id, subscription)
      intent.subscriptionId = subscription.id
      return fake.emit([fake.event('payment.success', intentObject(intent), now)], deliver)
    },

    /** A purchase made on the public lava.top page, bypassing Daylik. */
    async externalPurchase({ email = 'buyer@example.com', currency = 'RUB', offerId = fake.lastOfferId ?? randomUUID(), deliver } = {}) {
      const intent = createIntent({ email, offerId, currency, source: 'SITE' })
      return fake.pay(intent.id, { deliver })
    },

    /** The scheduled renewal charge: success extends the subscription, failure (after all retries) ends it. */
    async renew(subscriptionId, { fail = false, attempt = 1, deliver } = {}) {
      const subscription = mustGetSubscription(subscriptionId)
      if (subscription.status !== 'ACTIVE' || subscription.cancelledAt) throw new Error(`subscription ${subscriptionId} does not renew`)
      const now = Date.now()
      const scheduled = Date.parse(subscription.nextChargeAt)
      const renewal = {
        id: randomUUID(),
        subscriptionId,
        status: fail ? 'FAILED' : 'COMPLETED',
        source: subscription.source,
        createdAt: iso(scheduled),
        processedAt: iso(now),
        amount: fail ? { ...subscription.amount, feePayer: 'AUTHOR' } : paidAmount(subscription.amount),
        buyer: subscription.buyer,
        product: subscription.product,
        ...(!fail && { paymentData: PAYMENT_DATA }),
        attempts: { count: fail ? 3 : attempt, max: 3 },
        ...(fail && { failure: { code: 'ERROR_028', message: 'Insufficient Funds' } }),
      }
      renewals.set(renewal.id, renewal)
      // The renewal id is its first attempt's; a refund names the paid (last) attempt.
      attemptIds.set(renewal.id, [renewal.id, ...Array.from({ length: renewal.attempts.count - 1 }, () => randomUUID())])
      if (!fail) {
        subscription.nextChargeAt = iso(addMonth(scheduled))
        return fake.emit([fake.event('subscription.recurring.payment.success', renewal, now)], deliver)
      }
      delete subscription.nextChargeAt
      Object.assign(subscription, { status: 'FAILED', accessEndsAt: iso(now), terminatedAt: iso(now) })
      return fake.emit([
        fake.event('subscription.recurring.payment.failed', renewal, now),
        fake.event('subscription.expired', { ...subscription }, now),
      ], deliver)
    },

    /** Same as DELETE /api/v2/subscriptions/{id}. */
    async cancel(subscriptionId, { deliver, status = 'ACTIVE' } = {}) {
      const subscription = mustGetSubscription(subscriptionId)
      if (subscription.status !== 'ACTIVE' || subscription.cancelledAt) throw new Error(`subscription ${subscriptionId} is not active`)
      const now = Date.now()
      subscription.status = status
      subscription.cancelledAt = iso(now)
      subscription.accessEndsAt = subscription.nextChargeAt
      delete subscription.nextChargeAt
      return fake.emit([fake.event('subscription.cancelled', { ...subscription }, now)], deliver)
    },

    /** Access has ended (end of a cancelled period). */
    async expire(subscriptionId, { deliver } = {}) {
      const subscription = mustGetSubscription(subscriptionId)
      const now = Date.now()
      delete subscription.nextChargeAt
      Object.assign(subscription, {
        status: 'CANCELLED',
        cancelledAt: subscription.cancelledAt ?? iso(now),
        accessEndsAt: iso(now),
        terminatedAt: iso(now),
      })
      return fake.emit([fake.event('subscription.expired', { ...subscription }, now)], deliver)
    },

    /**
     * refund.success for a payment intent or renewal id. A full refund of the
     * latest payment also ends the subscription; one of an earlier payment
     * leaves the later paid period and the renewals in place.
     */
    async refund(paymentId, { partial = false, deliver } = {}) {
      return revoke(paymentId, partial ? 'PARTIAL' : 'FULL', deliver)
    },

    async chargeback(paymentId, { deliver } = {}) {
      return revoke(paymentId, 'CHARGEBACK', deliver)
    },

    close: () => {
      const { promise, resolve } = Promise.withResolvers()
      server.close(() => resolve())
      return promise
    },
  }

  function mustGetSubscription(id) {
    const subscription = subscriptions.get(id)
    if (!subscription) throw new Error(`unknown subscription ${id}`)
    return subscription
  }

  function intentObject(intent) {
    const { returnUrls, ...object } = intent
    return { ...object }
  }

  function createIntent({ email, offerId, currency, source = 'API', returnUrls = {} }) {
    const intent = {
      id: randomUUID(),
      type: 'SUBSCRIPTION',
      status: 'IN_PROGRESS',
      source,
      createdAt: iso(Date.now()),
      amount: { currency, total: PRICES[currency] ?? 5, feePayer: 'AUTHOR' },
      buyer: { email },
      product: { id: PRODUCT_ID, type: 'SUBSCRIPTION', name: 'Daylik+', offer: { id: offerId, name: 'Month' } },
      returnUrls,
    }
    intents.set(intent.id, intent)
    return intent
  }

  /** Refund or chargeback of a payment intent or renewal (by renewal id). */
  async function revoke(paymentId, kind, deliver) {
    const payment = intents.get(paymentId) ?? renewals.get(paymentId)
    if (!payment) throw new Error(`unknown payment ${paymentId}`)
    const subscriptionId = payment.subscriptionId
    const now = Date.now()
    const later = [...renewals.values()].some(renewal => renewal.subscriptionId === subscriptionId
      && renewal.status === 'COMPLETED' && renewal.id !== paymentId && renewal.createdAt > (payment.createdAt ?? ''))
    const ends = kind === 'CHARGEBACK' || (kind === 'FULL' && !later)
    const object = {
      id: randomUUID(),
      paymentIntentId: intents.has(paymentId) ? paymentId : attemptIds.get(paymentId).at(-1),
      source: payment.source,
      createdAt: iso(now),
      amount: { currency: payment.amount.currency, total: payment.amount.total },
      balanceImpact: { currency: payment.amount.currency, debitedAmount: kind === 'CHARGEBACK' ? payment.amount.total : payment.amount.net },
      buyer: payment.buyer,
      product: payment.product,
      subscriptionCancelled: ends,
      ...(kind === 'CHARGEBACK'
        ? { disputeDate: iso(now).slice(0, 10), reason: { description: 'Cardholder dispute' } }
        : { type: kind, initiator: 'CREATOR' }),
    }
    const list = [fake.event(kind === 'CHARGEBACK' ? 'chargeback.initiated' : 'refund.success', object, now)]
    const subscription = subscriptionId && subscriptions.get(subscriptionId)
    if (ends && subscription && subscription.status === 'ACTIVE') {
      delete subscription.nextChargeAt
      Object.assign(subscription, { status: 'CANCELLED', cancelledAt: iso(now), accessEndsAt: iso(now), terminatedAt: iso(now) })
      list.push(fake.event('subscription.expired', { ...subscription }, now))
    }
    return fake.emit(list, deliver)
  }

  // ─── HTTP ──────────────────────────────────────────────────────────────────

  const send = (res, status, body, headers = {}) => {
    const isText = typeof body === 'string'
    res.writeHead(status, { 'Content-Type': isText ? 'text/html; charset=utf-8' : 'application/json', ...headers })
    res.end(body === undefined ? undefined : isText ? body : JSON.stringify(body))
  }
  const apiError = (res, status, error) => send(res, status, { error, details: {}, timestamp: new Date().toISOString() })

  async function readBody(req) {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const text = Buffer.concat(chunks).toString('utf8')
    if (!text) return {}
    if ((req.headers['content-type'] ?? '').includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text))
    return JSON.parse(text)
  }

  async function handleApi(req, res, url, body) {
    const path = url.pathname
    if (req.headers['x-api-key'] !== apiKey) return apiError(res, 401, 'Unauthorized')

    if (req.method === 'POST' && path === '/api/v3/invoice') {
      if (fake.invoiceDelayMs > 0) {
        const { promise, resolve } = Promise.withResolvers()
        setTimeout(resolve, fake.invoiceDelayMs)
        await promise
      }
      if (fake.invoiceFailStatus) return apiError(res, fake.invoiceFailStatus, 'Invoice failed')
      if (!body.email || !body.offerId || !['RUB', 'USD', 'EUR'].includes(body.currency)) return apiError(res, 400, 'Invalid request')
      fake.lastOfferId = body.offerId
      const intent = createIntent({
        email: body.email,
        offerId: body.offerId,
        currency: body.currency,
        returnUrls: { success: body.successful_return_url, failure: body.failure_return_url, cancel: body.cancel_return_url },
      })
      return send(res, 201, {
        id: intent.id,
        status: 'in-progress',
        amountTotal: { currency: intent.amount.currency, amount: intent.amount.total },
        paymentUrl: `${fake.url}/pay/${intent.id}`,
      })
    }

    const payment = path.match(/^\/api\/v1\/payment-intents\/([^/]+)$/)
    if (payment && req.method === 'GET') {
      const intent = intents.get(decodeURIComponent(payment[1]))
      return intent ? send(res, 200, intentObject(intent)) : apiError(res, 404, 'Payment intent not found')
    }

    if (req.method === 'GET' && path === '/api/v1/renewals') {
      const query = url.searchParams
      const statuses = query.getAll('status')
      const list = [...renewals.values()]
        .filter(r => (!query.get('subscriptionId') || r.subscriptionId === query.get('subscriptionId')) && (!statuses.length || statuses.includes(r.status)))
        .reverse()
      const after = query.get('startingAfter')
      const from = after ? list.findIndex(r => r.id === after) + 1 : 0
      const limit = Number(query.get('limit') ?? 20)
      const page = list.slice(from, from + limit).map(r => query.get('expand') === 'attempts'
        ? { ...r, attempts: { ...r.attempts, data: attemptIds.get(r.id).map((id, i, all) => ({
          id, number: i + 1, status: i < all.length - 1 || r.status === 'FAILED' ? 'FAILED' : 'COMPLETED', createdAt: r.createdAt,
        })) } }
        : r)
      return send(res, 200, { data: page, hasMore: from + limit < list.length })
    }

    const match = path.match(/^\/api\/v2\/subscriptions\/([^/]+)$/)
    if (match) {
      const subscription = subscriptions.get(decodeURIComponent(match[1]))
      if (!subscription) return apiError(res, 404, 'Subscription not found')
      if (req.method === 'GET') return send(res, 200, subscription)
      if (req.method === 'DELETE') {
        if (subscription.status !== 'ACTIVE' || subscription.cancelledAt) return apiError(res, 400, 'Subscription is already cancelled or not active')
        await fake.cancel(subscription.id)
        res.writeHead(204).end()
        return
      }
    }
    return apiError(res, 404, 'Not found')
  }

  async function handleControl(req, res, path, body) {
    const form = (req.headers['content-type'] ?? '').includes('application/x-www-form-urlencoded')
    const done = result => form ? send(res, 303, '', { Location: '/' }) : send(res, 200, result)
    const [, , kind, id, action] = path.split('/')   // /_fake/<kind>/<id>/<action>
    const flag = name => body[name] === true || body[name] === '1' || body[name] === 'true'

    if (req.method === 'GET' && path === '/_fake/state') {
      return send(res, 200, { intents: [...intents.values()], subscriptions: [...subscriptions.values()], renewals: [...renewals.values()], events })
    }
    if (req.method !== 'POST') return apiError(res, 405, 'Method not allowed')
    if (path === '/_fake/purchase') {
      return done(await fake.externalPurchase({ email: body.email || undefined, currency: body.currency || undefined }))
    }
    if (kind === 'events' && action === 'resend') {
      const event = events.find(e => e.eventId === id)
      if (!event) return apiError(res, 404, 'Unknown event')
      return done(await fake.deliver(event, { attempt: 2 }))
    }
    if (kind === 'payments' && action === 'pay') return done(await fake.pay(id, { fail: flag('fail') }))
    if (kind === 'payments' && action === 'refund') return done(await fake.refund(id, { partial: flag('partial') }))
    if (kind === 'payments' && action === 'chargeback') return done(await fake.chargeback(id))
    if (kind === 'subscriptions' && action === 'renew') return done(await fake.renew(id, { fail: flag('fail') }))
    if (kind === 'subscriptions' && action === 'cancel') {
      return done(await fake.cancel(id, { status: body.status === 'CANCELLED' ? 'CANCELLED' : 'ACTIVE' }))
    }
    if (kind === 'subscriptions' && action === 'expire') return done(await fake.expire(id))
    return apiError(res, 404, 'Unknown action')
  }

  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
  const button = (action, label, extra = '') =>
    `<form method="post" action="${escape(action)}" style="display:inline">${extra}<button>${escape(label)}</button></form>`

  function paymentPage(intent) {
    return `<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Fake lava.top payment</title>
<body style="font-family:system-ui;max-width:480px;margin:40px auto;padding-inline:16px">
<h1>Fake lava.top</h1><p>Daylik+ — ${escape(intent.amount.total)} ${escape(intent.amount.currency)} / month</p>
<p>Buyer: <span style="overflow-wrap:anywhere">${escape(intent.buyer.email)}</span><br>Status: ${escape(intent.status)}</p>
${intent.status === 'IN_PROGRESS'
    ? `${button(`/pay/${intent.id}`, 'Pay', '<input type="hidden" name="result" value="success">')}
${button(`/pay/${intent.id}`, 'Decline', '<input type="hidden" name="result" value="failure">')}
${button(`/pay/${intent.id}`, 'Cancel', '<input type="hidden" name="result" value="cancel">')}`
    : ''}
</body>`
  }

  function dashboard() {
    const rows = [...intents.values()].reverse().map(intent => `<tr><td>${escape(intent.id)}</td><td>${escape(intent.buyer.email)}</td>
<td>${escape(intent.status)}</td><td>${escape(intent.subscriptionId)}</td><td>
${intent.status === 'IN_PROGRESS' ? `<a href="/pay/${intent.id}">payment page</a>` : ''}
${intent.status === 'COMPLETED' ? button(`/_fake/payments/${intent.id}/refund`, 'Full refund') + button(`/_fake/payments/${intent.id}/refund`, 'Partial refund', '<input type="hidden" name="partial" value="1">') + button(`/_fake/payments/${intent.id}/chargeback`, 'Chargeback') : ''}
</td></tr>`).join('')
    const subs = [...subscriptions.values()].reverse().map(sub => `<tr><td>${escape(sub.id)}</td><td>${escape(sub.status)}${sub.cancelledAt ? ' (cancelled)' : ''}</td>
<td>${escape(sub.nextChargeAt ?? '')}</td><td>${escape(sub.accessEndsAt ?? '')}</td><td>
${sub.status === 'ACTIVE' && !sub.cancelledAt ? button(`/_fake/subscriptions/${sub.id}/renew`, 'Renew') + button(`/_fake/subscriptions/${sub.id}/renew`, 'Renewal fails', '<input type="hidden" name="fail" value="1">') + button(`/_fake/subscriptions/${sub.id}/cancel`, 'Cancel') : ''}
${sub.status === 'ACTIVE' ? button(`/_fake/subscriptions/${sub.id}/expire`, 'Expire') : ''}
</td></tr>`).join('')
    const evs = events.slice(-30).reverse().map(event => `<tr><td>${escape(event.createdAt)}</td><td>${escape(event.eventType)}</td>
<td>${escape(event.eventId)}</td><td>${button(`/_fake/events/${event.eventId}/resend`, 'Resend')}</td></tr>`).join('')
    return `<!doctype html><meta charset="utf-8"><title>Fake lava.top</title>
<body style="font-family:system-ui;margin:24px"><h1>Fake lava.top</h1>
<p>Webhooks → ${escape(fake.webhookUrl ?? 'not configured')}</p>
${button('/_fake/purchase', 'Purchase outside Daylik', '<input name="email" placeholder="buyer email"> ')}
<h2>Payments</h2><table border="1" cellpadding="4"><tr><th>id</th><th>email</th><th>status</th><th>subscription</th><th></th></tr>${rows}</table>
<h2>Subscriptions</h2><table border="1" cellpadding="4"><tr><th>id</th><th>status</th><th>next charge</th><th>access ends</th><th></th></tr>${subs}</table>
<h2>Events</h2><table border="1" cellpadding="4"><tr><th>time</th><th>type</th><th>id</th><th></th></tr>${evs}</table>
</body>`
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake')
    const path = url.pathname
    try {
      const body = req.method === 'POST' ? await readBody(req) : {}
      if (req.method !== 'GET') calls.push({ method: req.method, path, body })
      else if (path.startsWith('/api/')) calls.push({ method: req.method, path, body: null })

      if (path.startsWith('/api/')) return await handleApi(req, res, url, body)
      if (path.startsWith('/_fake/')) return await handleControl(req, res, path, body)

      const pay = path.match(/^\/pay\/([^/]+)$/)
      if (pay) {
        const intent = intents.get(pay[1])
        if (!intent) return send(res, 404, '<p>Unknown payment</p>')
        if (req.method === 'GET') return send(res, 200, paymentPage(intent))
        const result = body.result === 'failure' ? 'failure' : body.result === 'cancel' ? 'cancel' : 'success'
        if (result !== 'cancel') await fake.pay(intent.id, { fail: result === 'failure' })
        // lava.top sends the buyer back with the result in the address; it is not a payment confirmation.
        const target = intent.returnUrls[result]
        if (!target) return send(res, 200, paymentPage(intent))
        const back = new URL(target)
        back.searchParams.set('status', result)
        return send(res, 303, '', { Location: back.toString() })
      }
      if (req.method === 'GET' && path === '/') return send(res, 200, dashboard())
      return send(res, 404, '<p>Not found</p>')
    }
    catch (err) {
      log(`error: ${err instanceof Error ? err.message : err}`)
      return apiError(res, 500, err instanceof Error ? err.message : 'error')
    }
  })

  const listening = Promise.withResolvers()
  server.once('error', listening.reject)
  server.listen(port, host, listening.resolve)
  await listening.promise
  const address = server.address()
  fake.url = `http://${host}:${address.port}`
  return fake
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const portFlag = process.argv.indexOf('--port')
  const port = Number(portFlag > 0 ? process.argv[portFlag + 1] : process.env.FAKE_LAVA_PORT ?? 4010)
  const fake = await startFakeLava({
    port,
    apiKey: process.env.LAVA_API_KEY || 'fake-lava-key',
    webhookSecret: process.env.LAVA_WEBHOOK_SECRET || 'whsec_fake',
    webhookUrl: process.env.FAKE_LAVA_WEBHOOK_URL || null,
    log: line => console.log(`[fake-lava] ${line}`),
  })
  console.log(`[fake-lava] listening on ${fake.url}
  app env:   LAVA_API_BASE=${fake.url}  (same LAVA_API_KEY and LAVA_WEBHOOK_SECRET as this process)
  webhooks:  ${fake.webhookUrl ?? 'off — set FAKE_LAVA_WEBHOOK_URL=http://localhost:<app port>/api/billing/webhook'}
  dashboard: ${fake.url}/  (pay, renew, fail a renewal, cancel, expire, refund, chargeback, resend an event)
  control:   POST ${fake.url}/_fake/payments/<intentId>/pay|refund|chargeback  (fail=1, partial=1)
             POST ${fake.url}/_fake/subscriptions/<id>/renew|cancel|expire       (fail=1 for renew)
             POST ${fake.url}/_fake/events/<eventId>/resend
             POST ${fake.url}/_fake/purchase  {"email":"..."}  — a purchase outside Daylik
             GET  ${fake.url}/_fake/state`)
}
