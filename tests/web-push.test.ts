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
  db.insert(schema.pushSubscriptions).values({
    id: randomUUID(), userId: OWNER, endpoint: `https://push.example/${randomUUID()}`,
    p256dh: device.getPublicKey('base64url'), auth: authSecret.toString('base64url'), createdAt: now,
  }).run()

  pushService = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      sent.push(JSON.parse(decrypt(Buffer.concat(chunks))))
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
  vi.stubEnv('VAPID_PUBLIC_KEY', vapid.publicKey)
  vi.stubEnv('VAPID_PRIVATE_KEY', vapid.privateKey)
  const { port } = pushService.address() as AddressInfo
  vi.spyOn(https, 'request').mockImplementation(((options: https.RequestOptions, callback?: (res: IncomingMessage) => void) =>
    httpRequest({ ...options, hostname: '127.0.0.1', port, agent: undefined }, callback)) as typeof https.request)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('web push', () => {
  it('tells the project owner when a member adds a task', async () => {
    await tasksPost({ userId: MEMBER, body: { title: 'Buy milk', projectId: PROJECT } } as never)

    await vi.waitFor(() => expect(sent).toEqual([{ title: 'Home', body: 'Member added "Buy milk"', tag: 'shared-task', url: '/' }]))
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
