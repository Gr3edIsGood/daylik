/**
 * Undoable deletions.
 *
 * Every undoable delete takes a snapshot of the affected rows (whole rows,
 * including rowid) into `deletion_undo` in the same transaction that removes
 * them. For 60 s the user can restore them with the original ids, order and
 * relations; the interface shows a 10 s window, the remaining margin absorbs
 * hover/blur pauses and slow networks.
 *
 * Nothing here is exposed in reads, exports or backups (Daylik+): a deleted
 * row is simply absent, so no query has to filter "marked" rows.
 */
import { db } from '../db/index'
import { getProjectPermission } from './permissions'
import { isPushConfigured, sendPush } from './push'
import { eq } from 'drizzle-orm'
import { pushSubscriptions, users } from '../db/schema'

const sqlite = db.$client

/** Hard server-side lifetime of a snapshot; the visible countdown is 10 s. */
export const UNDO_LIFETIME_MS = 60_000

export type UndoKind =
  | 'task' | 'project' | 'routine' | 'contact' | 'contact_note'
  | 'library' | 'transaction' | 'category' | 'account' | 'share'

/**
 * Tables each kind touches, children first (deletion order). `by` selects the
 * linking column: `id` = the row itself, others = the foreign key to the target.
 */
const PLANS: Record<UndoKind, Array<{ table: string; by: 'id' | 'project' | 'routine' | 'contact' }>> = {
  task:         [{ table: 'tasks',             by: 'id' }],
  project:      [{ table: 'project_shares',    by: 'project' }, { table: 'tasks', by: 'project' }, { table: 'projects', by: 'id' }],
  routine:      [{ table: 'routine_completions', by: 'routine' }, { table: 'routine_streaks', by: 'routine' }, { table: 'routines', by: 'id' }],
  contact:      [{ table: 'contact_notes',     by: 'contact' }, { table: 'contacts', by: 'id' }],
  contact_note: [{ table: 'contact_notes',     by: 'id' }],
  library:      [{ table: 'library_items',     by: 'id' }],
  transaction:  [{ table: 'transactions',      by: 'id' }],
  category:     [{ table: 'finance_categories', by: 'id' }],
  account:      [{ table: 'finance_accounts',  by: 'id' }],
  share:        [{ table: 'project_shares',    by: 'id' }],
}

const undoError = (statusCode: number, code: string, data?: Record<string, unknown>) =>
  createError({ statusCode, statusMessage: code, message: code, data: { code, ...data } })

/**
 * Snapshot rows come from raw `SELECT *`, so their keys are the DDL column
 * names, never the drizzle field names. One lookup keeps that assumption in
 * one place.
 */
function readField(row: Record<string, unknown>, name: string): unknown {
  return row[name]
}

interface SnapshotTable { table: string; rows: Array<Record<string, unknown>> }
interface UndoRow {
  id: string; userId: string; kind: UndoKind; targetId: string
  payload: string | null; createdAt: number; expiresAt: number
  restoredAt: number | null; pushSentAt: number | null
}

// Raw SQL: alias the DDL column names to the camelCase the code reads.
const UNDO_COLUMNS = `id, user_id AS userId, kind, target_id AS targetId, payload,
  created_at AS createdAt, expires_at AS expiresAt, restored_at AS restoredAt, push_sent_at AS pushSentAt`

function getUndoRow(id: string): UndoRow | undefined {
  return sqlite.prepare(`SELECT ${UNDO_COLUMNS} FROM deletion_undo WHERE id = ?`).get(id) as UndoRow | undefined
}

/**
 * Snapshots and deletes the rows of one deletion in a single IMMEDIATE
 * transaction. Ownership must be checked by the caller (each endpoint keeps
 * its own rules); an unknown target leaves nothing to undo, so callers check
 * existence first and turn an empty snapshot into a 404.
 */
