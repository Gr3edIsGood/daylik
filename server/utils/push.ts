import { eq } from 'drizzle-orm'
import { sendNotification, setVapidDetails } from 'web-push'
import { db } from '../db/index'
import { pushSubscriptions } from '../db/schema'

/** Web push needs the VAPID key pair; without it nothing is sent. */
export function isPushConfigured(): boolean {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY)
}

/** Sends one web push; failures are logged, and dead endpoints are deleted. Never throws.
 *  True when the notification reached the endpoint, false on any failure. */
export async function sendPush(sub: { endpoint: string; p256dh: string; auth: string }, payload: object): Promise<boolean> {
  try {
    const vapidPublic  = process.env.VAPID_PUBLIC_KEY!
    const vapidPrivate = process.env.VAPID_PRIVATE_KEY!
    setVapidDetails('mailto:noreply@daylik.app', vapidPublic, vapidPrivate)
    await sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload),
    )
    return true
  }
  catch (err: unknown) {
    const code = err && typeof err === 'object' && 'statusCode' in err ? err.statusCode : undefined
    if (code === 404 || code === 410) {
      // Endpoint is permanently gone (unsubscribed or rotated) — remove it
      db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, sub.endpoint)).run()
      console.warn('[push] removed dead subscription:', code, sub.endpoint.slice(-20))
    }
    else {
      console.warn('[push] send failed:', code, sub.endpoint.slice(-20))
    }
    return false
  }
}
