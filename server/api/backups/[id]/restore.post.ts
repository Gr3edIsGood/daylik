import type { BackupRestoreResponse } from '#shared/plus'
import { restoreBackup } from '../../../utils/backupService'

export default defineEventHandler(async (event): Promise<BackupRestoreResponse> => {
  const userId = await requireUserId(event)
  const body = await readBody<{ confirm?: unknown } | undefined>(event)
  return { safetyBackup: await restoreBackup(userId, getRouterParam(event, 'id') ?? '', body?.confirm) }
})