export function deleteWithUndo(userId: string, kind: UndoKind, targetId: string, undoId: string): { undoId: string } {
  const plan = PLANS[kind]
  const at = Date.now()
  sqlite.transaction(() => {
    const payload: SnapshotTable[] = []
    for (const step of plan) {
      const where = step.by === 'id' ? 'id = ?' : `${step.by}_id = ?`
      const rows = sqlite.prepare(`SELECT rowid AS _rowid, * FROM ${step.table} WHERE ${where}`)
        .all(targetId) as Record<string, unknown>[]
      payload.push({ table: step.table, rows })
      sqlite.prepare(`DELETE FROM ${step.table} WHERE ${where}`).run(targetId)
    }
    if (!payload.some(({ rows }) => rows.length)) {
      // The caller has already checked existence; this only guards against a
      // race — undoing nothing would fabricate an undo button.
      throw undoError(404, 'undo.not_found')
    }
    sqlite.prepare(`INSERT INTO deletion_undo (id, user_id, kind, target_id, payload, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(undoId, userId, kind, targetId, JSON.stringify(payload), at, at + UNDO_LIFETIME_MS)
  }).immediate()
  void purgeExpired()
  return { undoId }
}

/**
 * Restores the snapshot: parents before children, with the original rowid when
 * it is still free (a new row may have claimed it — the row then keeps the top
 * of its list only client-side, which re-inserts at the old index anyway).
 */
export function restoreDeletion(userId: string, undoId: string): { ok: true; kind: UndoKind; targetId: string; alreadyRestored?: boolean } {
  const row = getUndoRow(undoId)
  if (!row || row.userId !== userId) throw undoError(404, 'undo.not_found')
  if (row.restoredAt) return { ok: true, kind: row.kind as UndoKind, targetId: row.targetId, alreadyRestored: true }
  if (row.expiresAt <= Date.now()) throw undoError(410, 'undo.expired')

  const kind = row.kind as UndoKind
  const payload = JSON.parse(row.payload!) as SnapshotTable[]

  // "Upward" relations are checked before anything is written: a row cannot
  // come back to a parent that is still deleted.
  if (kind === 'task' || kind === 'share') {
    const firstRow = payload[0]?.rows[0]
    if (!firstRow) throw undoError(409, 'undo.conflict')
    const projectId = String(readField(firstRow, 'project_id'))
    if (!sqlite.prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId)) {
      throw undoError(409, 'undo.parent_project_deleted')
    }
    // The deleter may have lost their share between the delete and the undo.
    if (kind === 'task') {
      const taskUserId = String(readField(firstRow, 'user_id'))
      if (projectId.startsWith('inbox-')) {
        // Inbox tasks have no projects row; only their own author restores them.
        if (taskUserId !== userId) throw undoError(403, 'undo.no_access')
      }
      else {
        const perm = getProjectPermission(userId, projectId)
        if (!perm || (taskUserId !== userId && perm !== 'owner')) throw undoError(403, 'undo.no_access')
      }
    }
  }
  if (kind === 'contact_note') {
    const firstRow = payload[0]?.rows[0]
    if (!firstRow) throw undoError(409, 'undo.conflict')
    const contactId = String(readField(firstRow, 'contact_id'))
    if (!sqlite.prepare('SELECT 1 FROM contacts WHERE id = ?').get(contactId)) {
      throw undoError(409, 'undo.parent_contact_deleted')
    }
  }

  sqlite.transaction(() => {
    for (const { table, rows } of [...payload].reverse()) {
      const first = rows[0]
      if (!first) continue
      const cols = Object.keys(first).filter(k => k !== '_rowid')
      const withRowid = sqlite.prepare(
        `INSERT INTO ${table} (rowid, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`)
      const withoutRowid = sqlite.prepare(
        `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
      // better-sqlite3 binds a fixed set of JS types; snapshot values came
      // out of this very database, so they are exactly those types.
      type Bindable = Parameters<typeof withoutRowid.run>
      for (const r of rows) {
        const values = cols.map(k => r[k]) as Bindable
        const taken = sqlite.prepare(`SELECT 1 FROM ${table} WHERE rowid = ?`).get(r._rowid)
        try {
          if (taken) withoutRowid.run(...values)
          else withRowid.run(Number(r._rowid), ...values)
        }
        catch (err) {
          if (err instanceof Error && 'code' in err && String(err.code).startsWith('SQLITE_CONSTRAINT')) {
            throw undoError(409, 'undo.conflict')
          }
          throw err
        }
      }
    }
    removeBootstrapDuplicates(userId, kind, row.createdAt)
    sqlite.prepare('UPDATE deletion_undo SET restored_at = ?, payload = NULL WHERE id = ?').run(Date.now(), undoId)
  }).immediate()
  void purgeExpired()
  return { ok: true, kind, targetId: row.targetId }
}

/**
 * The finance GET re-seeds a starter account/category set whenever the user
 * has none. After an undo that would leave two "Cash" accounts or duplicate
 * starter categories: drop the seeds created after the deletion that nothing
 * references.
 */
function removeBootstrapDuplicates(userId: string, kind: UndoKind, undoCreatedAt: number): void {
  if (kind !== 'account' && kind !== 'category') return
  const table = kind === 'account' ? 'finance_accounts' : 'finance_categories'
  const txTable = 'transactions'
  const undoIso = new Date(undoCreatedAt).toISOString()
  const seeded = sqlite.prepare(
    `SELECT t.id FROM ${table} t
     WHERE t.user_id = ? AND t.slug IS NOT NULL AND t.created_at >= ?
       AND t.id NOT IN (SELECT target_id FROM deletion_undo WHERE kind = ?)
       AND NOT EXISTS (SELECT 1 FROM ${txTable} WHERE user_id = ? AND (account_id = t.id OR to_account_id = t.id OR category_id = t.id))`)
    .all(userId, undoIso, kind, userId) as { id: string }[]
  for (const { id } of seeded) {
    sqlite.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id)
  }
}

