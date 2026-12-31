import type { BackupCreateResponse } from '#shared/plus'
import { createBackup } from '../../utils/backupService'

export default defineEventHandler(async (event): Promise<BackupCreateResponse> => {
  const userId = await requireUserId(event)
  return { backup: await createBackup(userId) }
})
