import type { AccountExportResponse } from '#shared/plus'
import { exportAccountData } from '../utils/backupData'

// Free for everyone, with or without Plus.
export default defineEventHandler(async (event): Promise<AccountExportResponse> => {
  const userId = await requireUserId(event)
  const result = exportAccountData(userId)
  setResponseHeader(event, 'Content-Disposition', `attachment; filename="daylik-export-${result.exportedAt.slice(0, 10)}.json"`)
  return result
})