/**
 * Finalizes expired snapshots: undone rows are deleted outright; an expired
 * (never restored) project deletion is announced to the members it used to be
 * shared with, at most once, before the snapshot is dropped.
 */
export async function purgeExpired(): Promise<void> {
  const at = Date.now()
  const expired = sqlite.prepare(
    `SELECT ${UNDO_COLUMNS} FROM deletion_undo WHERE expires_at <= ?`).all(at) as UndoRow[]
  for (const row of expired) {
    if (row.restoredAt || row.kind !== 'project') continue
    // Claim before the network: a parallel tick, a slow provider or a failing
    // subscription must not send the deletion twice.
    const claimed = sqlite.prepare(
      'UPDATE deletion_undo SET push_sent_at = ? WHERE id = ? AND push_sent_at IS NULL').run(at, row.id)
    if (!claimed.changes) continue
    if (!isPushConfigured()) continue
    try {
      const payload = JSON.parse(row.payload!) as SnapshotTable[]
      const shares = payload.find(p => p.table === 'project_shares')?.rows ?? []
      const project = payload.find(p => p.table === 'projects')?.rows[0]
      const projectName = project ? String(readField(project, 'name') ?? '') : ''
      const memberIds = new Set(shares
        .map(s => readField(s, 'shared_with_user_id'))
        .filter((uid): uid is string => Boolean(uid) && uid !== row.userId))
      const owner = sqlite.prepare('SELECT username, display_name AS displayName FROM users WHERE id = ?').get(row.userId) as
        { username: string; displayName?: string } | undefined
      const ownerName = owner?.displayName || owner?.username || 'Someone'
      for (const memberId of memberIds) {
        const subs = db.select().from(pushSubscriptions)
          .where(eq(pushSubscriptions.userId, memberId)).all()
        for (const sub of subs) {
          await sendPush(sub, {
            title:  projectName || 'Daylik',
            body:   `${ownerName} deleted the project "${projectName}"`,
            tag:    `project-deleted-${row.targetId}`,
            url:    '/',
          })
        }
      }
    }
    catch (err) {
      // The push is already marked sent; a failed round is not retried, the
      // members' apps lose the project by their next sync anyway.
      console.warn('[undo] project-deletion push failed:', err)
    }
  }
  sqlite.prepare('DELETE FROM deletion_undo WHERE expires_at <= ?').run(at)
}

/** Users whose apps must refresh after a restore, and the resources to reload. */
export function notifyRestored(userId: string, kind: UndoKind, targetId: string): void {
  const touch = (uid: string, ...resources: string[]) => {
    for (const resource of resources) broadcastSync(uid, resource)
  }
  switch (kind) {
    case 'task': {
      const task = sqlite.prepare('SELECT user_id, project_id FROM tasks WHERE id = ?').get(targetId) as
        { user_id: string; project_id: string } | undefined
      if (!task) return
      touch(userId, 'tasks')
      if (task.user_id !== userId) touch(task.user_id, 'tasks')
      for (const uid of projectMemberIds(task.project_id)) if (uid !== userId) touch(uid, 'tasks')
      return
    }
    case 'project': {
      for (const uid of projectMemberIds(targetId)) touch(uid, 'projects', 'tasks')
      touch(userId, 'projects', 'tasks')
      return
    }
    case 'share': {
      const share = sqlite.prepare('SELECT owner_user_id, shared_with_user_id FROM project_shares WHERE id = ?').get(targetId) as
        { owner_user_id: string; shared_with_user_id: string | null } | undefined
      if (!share) return
      touch(share.owner_user_id, 'projects', 'tasks')
      if (share.shared_with_user_id) touch(share.shared_with_user_id, 'projects', 'tasks')
      return
    }
    case 'routine':        touch(userId, 'routines'); return
    case 'contact':        touch(userId, 'contacts'); return
    case 'contact_note':   touch(userId, 'contacts'); return
    case 'library':        touch(userId, 'library');  return
    case 'transaction':    touch(userId, 'finance');  return
    case 'category':       touch(userId, 'finance');  return
    case 'account':        touch(userId, 'finance');  return
  }
}

/** Owner + accepted members; the project itself must exist. */
export function projectMemberIds(projectId: string): string[] {
  const project = sqlite.prepare('SELECT user_id FROM projects WHERE id = ?').get(projectId) as
    { user_id: string } | undefined
  if (!project) return []
  const ids = [project.user_id]
  for (const s of sqlite.prepare(
    'SELECT shared_with_user_id FROM project_shares WHERE project_id = ? AND status = \'accepted\'').all(projectId) as
    { shared_with_user_id: string | null }[]) {
    if (s.shared_with_user_id) ids.push(s.shared_with_user_id)
  }
  return ids
}
