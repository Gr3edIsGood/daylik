import { PLUS_API, type BackupRestoreRequest, type BackupRestoreResponse } from '#shared/plus'
import { usePendingDeletions } from '~/stores/pendingDeletions'

export function backupPath(path: string, id: string) {
  return path.replace(':id', encodeURIComponent(id))
}

/**
 * Replaces the account's data with the backup. Deletions still in their undo
 * window are dropped first: sent after the restore, or while it runs, they
 * would take the restored items away again.
 */
export function restoreBackup(id: string) {
  usePendingDeletions().cancelAll()
  return $fetch<BackupRestoreResponse>(backupPath(PLUS_API.restoreBackup.path, id), {
    method: PLUS_API.restoreBackup.method,
    body: { confirm: true } satisfies BackupRestoreRequest,
  })
}
