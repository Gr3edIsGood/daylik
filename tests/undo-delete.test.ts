/**
 * Undoable deletions: the snapshot round-trip for every kind, the access and
 * state errors of the restore endpoint, the project cascade with its member
 * broadcasts and the once-only member push after the window closes.
 *
 * Mirrors tests/web-push.test.ts: the server modules are loaded after the
 * chdir into a temporary directory, real handlers are called directly.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import Database from 'better-sqlite3'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// web-push is only ever spied here: no real encryption or network round-trip.
const sendNotification = vi.fn(async () => {})
vi.mock('web-push', () => ({
  sendNotification: (...args: unknown[]) => sendNotification(...args),
  setVapidDetails: vi.fn(),
  generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }),
}))

const originalCwd = process.cwd()
const workDir = mkdtempSync(join(tmpdir(), 'daylik-undo-'))
process.chdir(workDir)

// Nitro auto-imports the server modules rely on.
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineNitroPlugin', (plugin: unknown) => plugin)
vi.stubGlobal('requireUserId', async (event: { userId: string }) => event.userId)
vi.stubGlobal('readBody', async (event: { body: unknown }) => event.body)
vi.stubGlobal('getRouterParam', (event: { params?: Record<string, string> }, name: string) => event.params?.[name])
vi.stubGlobal('createError', (opts: { statusCode?: number; statusMessage?: string; message?: string; data?: unknown }) => {
  const err = new Error(opts.message ?? opts.statusMessage) as Error & { statusCode?: number; data?: unknown }
  err.statusCode = opts.statusCode
  err.data = opts.data
  return err
})

// The bare broadcastSync inside handlers is an auto-import, i.e. a global.
const broadcasts: string[] = []
vi.stubGlobal('broadcastSync', (userId: string, resource: string) => {
  broadcasts.push(`${userId}:${resource}`)
})

const { db } = await import('../server/db/index')
const schema = await import('../server/db/schema')
const { default: tasksPost } = await import('../server/api/db/tasks.post')
const { default: projectsPost } = await import('../server/api/db/projects.post')
const { default: routinesPost } = await import('../server/api/db/routines.post')
const { default: contactsPost } = await import('../server/api/db/contacts.post')
const { default: libraryPost } = await import('../server/api/db/library.post')
const { default: financePost } = await import('../server/api/db/finance.post')
const { default: shareDelete } = await import('../server/api/share/[shareId].delete')
const { default: undoPost } = await import('../server/api/undo/[id].post')
const { default: notificationScheduler } = await import('../server/plugins/notification-scheduler')
const deletionUndo = await import('../server/utils/deletionUndo')
const financeSeed = await import('../server/utils/financeSeed')
const backupData = await import('../server/utils/backupData')
const permissions = await import('../server/utils/permissions')
const syncManager = await import('../server/utils/syncManager')

const OWNER = randomUUID()
const MEMBER = randomUUID()
const PROJECT = randomUUID()
const nowIso = new Date().toISOString()

let memberInbox: string[] = []

beforeAll(() => {
  db.insert(schema.users).values([
    { id: OWNER, username: 'owner', displayName: 'Owner', passwordHash: 'x', createdAt: nowIso },
    { id: MEMBER, username: 'member', displayName: 'Member', passwordHash: 'x', createdAt: nowIso },
  ]).run()
  db.insert(schema.projects).values({ id: PROJECT, userId: OWNER, name: 'Home', createdAt: nowIso, updatedAt: nowIso }).run()
  // The member's app is connected: its messages arrive over the real
  // syncManager, the owner's broadcasts go through the stubbed global.
  syncManager.registerPeer(MEMBER, {
    id: 'member-peer',
    send: (msg: string) => memberInbox.push(msg),
    close: () => {},
  })
})

afterAll(() => {
  syncManager.unregisterPeer({ id: 'member-peer', send: () => {}, close: () => {} })
  db.$client.close()
  process.chdir(originalCwd)
  rmSync(workDir, { recursive: true, force: true })
})

beforeEach(() => {
  broadcasts.length = 0
  memberInbox.length = 0
  sendNotification.mockClear()
  for (const table of [
    'deletion_undo', 'transactions', 'finance_categories', 'finance_accounts',
    'library_items', 'contact_notes', 'contacts', 'routine_completions',
    'routine_streaks', 'routines', 'tasks', 'project_shares',
  ]) db.$client.prepare(`DELETE FROM ${table}`).run()
})

function rows(table: string): Array<Record<string, unknown>> {
  return db.$client.prepare(`SELECT rowid AS _rowid, * FROM ${table} ORDER BY rowid`).all() as Array<Record<string, unknown>>
}

function fkCheck(): unknown[] {
  return db.$client.prepare('PRAGMA foreign_key_check').all()
}

function expectRejection(promise: Promise<unknown>, statusCode: number, code?: string) {
  return expect(promise).rejects.toMatchObject({ statusCode, ...(code ? { message: code } : {}) })
}

describe('undo snapshot round-trip', () => {
  it('brings a task back field for field, with rowid and hidden internals intact', async () => {
    const id = randomUUID()
    db.insert(schema.tasks).values({
      id, userId: OWNER, projectId: PROJECT, title: 'Buy milk', labels: '[]',
      idempotencyKey: 'key-1', writeSeq: 3, createdAt: nowIso, updatedAt: nowIso,
    }).run()
    const before = rows('tasks')

    const res = await tasksPost({ userId: OWNER, body: { _action: 'delete', id } } as never) as { undoId: string }
    expect(res.undoId).toBeTruthy()
    expect(rows('tasks')).toEqual([])
    // No share in this test: only the owner's own devices hear the broadcast.
    expect(broadcasts).toEqual([`${OWNER}:tasks`])
    expect(rows('deletion_undo')).toHaveLength(1)

    const out = await undoPost({ userId: OWNER, params: { id: res.undoId } } as never)
    expect(out).toEqual({ ok: true })
    expect(rows('tasks')).toEqual(before)
    expect(fkCheck()).toEqual([])
  })

  it('brings a project back with its tasks of every author and its shares', async () => {
    const task1 = randomUUID()
    const task2 = randomUUID()
    const accepted = randomUUID()
    const pending = randomUUID()
    db.insert(schema.tasks).values([
      { id: task1, userId: OWNER, projectId: PROJECT, title: 'a', labels: '[]', createdAt: nowIso, updatedAt: nowIso },
      { id: task2, userId: MEMBER, projectId: PROJECT, title: 'b', labels: '[]', createdAt: nowIso, updatedAt: nowIso },
    ]).run()
    db.insert(schema.projectShares).values([
      { id: accepted, projectId: PROJECT, ownerUserId: OWNER, sharedWithUserId: MEMBER, permission: 'edit', token: 'tok-a', status: 'accepted', createdAt: nowIso },
      { id: pending, projectId: PROJECT, ownerUserId: OWNER, sharedWithUserId: null, permission: 'view', token: 'tok-p', status: 'pending', createdAt: nowIso },
    ]).run()
    const before = { projects: rows('projects'), tasks: rows('tasks'), shares: rows('project_shares') }

    // Deleting is the owner's call; the member hears it right away.
    const res = await projectsPost({ userId: OWNER, body: { _action: 'delete', id: PROJECT } } as never) as { undoId: string }
    expect(rows('projects')).toEqual([])
    expect(rows('tasks')).toEqual([])
    expect(rows('project_shares')).toEqual([])
    expect(broadcasts).toEqual(expect.arrayContaining([`${MEMBER}:projects`, `${MEMBER}:tasks`]))
    expect(memberInbox.some(m => JSON.parse(m).event === 'project_deleted' && JSON.parse(m).name === 'Home')).toBe(true)

    // While it is gone, the member sees neither the project nor its tasks.
    expect(permissions.getProjectPermission(MEMBER, PROJECT)).toBeNull()

    await undoPost({ userId: OWNER, params: { id: res.undoId } } as never)
    expect(rows('projects')).toEqual(before.projects)
    expect(rows('tasks')).toEqual(before.tasks)
    expect(rows('project_shares')).toEqual(before.shares)
    expect(permissions.getProjectPermission(MEMBER, PROJECT)).toBe('edit')
    expect(fkCheck()).toEqual([])
    // The member's app is told to re-read both lists on the way back too.
    expect(broadcasts).toEqual(expect.arrayContaining([`${MEMBER}:projects`, `${MEMBER}:tasks`]))
    expect(memberInbox.some(m => JSON.parse(m).event === 'project_deleted')).toBe(true)
  })

  it('brings a routine back with its completions and streak', async () => {
    const id = randomUUID()
    db.insert(schema.routines).values({ id, userId: OWNER, title: 'Stretch', repeatDays: '[]', createdAt: nowIso, updatedAt: nowIso }).run()
    db.insert(schema.routineCompletions).values([
      { id: randomUUID(), userId: OWNER, routineId: id, date: '2026-06-01' },
      { id: randomUUID(), userId: OWNER, routineId: id, date: '2026-06-02' },
    ]).run()
    db.insert(schema.routineStreaks).values({ id: randomUUID(), userId: OWNER, routineId: id, current: 2, longest: 5, lastDate: '2026-06-02' }).run()
    const before = { routines: rows('routines'), completions: rows('routine_completions'), streaks: rows('routine_streaks') }

    const res = await routinesPost({ userId: OWNER, body: { _action: 'delete', id } } as never) as { undoId: string }
    expect(rows('routines')).toEqual([])
    expect(rows('routine_completions')).toEqual([])
    expect(rows('routine_streaks')).toEqual([])

    await undoPost({ userId: OWNER, params: { id: res.undoId } } as never)
    expect(rows('routines')).toEqual(before.routines)
    expect(rows('routine_completions')).toEqual(before.completions)
    expect(rows('routine_streaks')).toEqual(before.streaks)
  })

  it('brings a contact back with its notes, and a deleted note back on its own', async () => {
    const contact = randomUUID()
    const note = randomUUID()
    db.insert(schema.contacts).values({ id: contact, userId: OWNER, name: 'Ann', tags: '[]', createdAt: nowIso, updatedAt: nowIso }).run()
    db.insert(schema.contactNotes).values({ id: note, userId: OWNER, contactId: contact, content: 'called her', createdAt: nowIso }).run()

    const res = await contactsPost({ userId: OWNER, body: { _action: 'delete', id: contact } } as never) as { undoId: string }
    expect(rows('contacts')).toEqual([])
    expect(rows('contact_notes')).toEqual([])
    await undoPost({ userId: OWNER, params: { id: res.undoId } } as never)
    expect(rows('contact_notes')).toHaveLength(1)

    const res2 = await contactsPost({ userId: OWNER, body: { _action: 'delete_note', noteId: note } } as never) as { undoId: string }
    expect(rows('contact_notes')).toEqual([])
    await undoPost({ userId: OWNER, params: { id: res2.undoId } } as never)
    expect(db.$client.prepare('SELECT rowid AS _rowid, * FROM contact_notes').all())
      .toEqual(rows('contact_notes'))
    expect(rows('contact_notes')[0]!.content).toBe('called her')
  })

  it('round-trips a library item, a transaction, a category and an account', async () => {
    const item = randomUUID()
    db.insert(schema.libraryItems).values({ id: item, userId: OWNER, content: 'idea', tags: '[]', createdAt: nowIso, updatedAt: nowIso }).run()
    const libBefore = rows('library_items')
    const res = await libraryPost({ userId: OWNER, body: { _action: 'delete', id: item } } as never) as { undoId: string }
    expect(rows('library_items')).toEqual([])
    await undoPost({ userId: OWNER, params: { id: res.undoId } } as never)
    expect(rows('library_items')).toEqual(libBefore)

    const account = randomUUID()
    const category = randomUUID()
    const tx = randomUUID()
    db.insert(schema.financeAccounts).values({ id: account, userId: OWNER, name: 'Cash', kind: 'cash', createdAt: nowIso, updatedAt: nowIso }).run()
    db.insert(schema.financeCategories).values({ id: category, userId: OWNER, name: 'Food', createdAt: nowIso, updatedAt: nowIso }).run()
    db.insert(schema.transactions).values({
      id: tx, userId: OWNER, kind: 'expense', amountMinor: 1200, accountId: account,
      categoryId: category, date: '2026-06-01', createdAt: nowIso, updatedAt: nowIso,
    }).run()

    const resTx = await financePost({ userId: OWNER, body: { _entity: 'transaction', _action: 'delete', id: tx } } as never) as { undoId: string }
    await undoPost({ userId: OWNER, params: { id: resTx.undoId } } as never)
    // Raw rows carry the DDL column names.
    expect(rows('transactions')[0]).toMatchObject({ id: tx, amount_minor: 1200 })

    const catsBefore = rows('finance_categories')
    const resCat = await financePost({ userId: OWNER, body: { _entity: 'category', _action: 'delete', id: category } } as never) as { undoId: string }
    expect(rows('finance_categories')).toEqual([])
    await undoPost({ userId: OWNER, params: { id: resCat.undoId } } as never)
    expect(rows('finance_categories')).toEqual(catsBefore)

    const accsBefore = rows('finance_accounts')
    const resAcc = await financePost({ userId: OWNER, body: { _entity: 'account', _action: 'delete', id: account } } as never) as { undoId: string }
    expect(rows('finance_accounts')).toEqual([])
    await undoPost({ userId: OWNER, params: { id: resAcc.undoId } } as never)
    expect(rows('finance_accounts')).toEqual(accsBefore)
    expect(fkCheck()).toEqual([])
  })

  it('brings a revoked member back with the same token, status and permission', async () => {
    const share = randomUUID()
    db.insert(schema.projectShares).values({
      id: share, projectId: PROJECT, ownerUserId: OWNER, sharedWithUserId: MEMBER,
      permission: 'edit', token: 'tok-1', status: 'accepted', createdAt: nowIso,
    }).run()
    const before = rows('project_shares')

    await shareDelete({ userId: OWNER, params: { shareId: share } } as never)
    expect(rows('project_shares')).toEqual([])
    expect(broadcasts).toEqual(expect.arrayContaining([`${MEMBER}:projects`, `${MEMBER}:tasks`]))

    const undoId = (rows('deletion_undo')[0] as { id: string }).id
    await undoPost({ userId: OWNER, params: { id: undoId } } as never)
    expect(rows('project_shares')).toEqual(before)
  })
})

describe('undo access and state', () => {
  it('answers 404 for a foreign undoId, 410 after the deadline, and stays idempotent', async () => {
    const id = randomUUID()
    db.insert(schema.tasks).values({ id, userId: OWNER, projectId: PROJECT, title: 'x', labels: '[]', createdAt: nowIso, updatedAt: nowIso }).run()
    const res = await tasksPost({ userId: OWNER, body: { _action: 'delete', id } } as never) as { undoId: string }

    await expectRejection(undoPost({ userId: MEMBER, params: { id: res.undoId } } as never), 404, 'undo.not_found')

    await undoPost({ userId: OWNER, params: { id: res.undoId } } as never)
    // A second press on the same button: the object is already back.
    expect(await undoPost({ userId: OWNER, params: { id: res.undoId } } as never))
      .toEqual({ ok: true, alreadyRestored: true })

    const id2 = randomUUID()
    db.insert(schema.tasks).values({ id: id2, userId: OWNER, projectId: PROJECT, title: 'y', labels: '[]', createdAt: nowIso, updatedAt: nowIso }).run()
    const res2 = await tasksPost({ userId: OWNER, body: { _action: 'delete', id: id2 } } as never) as { undoId: string }
    db.$client.prepare('UPDATE deletion_undo SET expires_at = 1').run()
    await expectRejection(undoPost({ userId: OWNER, params: { id: res2.undoId } } as never), 410, 'undo.expired')
    // The expired row is gone from the database after a purge.
    await deletionUndo.purgeExpired()
    expect(rows('deletion_undo')).toEqual([])
  })

  it('refuses to bring a task back while its project is deleted, then allows it', async () => {
    const task = randomUUID()
    db.insert(schema.tasks).values({ id: task, userId: OWNER, projectId: PROJECT, title: 't', labels: '[]', createdAt: nowIso, updatedAt: nowIso }).run()
    const resTask = await tasksPost({ userId: OWNER, body: { _action: 'delete', id: task } } as never) as { undoId: string }
    const resProject = await projectsPost({ userId: OWNER, body: { _action: 'delete', id: PROJECT } } as never) as { undoId: string }

    await expectRejection(undoPost({ userId: OWNER, params: { id: resTask.undoId } } as never), 409, 'undo.parent_project_deleted')
    await undoPost({ userId: OWNER, params: { id: resProject.undoId } } as never)
    expect(await undoPost({ userId: OWNER, params: { id: resTask.undoId } } as never)).toEqual({ ok: true })
    expect(rows('tasks')).toHaveLength(1)
  })

  it('refuses a note whose contact is gone, until the contact is back', async () => {
    const contact = randomUUID()
    const note = randomUUID()
    db.insert(schema.contacts).values({ id: contact, userId: OWNER, name: 'Bob', tags: '[]', createdAt: nowIso, updatedAt: nowIso }).run()
    db.insert(schema.contactNotes).values({ id: note, userId: OWNER, contactId: contact, content: 'hi', createdAt: nowIso }).run()
    const resNote = await contactsPost({ userId: OWNER, body: { _action: 'delete_note', noteId: note } } as never) as { undoId: string }
    const resContact = await contactsPost({ userId: OWNER, body: { _action: 'delete', id: contact } } as never) as { undoId: string }

    await expectRejection(undoPost({ userId: OWNER, params: { id: resNote.undoId } } as never), 409, 'undo.parent_contact_deleted')
    await undoPost({ userId: OWNER, params: { id: resContact.undoId } } as never)
    expect(await undoPost({ userId: OWNER, params: { id: resNote.undoId } } as never)).toEqual({ ok: true })
    expect(rows('contact_notes')).toHaveLength(1)
  })

  it('answers 403 when the member lost access between the delete and the undo', async () => {
    db.insert(schema.projectShares).values({
      id: randomUUID(), projectId: PROJECT, ownerUserId: OWNER, sharedWithUserId: MEMBER,
      permission: 'edit', token: 'tok-2', status: 'accepted', createdAt: nowIso,
    }).run()
    const task = randomUUID()
    db.insert(schema.tasks).values({ id: task, userId: MEMBER, projectId: PROJECT, title: 'mine', labels: '[]', createdAt: nowIso, updatedAt: nowIso }).run()

    const res = await tasksPost({ userId: MEMBER, body: { _action: 'delete', id: task } } as never) as { undoId: string }
    // The owner revokes the member's share while the undo window is open.
    const share = db.select().from(schema.projectShares).all()[0]!
    await shareDelete({ userId: OWNER, params: { shareId: share.id } } as never)

    await expectRejection(undoPost({ userId: MEMBER, params: { id: res.undoId } } as never), 403, 'undo.no_access')
    // The owner never held this member's undoId: a foreign undoId answers 404,
    // not a restore of somebody else's deletion.
    await expectRejection(undoPost({ userId: OWNER, params: { id: res.undoId } } as never), 404, 'undo.not_found')
    expect(rows('tasks')).toHaveLength(0)
  })

  it('keeps the snapshot restorable across a fresh database connection', async () => {
    const id = randomUUID()
    db.insert(schema.tasks).values({ id, userId: OWNER, projectId: PROJECT, title: 'restart', labels: '[]', createdAt: nowIso, updatedAt: nowIso }).run()
    const res = await tasksPost({ userId: OWNER, body: { _action: 'delete', id } } as never) as { undoId: string }

    // A second process sees exactly what the first left behind.
    const second = new Database(join(workDir, '.data', 'daylik.db'), { readonly: true })
    expect(second.prepare('SELECT COUNT(*) AS n FROM tasks').get()).toEqual({ n: 0 })
    expect(second.prepare('SELECT kind FROM deletion_undo WHERE id = ?').get(res.undoId)).toEqual({ kind: 'task' })
    second.close()

    await undoPost({ userId: OWNER, params: { id: res.undoId } } as never)
    const third = new Database(join(workDir, '.data', 'daylik.db'), { readonly: true })
    expect(third.prepare('SELECT title FROM tasks WHERE id = ?').get(id)).toEqual({ title: 'restart' })
    third.close()
  })
})

describe('reminders and the member push', () => {
  function startScheduler() {
    vi.stubEnv('VAPID_PUBLIC_KEY', 'pub')
    vi.stubEnv('VAPID_PRIVATE_KEY', 'priv')
    vi.stubEnv('NODE_ENV', 'production')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 5, 1, 11, 59, 30))
    let runTick!: () => Promise<void>
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((handler: typeof runTick) => {
      runTick = handler
      return 0
    }) as never)
    ;(notificationScheduler as unknown as () => void)()
    return async (at: number | Date) => {
      vi.setSystemTime(typeof at === 'number' ? new Date(2026, 5, 1, 12, at, 30) : at)
      await runTick()
    }
  }

  it('stops reminders of a deleted task and resumes them after the undo', async () => {
    const tick = startScheduler()
    const sub = randomUUID()
    db.insert(schema.pushSubscriptions).values({
      id: sub, userId: OWNER, endpoint: 'https://push.example/s1',
      p256dh: 'p', auth: 'a', createdAt: nowIso,
    }).run()
    const id = randomUUID()
    db.insert(schema.tasks).values({
      id, userId: OWNER, projectId: PROJECT, title: 'Send invoice',
      dueDate: '2026-06-01', dueTime: '12:02', notifyTimes: '[1]', createdAt: nowIso, updatedAt: nowIso,
    }).run()

    // The delete happens at 12:01:30, so its 60 s undo window covers the tick.
    vi.setSystemTime(new Date(2026, 5, 1, 12, 1, 30))
    const res = await tasksPost({ userId: OWNER, body: { _action: 'delete', id } } as never) as { undoId: string }
    await tick(1) // 12:01:30 — the minute the reminder would fire
    expect(sendNotification).not.toHaveBeenCalled()

    await undoPost({ userId: OWNER, params: { id: res.undoId } } as never)
    await tick(1) // nothing was sent before, so the minute matches again
    expect(sendNotification).toHaveBeenCalledTimes(1)
    expect(JSON.parse(sendNotification.mock.calls[0]![1] as string).title).toBe('Send invoice')
    vi.useRealTimers()
  })

  it('pushes the project deletion to members only once, only after the window, never on undo', async () => {
    vi.stubEnv('VAPID_PUBLIC_KEY', 'pub')
    vi.stubEnv('VAPID_PRIVATE_KEY', 'priv')
    const sub = randomUUID()
    db.insert(schema.pushSubscriptions).values({
      id: sub, userId: MEMBER, endpoint: 'https://push.example/s2',
      p256dh: 'p', auth: 'a', createdAt: nowIso,
    }).run()
    db.insert(schema.projectShares).values({
      id: randomUUID(), projectId: PROJECT, ownerUserId: OWNER, sharedWithUserId: MEMBER,
      permission: 'edit', token: 'tok-3', status: 'accepted', createdAt: nowIso,
    }).run()

    // Undone in time: no push ever, now or after the purge.
    const resOk = await projectsPost({ userId: OWNER, body: { _action: 'delete', id: PROJECT } } as never) as { undoId: string }
    await deletionUndo.purgeExpired()
    expect(sendNotification).not.toHaveBeenCalled()
    await undoPost({ userId: OWNER, params: { id: resOk.undoId } } as never)
    db.$client.prepare('UPDATE deletion_undo SET expires_at = 1').run()
    await deletionUndo.purgeExpired()
    expect(sendNotification).not.toHaveBeenCalled()

    // Undone never: exactly one push per member subscription, sent after expiry.
    await projectsPost({ userId: OWNER, body: { _action: 'delete', id: PROJECT } } as never)
    await deletionUndo.purgeExpired() // not expired yet
    expect(sendNotification).not.toHaveBeenCalled()
    db.$client.prepare('UPDATE deletion_undo SET expires_at = 1').run()
    await deletionUndo.purgeExpired()
    expect(sendNotification).toHaveBeenCalledTimes(1)
    const payload = JSON.parse(sendNotification.mock.calls[0]![1] as string)
    expect(payload.tag).toBe(`project-deleted-${PROJECT}`)
    expect(payload.title).toBe('Home')

    await deletionUndo.purgeExpired() // a second tick must not repeat it
    expect(sendNotification).toHaveBeenCalledTimes(1)
    expect(rows('deletion_undo')).toEqual([])
    vi.unstubAllEnvs()
  })
})

describe('integration with Daylik+ and finance bootstrap', () => {
  it('restoreAccountData clears the pending undo rows of the user', async () => {
    const id = randomUUID()
    db.insert(schema.tasks).values({ id, userId: OWNER, projectId: PROJECT, title: 'x', labels: '[]', createdAt: nowIso, updatedAt: nowIso }).run()
    await tasksPost({ userId: OWNER, body: { _action: 'delete', id } } as never)
    expect(rows('deletion_undo')).toHaveLength(1)

    const data = backupData.readAccountData(OWNER)
    backupData.restoreAccountData(OWNER, JSON.parse(JSON.stringify(data)), JSON.stringify(data))
    expect(rows('deletion_undo')).toEqual([])
  })

  it('removes the re-seeded cash account after the undo, without touching seeded rows from before', async () => {
    // A starter account that existed long before the deletion stays put.
    db.insert(schema.financeAccounts).values({
      id: 'acc-old', userId: OWNER, slug: 'cash', name: 'Cash',
      createdAt: '2020-01-01T00:00:00.000Z', updatedAt: nowIso,
    }).run()
    const res = await financePost({ userId: OWNER, body: { _entity: 'account', _action: 'delete', id: 'acc-old' } } as never) as { undoId: string }
    expect(rows('finance_accounts')).toEqual([])

    // The finance GET would now seed a fresh starter account.
    financeSeed.ensureFinanceBootstrap(OWNER)
    expect(rows('finance_accounts')).toHaveLength(1)

    await undoPost({ userId: OWNER, params: { id: res.undoId } } as never)
    const after = rows('finance_accounts')
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ id: 'acc-old', slug: 'cash', name: 'Cash' })
  })

  it('removes re-seeded categories after the undo, keeping the ones with transactions', async () => {
    const cat = randomUUID()
    db.insert(schema.financeCategories).values({ id: cat, userId: OWNER, name: 'Food', createdAt: nowIso, updatedAt: nowIso }).run()
    const tx = randomUUID()
    db.insert(schema.transactions).values({
      id: tx, userId: OWNER, kind: 'expense', amountMinor: 500, categoryId: cat,
      date: '2026-06-01', createdAt: nowIso, updatedAt: nowIso,
    }).run()

    const res = await financePost({ userId: OWNER, body: { _entity: 'category', _action: 'delete', id: cat } } as never) as { undoId: string }
    financeSeed.ensureFinanceBootstrap(OWNER) // re-seeds the starter set
    const seededCount = rows('finance_categories').length
    expect(seededCount).toBeGreaterThan(0)

    await undoPost({ userId: OWNER, params: { id: res.undoId } } as never)
    const after = rows('finance_categories')
    // The restored category stays (a transaction points at it); every
    // re-seeded starter category nothing points at is gone.
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ id: cat, name: 'Food' })
  })
})
