import { createDecipheriv, createECDH, hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, request as httpRequest } from 'node:http'
import type { IncomingMessage, Server } from 'node:http'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateVAPIDKeys } from 'web-push'
import { eq, ne } from 'drizzle-orm'

// server/db opens <cwd>/.data/daylik.db on import, so the server modules are
// loaded after the chdir into a temporary directory.
const originalCwd = process.cwd()
const workDir = mkdtempSync(join(tmpdir(), 'daylik-push-'))
process.chdir(workDir)

// Nitro auto-imports the server modules rely on.
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineNitroPlugin', (plugin: unknown) => plugin)
vi.stubGlobal('requireUserId', async (event: { userId: string }) => event.userId)
vi.stubGlobal('readBody', async (event: { body: unknown }) => event.body)
vi.stubGlobal('createError', (opts: { message?: string }) => new Error(opts.message))
vi.stubGlobal('broadcastSync', () => {})

const { db } = await import('../server/db/index')
const schema = await import('../server/db/schema')
const { default: tasksPost } = await import('../server/api/db/tasks.post')
const { default: notificationScheduler } = await import('../server/plugins/notification-scheduler')

// The real web-push library encrypts and sends; only its HTTPS request is
// routed to this local push service, which decrypts what a browser would get.
const device = createECDH('prime256v1')
device.generateKeys()
const authSecret = randomBytes(16)
const vapid = generateVAPIDKeys()
const sent: Array<{ title: string; body: string; tag: string }> = []
// Endpoint paths that received a push, and paths whose next push gets a 500.
const deliveredTo: string[] = []
const failOnce = new Set<string>()
// Endpoint paths the push service reports as gone (410), and every request path.
const gone = new Set<string>()
const requested: string[] = []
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

const OWNER = randomUUID()
const MEMBER = randomUUID()
const PROJECT = randomUUID()
const SUBSCRIPTION = randomUUID()
const now = new Date().toISOString()

beforeAll(async () => {
  db.insert(schema.users).values([
    { id: OWNER, username: 'owner', passwordHash: 'x', createdAt: now },
    { id: MEMBER, username: 'member', displayName: 'Member', passwordHash: 'x', createdAt: now },
  ]).run()
  db.insert(schema.projects).values({ id: PROJECT, userId: OWNER, name: 'Home', createdAt: now, updatedAt: now }).run()
  db.insert(schema.projectShares).values({
    id: randomUUID(), projectId: PROJECT, ownerUserId: OWNER, sharedWithUserId: MEMBER,
    permission: 'edit', token: randomUUID(), status: 'accepted', createdAt: now,
  }).run()
  addSubscription(SUBSCRIPTION)

  pushService = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      requested.push(req.url!)
      if (gone.has(req.url!)) return res.writeHead(410).end()
      if (failOnce.delete(req.url!)) return res.writeHead(500).end()
      sent.push(JSON.parse(decrypt(Buffer.concat(chunks))))
      deliveredTo.push(req.url!)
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
  db.$client.close()
  process.chdir(originalCwd)
  rmSync(workDir, { recursive: true, force: true })
})

beforeEach(() => {
  sent.length = 0
  deliveredTo.length = 0
  failOnce.clear()
  gone.clear()
  requested.length = 0
  db.delete(schema.tasks).run()
  db.delete(schema.routines).run()
  db.delete(schema.pushSubscriptions).where(ne(schema.pushSubscriptions.id, SUBSCRIPTION)).run()
  db.update(schema.pushSubscriptions).set({ taskNotifyMinsBefore: null, tz: null }).run()
  vi.stubEnv('VAPID_PUBLIC_KEY', vapid.publicKey)
  vi.stubEnv('VAPID_PRIVATE_KEY', vapid.privateKey)
  const { port } = pushService.address() as AddressInfo
  vi.spyOn(https, 'request').mockImplementation(((options: https.RequestOptions, callback?: (res: IncomingMessage) => void) =>
    httpRequest({ ...options, hostname: '127.0.0.1', port, agent: undefined }, callback)) as typeof https.request)
})

afterEach(() => {
  vi.useRealTimers()
})

