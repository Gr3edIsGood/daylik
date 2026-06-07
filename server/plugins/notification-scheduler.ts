/**
 * Notification scheduler — runs every 60 seconds in production.
 * Checks for:
 *   • Routines whose notifyAt time matches the current HH:MM
 *   • Tasks whose (dueDate+dueTime - taskNotifyMinsBefore) matches now
 */

import { db } from '../db/index'
import { routines, tasks, pushSubscriptions } from '../db/schema'
import { eq, and, isNotNull } from 'drizzle-orm'

function pad2(n: number) { return String(n).padStart(2, '0') }
function nowHHMM()  { const d = new Date(); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}` }
function todayStr() { return new Date().toISOString().split('T')[0] }

async function sendPush(sub: { endpoint: string; p256dh: string; auth: string }, payload: object) {
  try {
    const { default: webpush } = await import('web-push')
    const vapidPublic  = process.env.VAPID_PUBLIC_KEY!
    const vapidPrivate = process.env.VAPID_PRIVATE_KEY!
    webpush.setVapidDetails('mailto:noreply@daylik.app', vapidPublic, vapidPrivate)
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload),
    )
  }
  catch (err: any) {
    console.warn('[push] send failed:', err?.statusCode, sub.endpoint.slice(-20))
  }
}

async function tick() {
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return

  const hhmm  = nowHHMM()
  const today = todayStr()
  const dayKeys = ['sun','mon','tue','wed','thu','fri','sat']
  const todayKey = dayKeys[new Date().getDay()]

  // ── Routines ────────────────────────────────────────────────────────────────
  const dueRoutines = db.select().from(routines)
    .where(and(isNotNull(routines.notifyAt), eq(routines.notifyAt, hhmm)))
    .all()

  for (const r of dueRoutines) {
    if (!r.active) continue
    const days = JSON.parse(r.repeatDays ?? '[]') as string[]
    if (!days.includes(todayKey)) continue

    const subs = db.select().from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, r.userId)).all()

    for (const sub of subs) {
      await sendPush(sub, { title: r.title, body: 'Time for your routine ✅', tag: `routine-${r.id}`, url: '/' })
    }
  }

  // ── Tasks ────────────────────────────────────────────────────────────────────
  const todayTasks = db.select().from(tasks)
    .where(and(isNotNull(tasks.dueTime), eq(tasks.dueDate, today)))
    .all()

  const now        = new Date()
  const nowMinutes = now.getHours() * 60 + now.getMinutes()

  for (const task of todayTasks) {
    if (task.status === 'done' || task.status === 'skipped') continue
    const [h, m]     = task.dueTime!.split(':').map(Number)
    const dueMinutes = h * 60 + m

    const subs = db.select().from(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, task.userId), isNotNull(pushSubscriptions.taskNotifyMinsBefore)))
      .all()

    for (const sub of subs) {
      const minsBefore = sub.taskNotifyMinsBefore ?? 30
      const diff = dueMinutes - nowMinutes
      // Allow ±1 min window to handle scheduler timing drift
      if (diff >= minsBefore - 1 && diff <= minsBefore) {
        await sendPush(sub, {
          title: task.title,
          body:  `Due in ${minsBefore} minutes`,
          tag:   `task-${task.id}`,
          url:   '/projects',
        })
      }
    }
  }
}

export default defineNitroPlugin(() => {
  if (process.env.NODE_ENV !== 'production') return
  console.log('[push] Notification scheduler started')
  tick().catch(console.error)
  setInterval(() => tick().catch(console.error), 60_000)
})
