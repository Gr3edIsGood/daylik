import type { BackupListResponse } from '#shared/plus'
import { listBackups } from '../../utils/backupService'

export default defineEventHandler(async (event): Promise<BackupListResponse> => {
  const userId = await requireUserId(event)
  return { backups: listBackups(userId) }
})
