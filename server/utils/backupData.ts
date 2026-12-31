import { getTableColumns, getTableName } from 'drizzle-orm'
import { z } from 'zod'
import type { AccountDataCollection, AccountDataCounts, AccountExportResponse } from '../../shared/plus'
import { db } from '../db/index'
import * as schema from '../db/schema'

/**
 * The user's own account data, as exported and backed up. Credentials,
 * passkeys, sessions, push subscriptions, billing rows and share grants are
 * not part of it. Tasks the user added to someone else's shared project
 * belong to that project and are left out too.
 */

export const BACKUP_FORMAT_VERSION = 1

// Parents before children: rows are inserted in this order and deleted in reverse.
const tables = {
  projects: schema.projects,
  routines: schema.routines,
  contacts: schema.contacts,
  financeAccounts: schema.financeAccounts,
  financeCategories: schema.financeCategories,
  tasks: schema.tasks,
  routineCompletions: schema.routineCompletions,
  routineStreaks: schema.routineStreaks,
  contactNotes: schema.contactNotes,
  libraryItems: schema.libraryItems,
  transactions: schema.transactions,
} satisfies Record<AccountDataCollection, unknown>

const collections = (Object.keys(tables) as AccountDataCollection[]).map(key => ({
  key,
  table: getTableName(tables[key]),
  columns: Object.entries(getTableColumns(tables[key])),
}))

const sqlite = db.$client

export type AccountData = AccountExportResponse['data']
type Row = AccountData[AccountDataCollection][number]

/**
 * Projects the user does not own but may hold tasks in. A project deleted by
 * its owner still counts while a share to it remains.
 */
const FOREIGN_PROJECTS = `
  SELECT id FROM projects WHERE user_id <> @userId
  UNION SELECT project_id FROM project_shares
    WHERE owner_user_id <> @userId AND project_id NOT IN (SELECT id FROM projects)`

const ownRows = (key: AccountDataCollection) =>
  key === 'tasks' ? `user_id = @userId AND project_id NOT IN (${FOREIGN_PROJECTS})` : 'user_id = @userId'

/** Reads every collection in one snapshot, rows sorted by id, in the API's field names. */
export function readAccountData(userId: string): AccountData {
  const read = () => Object.fromEntries(collections.map(({ key, table, columns }) => {
    const projection = columns.map(([field, column]) => `${column.name} AS "${field}"`).join(', ')
    const rows = sqlite.prepare(`SELECT ${projection} FROM ${table} WHERE ${ownRows(key)} ORDER BY id`)
      .all({ userId }) as Row[]
    for (const [field, column] of columns) {
      if (column.dataType === 'boolean') for (const row of rows) row[field] = Boolean(row[field])
    }
    return [key, rows]
  })) as AccountData
  return sqlite.transaction(read)()
}

export function exportAccountData(userId: string): AccountExportResponse {
  return { version: BACKUP_FORMAT_VERSION, exportedAt: new Date().toISOString(), data: readAccountData(userId) }
}

export function countAccountData(data: AccountData): AccountDataCounts {
  return Object.fromEntries(collections.map(({ key }) => [key, data[key].length])) as AccountDataCounts
}

/** The stored archive: the export plus its owner, so a misfiled archive is refused. */
export interface BackupArchive extends AccountExportResponse { userId: string }

// A column added after the backup was taken gets its default, so retained backups stay restorable.
const columnSchema = ({ dataType, columnType, notNull, hasDefault, default: fallback }: (typeof collections)[number]['columns'][number][1]) => {
  const value: z.ZodType = dataType === 'boolean' ? z.boolean()
    : dataType === 'number' ? (columnType === 'SQLiteInteger' ? z.int() : z.number())
      : z.string()
  if (!notNull) return value.nullable().default(null)
  return hasDefault ? value.default(fallback as never) : value
}

const archiveSchema = z.object({
  version: z.literal(BACKUP_FORMAT_VERSION),
  userId: z.string(),
  exportedAt: z.string(),
  data: z.strictObject(Object.fromEntries(collections.map(({ key, columns }) => [
    key,
    z.array(z.strictObject(Object.fromEntries(columns.map(([field, column]) => [field, columnSchema(column)])))),
  ]))),
})

/** Parses an archive and checks its version, owner and every row against the schema. */
export function parseBackupArchive(bytes: Uint8Array, userId: string): AccountData {
  const archive = archiveSchema.parse(JSON.parse(Buffer.from(bytes).toString('utf8')))
  const data = archive.data as AccountData
  if (archive.userId !== userId) throw new Error('Backup belongs to another user')
  for (const { key } of collections) {
    const ids = new Set(data[key].map(row => row.id))
    if (ids.size !== data[key].length || data[key].some(row => row.userId !== userId)) {
      throw new Error(`Invalid backup rows in ${key}`)
    }
  }
  return data
}

/** The restore would touch other users' data or grants, or the account changed meanwhile. */
export class BackupRestoreConflict extends Error {}

/**
 * Replaces the user's own data with `target` in one transaction.
 * `expected` is the serialized data the safety backup holds: if the account
 * changed after it was taken, nothing is restored.
 */
export function restoreAccountData(userId: string, target: AccountData, expected: string): void {
  try {
    sqlite.transaction(() => {
      const current = readAccountData(userId)
      if (JSON.stringify(current) !== expected) throw new BackupRestoreConflict('Account changed during restore')

      // A pending undo would insert pre-restore rows over the restored data,
      // so a backup restore cancels everything the user could still undo.
      sqlite.prepare('DELETE FROM deletion_undo WHERE user_id = @userId').run({ userId })

      // A project collaborators use is neither deleted from under them nor
      // brought back, which would revive grants its owner had left behind.
      const linked = sqlite.prepare<{ project: string; userId: string }, number>(`
        SELECT 1 FROM project_shares WHERE project_id = @project
        UNION ALL SELECT 1 FROM tasks WHERE project_id = @project AND user_id <> @userId
        UNION ALL SELECT 1 FROM transactions WHERE project_id = @project AND user_id <> @userId
        LIMIT 1`).pluck()
      const currentIds = new Set(current.projects.map(row => row.id as string))
      const targetIds = new Set(target.projects.map(row => row.id as string))
      for (const [from, to] of [[currentIds, targetIds], [targetIds, currentIds]] as const) {
        for (const id of from) {
          if (!to.has(id) && linked.get({ project: id, userId })) throw new BackupRestoreConflict('Project is linked to other users')
        }
      }

      for (const { key, table } of collections.toReversed()) {
        sqlite.prepare(`DELETE FROM ${table} WHERE ${ownRows(key)}`).run({ userId })
      }
      for (const { key, table, columns } of collections) {
        if (!target[key].length) continue
        const insert = sqlite.prepare(`INSERT INTO ${table} (${columns.map(([, column]) => column.name).join(', ')})
          VALUES (${columns.map(() => '?').join(', ')})`)
        for (const row of target[key]) {
          insert.run(...columns.map(([field]) => typeof row[field] === 'boolean' ? Number(row[field]) : row[field]))
        }
      }
    }).immediate()
  }
  catch (err) {
    // An id now taken by another user's row.
    if (err instanceof Error && 'code' in err && String(err.code).startsWith('SQLITE_CONSTRAINT')) {
      throw new BackupRestoreConflict('Backup row conflicts with existing data')
    }
    throw err
  }
}
