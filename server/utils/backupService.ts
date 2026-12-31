import { createHash, randomUUID } from 'node:crypto'
import { and, asc, desc, eq, gt, lte, or, sql } from 'drizzle-orm'
import { PLUS_LIMITS, type AccountDataCounts, type BackupInfo } from '../../shared/plus'
import { db } from '../db/index'
import { backups, subscriptions, users } from '../db/schema'
import {
  BACKUP_FORMAT_VERSION,
  BackupRestoreConflict,
  countAccountData,
  parseBackupArchive,
  readAccountData,
  restoreAccountData,
  type BackupArchive,
} from './backupData'
import { backupStorage, type BackupStorage } from './backupStorage'
import { getAccess, isPlusEnabled } from './entitlements'
import { getProjectUserIds } from './permissions'
import { broadcastSync } from './syncManager'

type BackupRow = typeof backups.$inferSelect

const backupError = (statusCode: number, message: string) => createError({ statusCode, message })

const toInfo = (row: BackupRow): BackupInfo => ({
  id: row.id,
  createdAt: new Date(row.createdAt).toISOString(),
  expiresAt: new Date(row.expiresAt).toISOString(),
  isSafety: row.isSafety,
  sizeBytes: row.sizeBytes ?? 0,
})

/** Storage for backup requests; 503 when Plus is off or storage is not configured. */
function requireStorage(): BackupStorage {
  const storage = isPlusEnabled() ? backupStorage() : null
  if (!storage) throw backupError(503, 'backups_unavailable')
  return storage
}

/** Plus states that keep taking new backups: a started trial or a subscription with access. */
function takesNewBackups(userId: string, now: number): boolean {
  const access = getAccess(userId, now)
  return access.allowed && access.state !== 'trial_available'
}

export function listBackups(userId: string, now = Date.now()): BackupInfo[] {
  requireStorage()
  return db.select().from(backups)
    .where(and(eq(backups.userId, userId), eq(backups.status, 'ready'), gt(backups.expiresAt, now)))
    .orderBy(desc(backups.createdAt)).all()
    .map(toInfo)
}

/** A ready, unexpired backup of this user; 404 for anyone else's. */
function ownBackup(userId: string, id: string, now: number): BackupRow {
  const row = db.select().from(backups)
    .where(and(eq(backups.id, id), eq(backups.userId, userId), eq(backups.status, 'ready'), gt(backups.expiresAt, now)))
    .get()
  if (!row) throw backupError(404, 'backup_not_found')
  return row
}

export function backupSummary(userId: string, id: string, now = Date.now()) {
  requireStorage()
  const row = ownBackup(userId, id, now)
  return { backup: toInfo(row), counts: JSON.parse(row.counts!) as AccountDataCounts }
}

/** Uploads the account's current data. Returns the backup and the data's serialized form. */
async function writeBackup(storage: BackupStorage, userId: string, isSafety: boolean, now: number) {
  const data = readAccountData(userId)
  const archive: BackupArchive = { version: BACKUP_FORMAT_VERSION, exportedAt: new Date(now).toISOString(), userId, data }
  const bytes = Buffer.from(JSON.stringify(archive))
  const id = randomUUID()
  const row: BackupRow = {
    id,
    userId,
    storageKey: `backups/${userId}/${id}.json`,
    status: 'pending',
    isSafety,
    formatVersion: BACKUP_FORMAT_VERSION,
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    counts: JSON.stringify(countAccountData(data)),
    createdAt: now,
    expiresAt: now + PLUS_LIMITS.backupRetentionMs,
  }
  db.insert(backups).values(row).run()
  try {
    await storage.put(row.storageKey, bytes)
  }
  catch (err) {
    db.update(backups).set({ status: 'failed' }).where(eq(backups.id, id)).run()
    console.error('[backups] upload failed', err)
    throw backupError(502, 'backup_storage_error')
  }
  db.update(backups).set({ status: 'ready' }).where(eq(backups.id, id)).run()
  return { backup: toInfo({ ...row, status: 'ready' }), data }
}

