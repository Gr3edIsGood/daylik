import { db } from '../../db/index'
import { pushSubscriptions } from '../../db/schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  await requireUserId(event)
  const { endpoint } = await readBody<{ endpoint: string }>(event)

  if (!endpoint) throw createError({ statusCode: 400, message: 'endpoint required' })

  db.delete(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, endpoint))
    .run()

  return { ok: true }
})
