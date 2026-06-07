import { db } from '../../db/index'
import { pushSubscriptions } from '../../db/schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)

  const subs = db.select().from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId))
    .all()

  if (!subs.length) {
    throw createError({ statusCode: 404, message: 'No push subscription found' })
  }

  const { default: webpush } = await import('web-push')
  webpush.setVapidDetails(
    'mailto:noreply@daylik.app',
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  )

  const results = await Promise.allSettled(
    subs.map(sub =>
      webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify({
          title: '✅ Daylik',
          body:  'Push notifications are working!',
          tag:   'daylik-test',
          url:   '/',
        }),
      )
    )
  )

  const failures = results.filter(r => r.status === 'rejected')
  if (failures.length) {
    console.error('[push] test failures:', failures.map((f: any) => f.reason?.message))
  }

  return {
    sent: results.length,
    ok:   results.filter(r => r.status === 'fulfilled').length,
    fail: failures.length,
  }
})
