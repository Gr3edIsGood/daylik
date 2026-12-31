import type { BackupSummaryResponse } from '#shared/plus'
import { backupSummary } from '../../../utils/backupService'

export default defineEventHandler(async (event): Promise<BackupSummaryResponse> => {
  const userId = await requireUserId(event)
  return backupSummary(userId, getRouterParam(event, 'id') ?? '')
})
