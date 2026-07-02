import { db } from '../../db/index'
import { pushSubscriptions } from '../../db/schema'
import { eq } from 'drizzle-orm'
import { randomUUID } from 'crypto'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const body = await readBody<{
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } }
    taskNotifyMinsBefore?: number | null
    tz?: string | null
  }>(event)

  if (!body?.subscription?.endpoint) {
    throw createError({ statusCode: 400, message: 'subscription is required' })
  }

  const now = new Date().toISOString()

  const existing = db.select().from(pushSubscriptions)
    .where(eq(pushSubscriptions.endpoint, body.subscription.endpoint))
    .get()

  if (existing) {
    db.update(pushSubscriptions)
      .set({
        taskNotifyMinsBefore: body.taskNotifyMinsBefore ?? existing.taskNotifyMinsBefore,
        // Keep tz fresh — the device may have moved timezones since subscribing
        tz: body.tz ?? existing.tz,
      })
      .where(eq(pushSubscriptions.id, existing.id))
      .run()
  }
  else {
    db.insert(pushSubscriptions).values({
      id:                   randomUUID(),
      userId,
      endpoint:             body.subscription.endpoint,
      p256dh:               body.subscription.keys.p256dh,
      auth:                 body.subscription.keys.auth,
      taskNotifyMinsBefore: body.taskNotifyMinsBefore ?? 30,
      tz:                   body.tz ?? null,
      createdAt:            now,
    }).run()
  }

  return { ok: true }
})