/** A subscription of the owner's device; returns its endpoint path. */
function addSubscription(id = randomUUID()) {
  const path = `/${id}`
  db.insert(schema.pushSubscriptions).values({
    id, userId: OWNER, endpoint: `https://push.example${path}`,
    p256dh: device.getPublicKey('base64url'), auth: authSecret.toString('base64url'), createdAt: now,
  }).run()
  return path
}

function startScheduler() {
  vi.stubEnv('NODE_ENV', 'production')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 5, 1, 11, 59, 30))
  let runTick!: () => Promise<void>
  vi.spyOn(globalThis, 'setInterval').mockImplementation(((handler: typeof runTick) => {
    runTick = handler
    return 0
  }) as never)
  ;(notificationScheduler as unknown as () => void)()
  /** Runs a scheduled tick at 12:<minute>:30 on 1 June 2026, or at the given moment. */
  return async (at: number | Date) => {
    vi.setSystemTime(typeof at === 'number' ? new Date(2026, 5, 1, 12, at, 30) : at)
    await runTick()
  }
}

function addReminder(notifyTimes: string | null = '[2]', dueDate = '2026-06-01', dueTime = '12:02') {
  const id = randomUUID()
  db.insert(schema.tasks).values({
    id, userId: OWNER, projectId: PROJECT, title: 'Send invoice',
    dueDate, dueTime, notifyTimes, createdAt: now, updatedAt: now,
  }).run()
  return id
}

/** The UTC instant at which a clock in `tz` shows the given wall time. */
function wallTimeIn(tz: string, y: number, mo: number, d: number, h: number, mi: number, s: number) {
  const guess = Date.UTC(y, mo, d, h, mi, s)
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(guess).map(p => [p.type, Number(p.value)]))
  const shown = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!)
  return new Date(guess - (shown - guess))
}

