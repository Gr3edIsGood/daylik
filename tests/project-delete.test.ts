/**
 * Deleting a project takes its tasks and shares along and tells the members
 * at once: their open apps over WebSocket, their devices by push.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'

const sendNotification = vi.fn(async (_sub: { endpoint: string }, _payload: string) => {})
vi.mock('web-push', () => ({
  sendNotification: (sub: { endpoint: string }, payload: string) => sendNotification(sub, payload),
  setVapidDetails: vi.fn(),
}))

const originalCwd = process.cwd()
const workDir = mkdtempSync(join(tmpdir(), 'daylik-project-delete-'))
process.chdir(workDir)

const broadcasts: string[] = []
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('requireUserId', async (event: { userId: string }) => event.userId)
vi.stubGlobal('readBody', async (event: { body: unknown }) => event.body)
vi.stubGlobal('createError', (opts: { statusCode: number; message?: string }) => Object.assign(new Error(opts.message), opts))
vi.stubGlobal('broadcastSync', (userId: string, resource: string) => { broadcasts.push(`${userId}:${resource}`) })

// Loaded only now: the database file is opened relative to the cwd on import.
const { db } = await import('../server/db/index')
const schema = await import('../server/db/schema')
const { default: projectsPost } = await import('../server/api/db/projects.post')
const syncManager = await import('../server/utils/syncManager')

const now = new Date().toISOString()
const events: string[] = []
const peer = { id: 'member-peer', send: (msg: string) => { events.push(msg) }, close: () => {} }

beforeAll(() => {
  vi.stubEnv('VAPID_PUBLIC_KEY', 'pub')
  vi.stubEnv('VAPID_PRIVATE_KEY', 'priv')
  db.insert(schema.users).values(['owner', 'member', 'invited'].map(id => ({
    id, username: id, displayName: id === 'owner' ? 'Анна' : null, passwordHash: 'x', createdAt: now,
  }))).run()
  db.insert(schema.pushSubscriptions).values(['owner', 'member', 'invited'].map(userId => ({
    id: randomUUID(), userId, endpoint: `https://push.example/${userId}`, p256dh: 'p', auth: 'a', createdAt: now,
  }))).run()
  syncManager.registerPeer('member', peer)
})

afterAll(() => {
  syncManager.unregisterPeer(peer)
  db.$client.close()
  process.chdir(originalCwd)
  rmSync(workDir, { recursive: true, force: true })
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  broadcasts.length = 0
  events.length = 0
  sendNotification.mockClear()
  db.delete(schema.projects).run()
  db.delete(schema.tasks).run()
  db.delete(schema.projectShares).run()
  db.insert(schema.projects).values(['gone', 'kept'].map(id => ({ id, userId: 'owner', name: 'Дача', createdAt: now, updatedAt: now }))).run()
  db.insert(schema.tasks).values([
    { id: 't1', userId: 'owner', projectId: 'gone', title: 'a', labels: '[]', createdAt: now, updatedAt: now },
    { id: 't2', userId: 'member', projectId: 'gone', title: 'b', labels: '[]', createdAt: now, updatedAt: now },
    { id: 't3', userId: 'member', projectId: 'kept', title: 'c', labels: '[]', createdAt: now, updatedAt: now },
  ]).run()
  db.insert(schema.projectShares).values([
    { id: 's1', projectId: 'gone', ownerUserId: 'owner', sharedWithUserId: 'member', permission: 'edit', token: 'a', status: 'accepted', createdAt: now },
    { id: 's2', projectId: 'gone', ownerUserId: 'owner', sharedWithUserId: null, permission: 'view', token: 'b', status: 'pending', createdAt: now },
    { id: 's3', projectId: 'kept', ownerUserId: 'owner', sharedWithUserId: 'member', permission: 'edit', token: 'c', status: 'accepted', createdAt: now },
  ]).run()
})

const remove = (userId: string, id: string) => projectsPost({ userId, body: { _action: 'delete', id } } as never)

it('deletes the project with its tasks and shares and tells the accepted members at once', async () => {
  expect(await remove('owner', 'gone')).toEqual({ ok: true })
  expect(db.select().from(schema.projects).all().map(p => p.id)).toEqual(['kept'])
  expect(db.select().from(schema.tasks).all().map(t => t.id)).toEqual(['t3'])
  expect(db.select().from(schema.projectShares).all().map(s => s.id)).toEqual(['s3'])

  expect(broadcasts.sort()).toEqual(['member:projects', 'member:tasks', 'owner:projects', 'owner:tasks'])
  expect(events.map(e => JSON.parse(e))).toEqual([{ type: 'event', event: 'project_deleted', name: 'Дача' }])

  await vi.waitFor(() => expect(sendNotification).toHaveBeenCalledTimes(1))
  const [sub, payload] = sendNotification.mock.calls[0]!
  expect(sub.endpoint).toBe('https://push.example/member')
  expect(JSON.parse(payload)).toMatchObject({ title: 'Дача', body: 'Проект «Дача» удалён владельцем (Анна)' })
})

it('refuses a member: nothing is deleted and nobody is told', async () => {
  await expect(remove('member', 'gone')).rejects.toMatchObject({ statusCode: 404 })
  expect(db.select().from(schema.projects).all()).toHaveLength(2)
  expect(db.select().from(schema.tasks).all()).toHaveLength(3)
  expect(broadcasts).toEqual([])
  expect(events).toEqual([])
  expect(sendNotification).not.toHaveBeenCalled()
})
