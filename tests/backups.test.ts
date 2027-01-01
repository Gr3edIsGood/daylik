import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type Database from 'better-sqlite3'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PLUS_LIMITS, type AccountExportResponse, type BackupInfo } from '../shared/plus'
import type * as BackupData from '../server/utils/backupData'
import type * as BackupService from '../server/utils/backupService'
import type * as BackupStorage from '../server/utils/backupStorage'
import type * as Entitlements from '../server/utils/entitlements'
import type * as Permissions from '../server/utils/permissions'

// server/db opens <cwd>/.data/daylik.db on import, so the suite runs in a temporary directory.
const originalCwd = process.cwd()
const workDir = mkdtempSync(join(tmpdir(), 'daylik-backups-'))

const DAY = 24 * 60 * 60 * 1000
const T0 = Date.parse('2027-02-01T09:00:00Z')

let sqlite: Database.Database
let data: typeof BackupData
let service: typeof BackupService
let storage: typeof BackupStorage
let ent: typeof Entitlements
let permissions: typeof Permissions

interface Event { userId: string; body?: unknown; params?: Record<string, string> }
type Handler = (event: Event) => Promise<unknown>
const api = {} as Record<'list' | 'create' | 'summary' | 'restore' | 'export', Handler>

// ─── Fake S3 ─────────────────────────────────────────────────────────────────
// Keeps objects in memory and checks each request's SigV4 signature.

const S3 = { region: 'test-region-1', bucket: 'daylik-backups', accessKeyId: 'TESTKEY', secretAccessKey: 'test-secret' }
const objects = new Map<string, Buffer>()
const s3 = { failPut: false, failDelete: false, badSignatures: 0 }
let server: Server

function startFakeS3(): Promise<string> {
  server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      const url = new URL(req.url!, `http://${req.headers.host}`)
      const headers = {
        'x-amz-content-sha256': String(req.headers['x-amz-content-sha256']),
        'x-amz-date': String(req.headers['x-amz-date']),
      }
      const expected = storage.signS3Request({ method: req.method!, url, headers, ...S3 })
      if (req.headers.authorization !== expected
        || headers['x-amz-content-sha256'] !== createHash('sha256').update(body).digest('hex')
        || !url.pathname.startsWith(`/${S3.bucket}/`)) {
        s3.badSignatures++
        res.writeHead(403).end()
        return
      }
      const key = url.pathname
      if (req.method === 'PUT') {
        if (s3.failPut) return res.writeHead(500).end()
        objects.set(key, body)
        return res.writeHead(200).end()
      }
      if (req.method === 'GET') {
        const object = objects.get(key)
        return object ? res.writeHead(200).end(object) : res.writeHead(404).end()
      }
      if (req.method === 'DELETE') {
        if (s3.failDelete) return res.writeHead(500).end()
        objects.delete(key)
        return res.writeHead(204).end()
      }
      res.writeHead(405).end()
    })
  })
  const { promise, resolve } = Promise.withResolvers<string>()
  server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`))
  return promise
}

let s3Endpoint: string
function configureS3() {
  process.env.BACKUP_S3_ENDPOINT = s3Endpoint
  process.env.BACKUP_S3_REGION = S3.region
  process.env.BACKUP_S3_BUCKET = S3.bucket
  process.env.BACKUP_S3_ACCESS_KEY_ID = S3.accessKeyId
  process.env.BACKUP_S3_SECRET_ACCESS_KEY = S3.secretAccessKey
}
const S3_ENV = ['BACKUP_S3_ENDPOINT', 'BACKUP_S3_REGION', 'BACKUP_S3_BUCKET', 'BACKUP_S3_ACCESS_KEY_ID', 'BACKUP_S3_SECRET_ACCESS_KEY']

const objectFor = (backupId: string) => {
  const { key } = sqlite.prepare(`SELECT storage_key AS key FROM backups WHERE id = ?`).get(backupId) as { key: string }
  return `/${S3.bucket}/${key}`
}

// ─── Data ────────────────────────────────────────────────────────────────────

const ACCOUNT_TABLES = ['projects', 'tasks', 'routines', 'routine_completions', 'routine_streaks', 'contacts',
  'contact_notes', 'library_items', 'finance_accounts', 'finance_categories', 'transactions']

let userSeq = 0
function addUser(opts: { trialStartedAt?: number | null } = {}): string {
  const id = `user-${++userSeq}`
  sqlite.prepare(`INSERT INTO users (id, username, password_hash, created_at, trial_started_at) VALUES (?, ?, ?, '2026-01-01T00:00:00Z', ?)`)
    .run(id, id, `PASSWORD-HASH-${id}`, opts.trialStartedAt === undefined ? T0 - DAY : opts.trialStartedAt)
  return id
}

function insert(table: string, row: Record<string, unknown>) {
  const cols = Object.keys(row)
  sqlite.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(c => `@${c}`).join(', ')})`).run(row)
}