describe('web push', () => {
  it('tells the project owner when a member adds a task', async () => {
    await tasksPost({ userId: MEMBER, body: { title: 'Buy milk', projectId: PROJECT } } as never)

    await vi.waitFor(() => expect(sent).toEqual([{ title: 'Home', body: 'Member added "Buy milk"', tag: 'shared-task', url: '/' }]))
  })

  it('delivers a task reminder only once across two eligible ticks', async () => {
    const tick = startScheduler()
    const id = addReminder()

    await tick(0)
    await tick(1)

    expect(sent.map(push => push.tag)).toEqual([`task-${id}-2`])
  })

  it('still reminds when the tick of the first eligible minute is missed', async () => {
    const tick = startScheduler()
    const id = addReminder()

    await tick(1)
    await tick(2)

    expect(sent.map(push => push.tag)).toEqual([`task-${id}-2`])
  })

  it('retries a reminder on the next tick after the push service fails', async () => {
    const tick = startScheduler()
    const id = addReminder()
    failOnce.add(`/${SUBSCRIPTION}`)

    await tick(0)
    expect(sent).toEqual([])
    await tick(1)
    await tick(2)

    expect(sent.map(push => push.tag)).toEqual([`task-${id}-2`])
  })

  it('retries only the subscription whose push failed', async () => {
    const tick = startScheduler()
    addReminder()
    const phone = addSubscription()
    failOnce.add(phone)

    await tick(0)
    await tick(1)

    expect(deliveredTo).toEqual([`/${SUBSCRIPTION}`, phone])
  })

  it('sends each of several reminders of one task once', async () => {
    const tick = startScheduler()
    const id = addReminder('[2, 1]')

    await tick(0)
    await tick(1)
    await tick(2)

    expect(sent.map(push => push.tag)).toEqual([`task-${id}-2`, `task-${id}-1`])
  })

  it('reminds again after the task is rescheduled', async () => {
    const tick = startScheduler()
    const id = addReminder()

    await tick(0)
    db.update(schema.tasks).set({ dueTime: '12:05' }).where(eq(schema.tasks.id, id)).run()
    await tick(3)
    await tick(4)

    expect(sent.map(push => push.tag)).toEqual([`task-${id}-2`, `task-${id}-2`])
  })

  it('sends the subscription-level default reminder once, even if the task gains the same reminder', async () => {
    const tick = startScheduler()
    db.update(schema.pushSubscriptions).set({ taskNotifyMinsBefore: 2 }).run()
    const id = addReminder(null)

    await tick(0)
    db.update(schema.tasks).set({ notifyTimes: '[2]' }).where(eq(schema.tasks.id, id)).run()
    await tick(1)

    expect(sent).toEqual([{ title: 'Send invoice', body: 'Due in 2 min', tag: `task-${id}`, url: '/projects' }])
  })

  it('reminds about a routine once at its time', async () => {
    const tick = startScheduler()
    db.insert(schema.routines).values({
      id: randomUUID(), userId: OWNER, title: 'Stretch',
      repeatDays: '["mon","tue","wed","thu","fri","sat","sun"]', notifyTimes: '["12:00"]',
      createdAt: now, updatedAt: now,
    }).run()

    await tick(0)
    await tick(1)

    expect(sent.map(push => push.title)).toEqual(['Stretch'])
  })

  it.each([
    { dueTime: '00:01', mins: 3 },
    { dueTime: '00:03', mins: 5 },
  ])('reminds $mins min before a task due at $dueTime the next day', async ({ dueTime, mins }) => {
    const tick = startScheduler()
    const id = addReminder(`[${mins}]`, '2026-12-31', dueTime)

    await tick(new Date(2026, 11, 30, 23, 58, 30))
    await tick(new Date(2026, 11, 30, 23, 59, 30))

    expect(sent.map(push => push.tag)).toEqual([`task-${id}-${mins}`])
  })

  it('sends an at-due-time reminder after midnight when the tick at 23:59 is missed', async () => {
    const tick = startScheduler()
    const id = addReminder('[0]', '2026-06-01', '23:59')

    await tick(new Date(2026, 5, 2, 0, 0, 30))

    expect(sent.map(push => push.tag)).toEqual([`task-${id}-0`])
  })

  it('reminds once across the new year, with ticks on both sides of midnight', async () => {
    const tick = startScheduler()
    const id = addReminder('[2]', '2027-01-01', '00:01')

    await tick(new Date(2026, 11, 31, 23, 59, 30))
    await tick(new Date(2027, 0, 1, 0, 0, 30))
    await tick(new Date(2027, 0, 1, 0, 1, 30))

    expect(sent.map(push => push.tag)).toEqual([`task-${id}-2`])
  })

  it('reminds across the end of a month', async () => {
    const tick = startScheduler()
    const id = addReminder('[60]', '2026-07-01', '00:30')

    await tick(new Date(2026, 5, 30, 23, 29, 30))
    await tick(new Date(2026, 5, 30, 23, 30, 30))

    expect(sent).toEqual([{ title: 'Send invoice', body: 'Due in 1 hr', tag: `task-${id}-60`, url: '/projects' }])
  })

  it.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago'])('reminds across midnight in the subscription timezone %s', async (tz) => {
    const tick = startScheduler()
    db.update(schema.pushSubscriptions).set({ tz }).run()
    const id = addReminder('[3]', '2026-06-02', '00:01')

    await tick(wallTimeIn(tz, 2026, 5, 1, 23, 58, 30))
    await tick(wallTimeIn(tz, 2026, 5, 1, 23, 59, 30))
    await tick(wallTimeIn(tz, 2026, 5, 2, 0, 0, 30))

    expect(sent.map(push => push.tag)).toEqual([`task-${id}-3`])
  })

  it('reminds a week ahead, the longest reminder the assistant offers', async () => {
    const tick = startScheduler()
    const id = addReminder('[10080]', '2026-06-08', '00:00')

    await tick(new Date(2026, 4, 31, 23, 59, 30))
    await tick(new Date(2026, 5, 1, 0, 0, 30))

    expect(sent.map(push => push.tag)).toEqual([`task-${id}-10080`])
  })

  it('sends the subscription-level default reminder across midnight', async () => {
    const tick = startScheduler()
    db.update(schema.pushSubscriptions).set({ taskNotifyMinsBefore: 1440 }).run()
    const id = addReminder(null, '2026-06-03', '00:00')

    await tick(new Date(2026, 5, 1, 23, 59, 30))
    await tick(new Date(2026, 5, 2, 0, 0, 30))

    expect(sent).toEqual([{ title: 'Send invoice', body: 'Due in 1440 min', tag: `task-${id}`, url: '/projects' }])
  })

  it('retries after a failed push on the tick past midnight', async () => {
    const tick = startScheduler()
    const id = addReminder('[2]', '2026-06-02', '00:01')
    failOnce.add(`/${SUBSCRIPTION}`)

    await tick(new Date(2026, 5, 1, 23, 59, 30))
    expect(sent).toEqual([])
    await tick(new Date(2026, 5, 2, 0, 0, 30))
    await tick(new Date(2026, 5, 2, 0, 1, 30))

    expect(sent.map(push => push.tag)).toEqual([`task-${id}-2`])
  })

  /** Runs `body` with the server process in timezone `tz`. */
  async function withServerTz(tz: string, body: () => Promise<void>) {
    const previous = process.env.TZ
    process.env.TZ = tz
    try { await body() }
    finally {
      if (previous === undefined) delete process.env.TZ
      else process.env.TZ = previous
    }
  }

  it('reminds a day ahead of a task due two days past the server date', async () => {
    await withServerTz('UTC', async () => {
      const tz = 'Pacific/Kiritimati'
      const tick = startScheduler()
      db.update(schema.pushSubscriptions).set({ tz }).run()
      const id = addReminder('[1440]', '2026-06-03', '00:01')

      await tick(wallTimeIn(tz, 2026, 5, 2, 0, 0, 30))
      await tick(wallTimeIn(tz, 2026, 5, 2, 0, 1, 30))
      await tick(wallTimeIn(tz, 2026, 5, 2, 0, 2, 30))

      expect(sent.map(push => push.tag)).toEqual([`task-${id}-1440`])
    })
  })

  it('reminds a week ahead of 23:59 in the timezone furthest ahead of the server', async () => {
    // Server at UTC−12, subscription at UTC+14: the subscription's date is two
    // days past the server's, and the task is due 7 days after that.
    await withServerTz('Etc/GMT+12', async () => {
      const tz = 'Pacific/Kiritimati'
      const tick = startScheduler()
      db.update(schema.pushSubscriptions).set({ tz }).run()
      const id = addReminder('[10080]', '2026-06-09', '23:59')

      await tick(wallTimeIn(tz, 2026, 5, 2, 23, 59, 30))

      expect(sent.map(push => push.tag)).toEqual([`task-${id}-10080`])
    })
  })

  it('stops sending to a subscription the push service reports as gone', async () => {
    const tick = startScheduler()
    const phone = addSubscription()
    gone.add(phone)
    const first = addReminder('[2]')
    const second = addReminder('[2]')

    await tick(0)

    expect(requested.filter(path => path === phone)).toEqual([phone])
    expect(sent.map(push => push.tag).sort()).toEqual([`task-${first}-2`, `task-${second}-2`].sort())
  })

  it('reminds about a task before it is due', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.spyOn(globalThis, 'setInterval').mockImplementation((() => 0) as never)
    // Noon local time, so "due in 2 min" never crosses midnight into another day.
    // Only Date is faked: waitFor and the push request keep real timers.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 5, 1, 12, 0, 30))
    const pad2 = (n: number) => String(n).padStart(2, '0')
    const due = new Date(Date.now() + 2 * 60_000)
    const id = randomUUID()
    db.insert(schema.tasks).values({
      id, userId: OWNER, projectId: PROJECT, title: 'Call the bank',
      dueDate: `${due.getFullYear()}-${pad2(due.getMonth() + 1)}-${pad2(due.getDate())}`,
      dueTime: `${pad2(due.getHours())}:${pad2(due.getMinutes())}`,
      notifyTimes: '[2]', createdAt: now, updatedAt: now,
    }).run()

    // The plugin runs its first tick as soon as Nitro registers it.
    ;(notificationScheduler as unknown as () => void)()

    await vi.waitFor(() => expect(sent).toEqual([{ title: 'Call the bank', body: 'Due in 2 min', tag: `task-${id}-2`, url: '/projects' }]))
  })
})