/** Manual backup; needs a running trial or subscription. */
export async function createBackup(userId: string, now = Date.now()): Promise<BackupInfo> {
  const storage = requireStorage()
  if (!takesNewBackups(userId, now)) throw backupError(402, 'plus_required')
  return (await writeBackup(storage, userId, false, now)).backup
}

/**
 * Restores a backup: download and verify it, take a safety backup (whatever
 * the subscription), then replace the user's data in one transaction.
 */
export async function restoreBackup(userId: string, id: string, confirm: unknown, now = Date.now()): Promise<BackupInfo> {
  const storage = requireStorage()
  if (confirm !== true) throw backupError(400, 'backup_confirmation_required')
  const row = ownBackup(userId, id, now)

  let bytes: Uint8Array
  try {
    bytes = await storage.get(row.storageKey)
  }
  catch (err) {
    console.error('[backups] download failed', err)
    throw backupError(502, 'backup_storage_error')
  }
  let target
  try {
    if (row.formatVersion !== BACKUP_FORMAT_VERSION || bytes.length !== row.sizeBytes
      || createHash('sha256').update(bytes).digest('hex') !== row.sha256) {
      throw new Error('Backup archive does not match its checksum or format')
    }
    target = parseBackupArchive(bytes, userId)
  }
  catch (err) {
    console.error('[backups] unreadable archive', row.id, err)
    throw backupError(502, 'backup_storage_error')
  }

  const safety = await writeBackup(storage, userId, true, now)
  try {
    restoreAccountData(userId, target, JSON.stringify(safety.data))
  }
  catch (err) {
    if (err instanceof BackupRestoreConflict) throw backupError(409, 'backup_restore_conflict')
    throw err
  }

  for (const resource of ['projects', 'routines', 'contacts', 'library', 'finance']) broadcastSync(userId, resource)
  const projectIds = new Set([...safety.data.projects, ...target.projects].map(p => p.id as string))
  const notified = new Set([userId, ...[...projectIds].flatMap(getProjectUserIds)])
  for (const uid of notified) broadcastSync(uid, 'tasks')
  return safety.backup
}

// ─── Scheduled work ──────────────────────────────────────────────────────────

const HOUR_MS = 60 * 60 * 1000
/** The scheduler runs hourly; an hour's slack keeps the daily backup from drifting later each day. */
const DAILY_INTERVAL_MS = 23 * HOUR_MS

/** Takes a daily backup for every user with Plus access whose last one is a day old. */
export async function runDailyBackups(now = Date.now()): Promise<number> {
  if (!isPlusEnabled()) return 0
  const storage = backupStorage()
  if (!storage) return 0
  // Candidates: started trials and anyone with a subscription; getAccess decides.
  const candidates = db.selectDistinct({ id: users.id }).from(users)
    .leftJoin(subscriptions, eq(subscriptions.userId, users.id))
    .where(or(sql`${users.trialStartedAt} IS NOT NULL`, sql`${subscriptions.id} IS NOT NULL`))
    .orderBy(asc(users.id)).all()
  let created = 0
  for (const { id: userId } of candidates) {
    if (!takesNewBackups(userId, now)) continue
    const recent = db.select({ id: backups.id }).from(backups)
      .where(and(eq(backups.userId, userId), eq(backups.isSafety, false),
        eq(backups.status, 'ready'), gt(backups.createdAt, now - DAILY_INTERVAL_MS)))
      .get()
    if (recent) continue
    try {
      await writeBackup(storage, userId, false, now)
      created++
    }
    catch (err) {
      console.error('[backups] daily backup failed', userId, err)
    }
  }
  return created
}

/** Deletes archives past retention, and their rows once the object is gone. */
export async function deleteExpiredBackups(now = Date.now()): Promise<number> {
  const expired = db.select().from(backups).where(lte(backups.expiresAt, now)).all()
  if (!expired.length) return 0
  const storage = backupStorage()
  if (!storage) return 0
  let deleted = 0
  for (const row of expired) {
    try {
      await storage.delete(row.storageKey)
      db.delete(backups).where(eq(backups.id, row.id)).run()
      deleted++
    }
    catch (err) {
      console.error('[backups] delete failed', row.id, err)
    }
  }
  return deleted
}