/** A full account: every collection, links between them and secrets that must stay out of backups. */
function seedAccount(u: string) {
  const ts = '2026-12-01T10:00:00.000Z'
  insert('projects', { id: `inbox-${u}`, user_id: u, name: 'Inbox', icon: '📥', created_at: ts, updated_at: ts })
  insert('projects', { id: `${u}-proj`, user_id: u, name: 'Ремонт', description: 'кухня', type: 'retainer', retainer_rate: 1500.5, billing_cycle: 'monthly', client: 'ООО', created_at: ts, updated_at: ts })
  insert('tasks', { id: `${u}-t1`, user_id: u, project_id: `${u}-proj`, title: 'Купить плитку', status: 'done', priority: 'high', due_date: '2027-01-05', due_time: '09:30', labels: '["дом"]', notify_times: '[30]', recurrence: 'weekly', recurrence_interval: 2, created_at: ts, updated_at: ts })
  insert('tasks', { id: `${u}-t2`, user_id: u, project_id: `inbox-${u}`, title: 'Позвонить', created_at: ts, updated_at: ts })
  insert('routines', { id: `${u}-r1`, user_id: u, title: 'Зарядка', repeat_days: '[1,3,5]', notify_times: '["07:00"]', active: 0, created_at: ts, updated_at: ts })
  insert('routine_completions', { id: `${u}-rc1`, user_id: u, routine_id: `${u}-r1`, date: '2027-01-04' })
  insert('routine_completions', { id: `${u}-rc2`, user_id: u, routine_id: `${u}-r1`, date: '2027-01-06' })
  insert('routine_streaks', { id: `${u}-rs1`, user_id: u, routine_id: `${u}-r1`, current: 2, longest: 7, last_date: '2027-01-06' })
  insert('contacts', { id: `${u}-c1`, user_id: u, name: 'Анна', email: 'anna@example.com', phone: '+70000000000', birthday: '1990-03-08', tags: '["work"]', created_at: ts, updated_at: ts })
  insert('contact_notes', { id: `${u}-cn1`, user_id: u, contact_id: `${u}-c1`, content: 'Любит чай', created_at: ts })
  insert('library_items', { id: `${u}-l1`, user_id: u, type: 'quote', title: 'Цитата', content: 'Текст', source: 'книга', favorite: 1, created_at: ts, updated_at: ts })
  insert('finance_accounts', { id: `${u}-a1`, user_id: u, slug: 'cash', name: 'Наличные', opening_balance_minor: 100_000, created_at: ts, updated_at: ts })
  insert('finance_accounts', { id: `${u}-a2`, user_id: u, name: 'Карта', kind: 'card', archived: 1, created_at: ts, updated_at: ts })
  insert('finance_categories', { id: `${u}-fc1`, user_id: u, slug: 'food', name: 'Еда', monthly_limit_minor: 2_000_000, sort_order: 3, created_at: ts, updated_at: ts })
  insert('transactions', { id: `${u}-x1`, user_id: u, kind: 'expense', amount_minor: 123_456, account_id: `${u}-a1`, category_id: `${u}-fc1`, project_id: `${u}-proj`, date: '2027-01-03', note: 'плитка', created_at: ts, updated_at: ts })
  insert('transactions', { id: `${u}-x2`, user_id: u, kind: 'transfer', amount_minor: 50_001, account_id: `${u}-a1`, to_account_id: `${u}-a2`, date: '2027-01-04', created_at: ts, updated_at: ts })
  insert('transactions', { id: `${u}-x3`, user_id: u, kind: 'income', amount_minor: 9_999_999, account_id: `${u}-a2`, date: '2027-01-05', created_at: ts, updated_at: ts })

  insert('push_subscriptions', { id: `${u}-push`, user_id: u, endpoint: `https://push.example/PUSH-ENDPOINT-${u}`, p256dh: `PUSH-KEY-${u}`, auth: `PUSH-AUTH-${u}`, created_at: ts })
  insert('webauthn_credentials', { id: `PASSKEY-ID-${u}`, user_id: u, public_key: `PASSKEY-PUBLIC-${u}`, created_at: ts })
  insert('payments', { id: `${u}-pay`, user_id: u, kind: 'checkout', status: 'succeeded', buyer_email: `BUYER-${u}@example.com`, created_at: 1, updated_at: 1 })
}

/** Every row of every account table for a user, exactly as stored. */
function dbRows(userId: string) {
  return Object.fromEntries(ACCOUNT_TABLES.map(t => [t, sqlite.prepare(`SELECT * FROM ${t} WHERE user_id = ? ORDER BY id`).all(userId)]))
}
/** The whole database apart from backup bookkeeping: proves nothing else changed. */
function everything() {
  const tables = sqlite.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT IN ('backups', 'sqlite_sequence')`).pluck().all() as string[]
  return Object.fromEntries(tables.map(t => [t, sqlite.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()]))
}
function balances(userId: string) {
  return sqlite.prepare(`
    SELECT a.id, a.opening_balance_minor
      + COALESCE((SELECT SUM(CASE x.kind WHEN 'income' THEN x.amount_minor ELSE -x.amount_minor END) FROM transactions x WHERE x.account_id = a.id), 0)
      + COALESCE((SELECT SUM(x.amount_minor) FROM transactions x WHERE x.to_account_id = a.id AND x.kind = 'transfer'), 0) AS balance
    FROM finance_accounts a WHERE a.user_id = ? ORDER BY a.id`).all(userId)
}
function danglingLinks(userId: string): number {
  return (sqlite.prepare(`SELECT
    (SELECT count(*) FROM tasks t WHERE t.user_id = @u AND t.project_id NOT IN (SELECT id FROM projects))
    + (SELECT count(*) FROM routine_completions c WHERE c.user_id = @u AND c.routine_id NOT IN (SELECT id FROM routines))
    + (SELECT count(*) FROM routine_streaks s WHERE s.user_id = @u AND s.routine_id NOT IN (SELECT id FROM routines))
    + (SELECT count(*) FROM contact_notes n WHERE n.user_id = @u AND n.contact_id NOT IN (SELECT id FROM contacts))
    + (SELECT count(*) FROM transactions x WHERE x.user_id = @u AND (
        x.account_id NOT IN (SELECT id FROM finance_accounts)
        OR (x.to_account_id IS NOT NULL AND x.to_account_id NOT IN (SELECT id FROM finance_accounts))
        OR (x.category_id IS NOT NULL AND x.category_id NOT IN (SELECT id FROM finance_categories))
        OR (x.project_id IS NOT NULL AND x.project_id NOT IN (SELECT id FROM projects)))) AS n`).get({ u: userId }) as { n: number }).n
}

/** Makes every kind of change a restore has to undo. */
function scramble(u: string) {
  for (const t of ACCOUNT_TABLES.toReversed()) sqlite.prepare(`DELETE FROM ${t} WHERE user_id = ? AND id LIKE '%1'`).run(u)
  sqlite.prepare(`UPDATE transactions SET amount_minor = 1 WHERE user_id = ?`).run(u)
  sqlite.prepare(`UPDATE tasks SET title = 'изменено', status = 'todo' WHERE user_id = ?`).run(u)
  insert('library_items', { id: `${u}-new`, user_id: u, content: 'новое', created_at: 'x', updated_at: 'x' })
}

async function rejection(fn: () => Promise<unknown>): Promise<{ statusCode: number; message: string }> {
  try {
    await fn()
  }
  catch (err) {
    return err as never
  }
  throw new Error('expected a rejection')
}

const createBackup = async (userId: string) => ((await api.create({ userId })) as { backup: BackupInfo }).backup
const restore = (userId: string, id: string, confirm: unknown = true) => api.restore({ userId, params: { id }, body: { confirm } })
const backupRows = (userId: string) => sqlite.prepare(`SELECT id, status, is_safety FROM backups WHERE user_id = ? ORDER BY created_at, rowid`).all(userId) as Array<{ id: string; status: string; is_safety: number }>
const archiveOf = (backupId: string) => JSON.parse(objects.get(objectFor(backupId))!.toString('utf8')) as AccountExportResponse & { userId: string }

// ─── Setup ───────────────────────────────────────────────────────────────────

beforeAll(async () => {
  process.chdir(workDir)
  // Imported after the chdir so server/db opens the temporary database.
  vi.stubGlobal('defineEventHandler', (h: unknown) => h)
  vi.stubGlobal('requireUserId', async (event: Event) => event.userId)
  vi.stubGlobal('readBody', async (event: Event) => event.body)
  vi.stubGlobal('getRouterParam', (event: Event, name: string) => event.params?.[name])
  vi.stubGlobal('setResponseHeader', () => {})
  vi.stubGlobal('createError', (input: Record<string, unknown>) => Object.assign(new Error(String(input.message)), input))

  sqlite = (await import('../server/db/index')).db.$client
  data = await import('../server/utils/backupData')
  service = await import('../server/utils/backupService')
  storage = await import('../server/utils/backupStorage')
  ent = await import('../server/utils/entitlements')
  permissions = await import('../server/utils/permissions')
  api.list = (await import('../server/api/backups/index.get')).default as never
  api.create = (await import('../server/api/backups/index.post')).default as never
  api.summary = (await import('../server/api/backups/[id]/summary.get')).default as never
  api.restore = (await import('../server/api/backups/[id]/restore.post')).default as never
  api.export = (await import('../server/api/export.get')).default as never
  s3Endpoint = await startFakeS3()
})

afterAll(async () => {
  vi.unstubAllGlobals()
  process.chdir(originalCwd)
  const { promise, resolve } = Promise.withResolvers<unknown>()
  server.close(resolve)
  await promise
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  process.env.PLUS_ENABLED = 'true'
  configureS3()
  Object.assign(s3, { failPut: false, failDelete: false })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  expect(s3.badSignatures).toBe(0)
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete process.env.PLUS_ENABLED
  for (const name of S3_ENV) delete process.env[name]
})

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('S3 signing', () => {
  it('matches the AWS Signature Version 4 examples', () => {
    const aws = { region: 'us-east-1', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' }
    const empty = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    expect(storage.signS3Request({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'),
      headers: { 'range': 'bytes=0-9', 'x-amz-content-sha256': empty, 'x-amz-date': '20130524T000000Z' },
      ...aws,
    })).toBe('AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41')
    expect(storage.signS3Request({
      method: 'GET',
      url: new URL('https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J'),
      headers: { 'x-amz-content-sha256': empty, 'x-amz-date': '20130524T000000Z' },
      ...aws,
    })).toMatch(/,Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7$/)
  })
})

describe('backup and restore', () => {
  it('restores into a clean account with the same records, links and sums', async () => {
    const u = addUser()
    seedAccount(u)
    const rows = dbRows(u)
    const sums = balances(u)
    const exported = (await api.export({ userId: u }) as AccountExportResponse).data
    const backup = await createBackup(u)

    // Every collection is in the archive with every field.
    const archive = archiveOf(backup.id)
    expect(archive.data).toEqual(exported)
    for (const [key, n] of Object.entries({ projects: 2, tasks: 2, routines: 1, routineCompletions: 2, routineStreaks: 1, contacts: 1, contactNotes: 1, libraryItems: 1, financeAccounts: 2, financeCategories: 1, transactions: 3 })) {
      expect(archive.data[key as keyof typeof archive.data], key).toHaveLength(n)
    }
    expect(archive.data.libraryItems[0]).toMatchObject({ favorite: true, title: 'Цитата' })
    expect(archive.data.projects.find(p => p.id === `${u}-proj`)).toMatchObject({ retainerRate: 1500.5, client: 'ООО' })

    for (const t of ACCOUNT_TABLES) sqlite.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(u)
    expect(balances(u)).toEqual([])

    const { counts } = await api.summary({ userId: u, params: { id: backup.id } }) as { counts: Record<string, number> }
    expect(counts).toMatchObject({ tasks: 2, transactions: 3, routineCompletions: 2 })
    const { safetyBackup } = await restore(u, backup.id) as { safetyBackup: BackupInfo }
    expect(safetyBackup.isSafety).toBe(true)

    expect(dbRows(u)).toEqual(rows)
    expect(balances(u)).toEqual(sums)
    expect(sums).toEqual([{ id: `${u}-a1`, balance: 100_000 - 123_456 - 50_001 }, { id: `${u}-a2`, balance: 50_001 + 9_999_999 }])
    expect(danglingLinks(u)).toBe(0)
    // The safety backup holds the empty state it replaced.
    expect(Object.values(archiveOf(safetyBackup.id).data).flat()).toEqual([])
  })

  it('undoes edits, deletions and additions', async () => {
    const u = addUser()
    seedAccount(u)
    const rows = dbRows(u)
    const backup = await createBackup(u)
    scramble(u)
    expect(dbRows(u)).not.toEqual(rows)

    await restore(u, backup.id)
    expect(dbRows(u)).toEqual(rows)
  })

  it('keeps passwords, passkeys, push subscriptions and payments out of backups and exports', async () => {
    const u = addUser()
    seedAccount(u)
    const backup = await createBackup(u)
    const stored = objects.get(objectFor(backup.id))!.toString('utf8')
    const exported = JSON.stringify(await api.export({ userId: u }))
    for (const text of [stored, exported]) {
      for (const secret of ['PASSWORD-HASH', 'PASSKEY-', 'PUSH-', 'BUYER-']) expect(text).not.toContain(secret)
    }
    expect(Object.keys(archiveOf(backup.id).data).sort()).toEqual(['contactNotes', 'contacts', 'financeAccounts', 'financeCategories',
      'libraryItems', 'projects', 'routineCompletions', 'routineStreaks', 'routines', 'tasks', 'transactions'])
  })

  it('a failure halfway through the restore changes nothing', async () => {
    const u = addUser()
    const other = addUser()
    seedAccount(u)
    const backup = await createBackup(u)
    scramble(u)
    // The other user now holds the id of a row restored late in the order.
    insert('library_items', { id: `${u}-l1`, user_id: other, content: 'чужое', created_at: 'x', updated_at: 'x' })
    const before = everything()

    expect(await rejection(() => restore(u, backup.id))).toMatchObject({ statusCode: 409, message: 'backup_restore_conflict' })
    expect(everything()).toEqual(before)
  })

  it('a failure inside the transaction rolls back every collection', () => {
    const u = addUser()
    seedAccount(u)
    const target = data.readAccountData(u)
    scramble(u)
    const before = everything()
    // The last collection carries a row that violates NOT NULL.
    const broken = { ...target, transactions: [...target.transactions, { ...target.transactions[0]!, id: `${u}-bad`, date: null }] }
    expect(() => data.restoreAccountData(u, broken, JSON.stringify(data.readAccountData(u)))).toThrow()
    expect(everything()).toEqual(before)
  })
})

describe('other users and shared projects', () => {
  function shareProject(projectId: string, owner: string, guest: string, permission: 'view' | 'edit') {
    insert('project_shares', { id: `share-${projectId}-${guest}`, project_id: projectId, owner_user_id: owner, shared_with_user_id: guest, permission, token: `tok-${projectId}-${guest}`, status: 'accepted', created_at: 'x' })
  }

  it('leaves foreign projects and other users out of the backup and untouched by the restore', async () => {
    const me = addUser()
    const owner = addUser()
    seedAccount(me)
    seedAccount(owner)
    shareProject(`${owner}-proj`, owner, me, 'edit')
    // My task inside the owner's project belongs to that project.
    insert('tasks', { id: `${me}-in-foreign`, user_id: me, project_id: `${owner}-proj`, title: 'в чужом', created_at: 'x', updated_at: 'x' })

    const backup = await createBackup(me)
    const archive = JSON.stringify(archiveOf(backup.id))
    expect(archive).not.toContain(owner)
    expect(archive).not.toContain(`${me}-in-foreign`)

    scramble(me)
    sqlite.prepare(`UPDATE tasks SET title = 'правка гостя' WHERE id = ?`).run(`${me}-in-foreign`)
    scramble(owner)
    const ownerRows = dbRows(owner)
    const shares = sqlite.prepare(`SELECT * FROM project_shares ORDER BY id`).all()

    await restore(me, backup.id)
    expect(dbRows(owner)).toEqual(ownerRows)
    expect(sqlite.prepare(`SELECT * FROM project_shares ORDER BY id`).all()).toEqual(shares)
    expect(sqlite.prepare(`SELECT title FROM tasks WHERE id = ?`).get(`${me}-in-foreign`)).toEqual({ title: 'правка гостя' })
  })

  it('does not delete a shared project from under its collaborators', async () => {
    const me = addUser()
    const guest = addUser()
    const backup = await createBackup(me)   // before the project existed
    seedAccount(me)
    seedAccount(guest)
    shareProject(`${me}-proj`, me, guest, 'edit')
    insert('tasks', { id: `${guest}-in-mine`, user_id: guest, project_id: `${me}-proj`, title: 'гость', created_at: 'x', updated_at: 'x' })
    const before = everything()

    expect(await rejection(() => restore(me, backup.id))).toMatchObject({ statusCode: 409, message: 'backup_restore_conflict' })
    expect(everything()).toEqual(before)
  })

  it('does not bring back a project whose old shares would grant access again', async () => {
    const me = addUser()
    const guest = addUser()
    seedAccount(me)
    const backup = await createBackup(me)
    shareProject(`${me}-proj`, me, guest, 'view')
    // Deleted the way the API does it: the share row is left behind.
    sqlite.prepare(`DELETE FROM transactions WHERE project_id = ?`).run(`${me}-proj`)
    sqlite.prepare(`DELETE FROM tasks WHERE project_id = ?`).run(`${me}-proj`)
    sqlite.prepare(`DELETE FROM projects WHERE id = ?`).run(`${me}-proj`)
    expect(permissions.getProjectPermission(guest, `${me}-proj`)).toBeNull()
    const before = everything()

    expect(await rejection(() => restore(me, backup.id))).toMatchObject({ statusCode: 409, message: 'backup_restore_conflict' })
    expect(everything()).toEqual(before)
    expect(permissions.getProjectPermission(guest, `${me}-proj`)).toBeNull()
  })

  it('restores a shared project that still exists without changing who can access it', async () => {
    const me = addUser()
    const guest = addUser()
    seedAccount(me)
    shareProject(`${me}-proj`, me, guest, 'view')
    const backup = await createBackup(me)
    sqlite.prepare(`UPDATE projects SET name = 'изменён' WHERE id = ?`).run(`${me}-proj`)
    const shares = sqlite.prepare(`SELECT * FROM project_shares ORDER BY id`).all()

    await restore(me, backup.id)
    expect(sqlite.prepare(`SELECT name FROM projects WHERE id = ?`).get(`${me}-proj`)).toEqual({ name: 'Ремонт' })
    expect(sqlite.prepare(`SELECT * FROM project_shares ORDER BY id`).all()).toEqual(shares)
    expect(permissions.getProjectPermission(guest, `${me}-proj`)).toBe('view')
  })

  it('another user can neither see, read nor restore my backup', async () => {
    const me = addUser()
    const stranger = addUser()
    seedAccount(me)
    seedAccount(stranger)
    const backup = await createBackup(me)
    const before = everything()

    expect((await api.list({ userId: stranger }) as { backups: BackupInfo[] }).backups).toEqual([])
    expect(await rejection(() => api.summary({ userId: stranger, params: { id: backup.id } }))).toMatchObject({ statusCode: 404, message: 'backup_not_found' })
    expect(await rejection(() => restore(stranger, backup.id))).toMatchObject({ statusCode: 404, message: 'backup_not_found' })
    expect(everything()).toEqual(before)
    expect(backupRows(stranger)).toEqual([])
  })
})

describe('refusals', () => {
  it('without S3 settings no backup is made and nothing is written to disk', async () => {
    const u = addUser()
    seedAccount(u)
    for (const name of S3_ENV) delete process.env[name]
    const files = () => readdirSync(workDir, { recursive: true, withFileTypes: true })
      .filter(f => f.isFile()).map(f => relative(workDir, join(f.parentPath, f.name))).sort()
    const filesBefore = files()
    const objectsBefore = objects.size

    expect(await rejection(() => api.create({ userId: u }))).toMatchObject({ statusCode: 503, message: 'backups_unavailable' })
    expect(await rejection(() => api.list({ userId: u }))).toMatchObject({ statusCode: 503, message: 'backups_unavailable' })
    expect(await service.runDailyBackups()).toBe(0)
    expect(backupRows(u)).toEqual([])
    expect(objects.size).toBe(objectsBefore)
    expect(files()).toEqual(filesBefore)
    expect(files().every(f => f.startsWith('.data'))).toBe(true)
    expect(ent.getPlusStatus(u).backupsAvailable).toBe(false)
  })

  it('a failed safety backup stops the restore', async () => {
    const u = addUser()
    seedAccount(u)
    const backup = await createBackup(u)
    scramble(u)
    const rows = dbRows(u)
    s3.failPut = true

    expect(await rejection(() => restore(u, backup.id))).toMatchObject({ statusCode: 502, message: 'backup_storage_error' })
    expect(dbRows(u)).toEqual(rows)
    expect(backupRows(u).map(r => [r.is_safety, r.status])).toEqual([[0, 'ready'], [1, 'failed']])
    expect((await api.list({ userId: u }) as { backups: BackupInfo[] }).backups.map(b => b.id)).toEqual([backup.id])
  })

  it('requires confirmation', async () => {
    const u = addUser()
    const backup = await createBackup(u)
    for (const body of [undefined, {}, { confirm: 'true' }]) {
      expect(await rejection(() => api.restore({ userId: u, params: { id: backup.id }, body })))
        .toMatchObject({ statusCode: 400, message: 'backup_confirmation_required' })
    }
    expect(backupRows(u)).toHaveLength(1)
  })

  it.each([
    ['corrupted', (bytes: Buffer) => { bytes[10] = bytes[10]! ^ 1; return { bytes } }],
    ['truncated', (bytes: Buffer) => ({ bytes: bytes.subarray(0, bytes.length - 5) })],
    ['a newer format version', (bytes: Buffer) => {
      const archive = JSON.parse(bytes.toString('utf8'))
      return { bytes: Buffer.from(JSON.stringify({ ...archive, version: 2 })), resign: true }
    }],
    ['another user\'s archive', (bytes: Buffer) => {
      const text = bytes.toString('utf8')
      const owner = JSON.parse(text).userId as string
      return { bytes: Buffer.from(text.replaceAll(owner, 'someone-else')), resign: true }
    }],
    ['an archive with an unknown field', (bytes: Buffer) => {
      const archive = JSON.parse(bytes.toString('utf8'))
      archive.data.tasks[0].passwordHash = 'x'
      return { bytes: Buffer.from(JSON.stringify(archive)), resign: true }
    }],
  ])('rejects %s backup without touching data', async (_, tamper) => {
    const u = addUser()
    seedAccount(u)
    const backup = await createBackup(u)
    scramble(u)
    const before = everything()
    const key = objectFor(backup.id)
    const { bytes, resign } = tamper(Buffer.from(objects.get(key)!)) as { bytes: Buffer; resign?: boolean }
    objects.set(key, bytes)
    // Even with matching metadata the content itself is checked.
    if (resign) {
      sqlite.prepare(`UPDATE backups SET size_bytes = ?, sha256 = ? WHERE id = ?`)
        .run(bytes.length, createHash('sha256').update(bytes).digest('hex'), backup.id)
    }

    expect(await rejection(() => restore(u, backup.id))).toMatchObject({ statusCode: 502, message: 'backup_storage_error' })
    expect(everything()).toEqual(before)
    expect(backupRows(u).filter(r => r.is_safety)).toEqual([])
  })

  it('restores a backup taken before a column existed, using the column default', async () => {
    const u = addUser()
    seedAccount(u)
    const backup = await createBackup(u)
    const key = objectFor(backup.id)
    const archive = JSON.parse(objects.get(key)!.toString('utf8'))
    for (const task of archive.data.tasks) {
      delete task.recurrence
      delete task.recurrenceInterval
    }
    for (const routine of archive.data.routines) delete routine.category
    const bytes = Buffer.from(JSON.stringify(archive))
    objects.set(key, bytes)
    sqlite.prepare(`UPDATE backups SET size_bytes = ?, sha256 = ? WHERE id = ?`)
      .run(bytes.length, createHash('sha256').update(bytes).digest('hex'), backup.id)

    await restore(u, backup.id)
    expect(sqlite.prepare(`SELECT recurrence FROM tasks WHERE user_id = ?`).pluck().all(u)).toEqual([null, null])
    expect(sqlite.prepare(`SELECT recurrence_interval FROM tasks WHERE user_id = ?`).pluck().all(u)).toEqual([1, 1])
    expect(sqlite.prepare(`SELECT category FROM routines WHERE user_id = ?`).pluck().all(u)).toEqual(['General'])
  })

  it('rejects a backup row written with another format version', async () => {
    const u = addUser()
    const backup = await createBackup(u)
    sqlite.prepare(`UPDATE backups SET format_version = 2 WHERE id = ?`).run(backup.id)
    expect(await rejection(() => restore(u, backup.id))).toMatchObject({ statusCode: 502, message: 'backup_storage_error' })
  })
})

describe('subscription and retention', () => {
  it('after the subscription ends old backups stay readable and restorable, new ones are not made', async () => {
    const u = addUser({ trialStartedAt: T0 - DAY })
    seedAccount(u)
    const backup = await createBackup(u)
    const rows = dbRows(u)

    vi.setSystemTime(T0 + PLUS_LIMITS.trialMs)
    expect(ent.getAccess(u).allowed).toBe(false)
    scramble(u)
    expect(await rejection(() => api.create({ userId: u }))).toMatchObject({ statusCode: 402, message: 'plus_required' })
    expect(await service.runDailyBackups()).toBe(0)
    expect((await api.list({ userId: u }) as { backups: BackupInfo[] }).backups.map(b => b.id)).toEqual([backup.id])
    await api.summary({ userId: u, params: { id: backup.id } })

    const { safetyBackup } = await restore(u, backup.id) as { safetyBackup: BackupInfo }
    expect(dbRows(u)).toEqual(rows)
    expect(safetyBackup.isSafety).toBe(true)
  })

  it('a user who never started the trial gets no backups', async () => {
    const u = addUser({ trialStartedAt: null })
    expect(await rejection(() => api.create({ userId: u }))).toMatchObject({ statusCode: 402, message: 'plus_required' })
  })

  it('takes one daily backup per user with access', async () => {
    sqlite.prepare(`DELETE FROM backups`).run()
    const trial = addUser()
    const subscriber = addUser({ trialStartedAt: T0 - 100 * DAY })
    sqlite.prepare(`INSERT INTO subscriptions (id, user_id, status, period_ends_at, created_at, updated_at) VALUES ('sub-daily', ?, 'active', ?, 1, 1)`)
      .run(subscriber, T0 + 10 * DAY)
    const lapsed = addUser({ trialStartedAt: T0 - 100 * DAY })
    const never = addUser({ trialStartedAt: null })
    const others = sqlite.prepare(`SELECT id FROM users WHERE id NOT IN (?, ?, ?, ?)`).pluck().all(trial, subscriber, lapsed, never) as string[]
    const othersWithAccess = others.filter(id => ent.getAccess(id).allowed && ent.getAccess(id).state !== 'trial_available').length

    expect(await service.runDailyBackups()).toBe(2 + othersWithAccess)
    expect(await service.runDailyBackups()).toBe(0)
    vi.setSystemTime(T0 + 12 * 60 * 60 * 1000)
    expect(await service.runDailyBackups()).toBe(0)
    vi.setSystemTime(T0 + DAY)
    expect(await service.runDailyBackups()).toBeGreaterThanOrEqual(2)
    expect(backupRows(trial)).toHaveLength(2)
    expect(backupRows(subscriber)).toHaveLength(2)
    expect(backupRows(lapsed)).toEqual([])
    expect(backupRows(never)).toEqual([])
  })

  it('deletes backups past retention and keeps rows whose object could not be deleted', async () => {
    const u = addUser()
    const old = await createBackup(u)
    vi.setSystemTime(T0 + 10 * DAY)
    const fresh = await createBackup(u)

    vi.setSystemTime(T0 + PLUS_LIMITS.backupRetentionMs)
    expect(await rejection(() => api.summary({ userId: u, params: { id: old.id } }))).toMatchObject({ statusCode: 404 })
    s3.failDelete = true
    await service.deleteExpiredBackups()
    expect(backupRows(u).map(r => r.id)).toEqual([old.id, fresh.id])

    s3.failDelete = false
    const oldKey = objectFor(old.id)
    await service.deleteExpiredBackups()
    expect(backupRows(u).map(r => r.id)).toEqual([fresh.id])
    expect(objects.has(oldKey)).toBe(false)
    expect(objects.has(objectFor(fresh.id))).toBe(true)
  })
})

describe('export', () => {
  it('is free and works with Plus disabled and no storage', async () => {
    delete process.env.PLUS_ENABLED
    for (const name of S3_ENV) delete process.env[name]
    const u = addUser({ trialStartedAt: null })
    seedAccount(u)
    const result = await api.export({ userId: u }) as AccountExportResponse
    expect(result.version).toBe(1)
    expect(result.exportedAt).toBe(new Date(T0).toISOString())
    expect(result.data.transactions.map(x => x.amountMinor)).toEqual([123_456, 50_001, 9_999_999])
    expect(result.data.routines[0]).toMatchObject({ active: false, repeatDays: '[1,3,5]' })
    expect(Object.values(result.data).flat().every(row => row.userId === u)).toBe(true)
    expect(await rejection(() => api.list({ userId: u }))).toMatchObject({ statusCode: 503 })
  })
})
