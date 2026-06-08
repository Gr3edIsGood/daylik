/**
 * Notification scheduler — runs every 60 seconds in production.
 * Checks for:
 *   • Routines whose notifyTimes[] contains the current HH:MM
 *     (falls back to legacy notifyAt for rows not yet migrated)
 *   • Tasks whose notifyTimes[] contains a "minutes before" value that matches now
 *     (falls back to subscription-level taskNotifyMinsBefore for tasks without notifyTimes)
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

  const hhmm    = nowHHMM()
  const today   = todayStr()
  const dayKeys = ['sun','mon','tue','wed','thu','fri','sat']
  const todayKey = dayKeys[new Date().getDay()]

  // ── Routines ─────────────────────────────────────────────────────────────────
  const allRoutines = db.select().from(routines).all()

  for (const r of allRoutines) {
    if (!r.active) continue
    const days = JSON.parse(r.repeatDays ?? '[]') as string[]
    if (!days.includes(todayKey)) continue

    // New style: notifyTimes JSON array. Fallback: legacy notifyAt single value.
    const times: string[] = r.notifyTimes
      ? (JSON.parse(r.notifyTimes) as string[])
      : (r.notifyAt ? [r.notifyAt] : [])

    if (!times.includes(hhmm)) continue

    const subs = db.select().from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, r.userId)).all()

    for (const sub of subs) {
      await sendPush(sub, {
        title: r.title,
        body:  'Time for your routine ✅',
        tag:   `routine-${r.id}`,
        url:   '/',
      })
    }
  }

  // ── Tasks ─────────────────────────────────────────────────────────────────────
  const todayTasks = db.select().from(tasks)
    .where(and(isNotNull(tasks.dueTime), eq(tasks.dueDate, today)))
    .all()

  const now        = new Date()
  const nowMinutes = now.getHours() * 60 + now.getMinutes()

  for (const task of todayTasks) {
    if (task.status === 'done' || task.status === 'skipped') continue
    const [h, m]     = task.dueTime!.split(':').map(Number)
    const dueMinutes = h * 60 + m
    const diff       = dueMinutes - nowMinutes

    const subs = db.select().from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, task.userId)).all()

    // Per-task notify times (new style)
    const taskNotifyMins: number[] = task.notifyTimes ? JSON.parse(task.notifyTimes) : []

    for (const sub of subs) {
      if (taskNotifyMins.length > 0) {
        // New style: each value in the task's notifyTimes array
        for (const minsBefore of taskNotifyMins) {
          // Allow ±1 min window to handle scheduler timing drift
          if (diff >= minsBefore - 1 && diff <= minsBefore) {
            await sendPush(sub, {
              title: task.title,
              body:  `Due in ${minsBefore < 60 ? `${minsBefore} min` : `${minsBefore / 60} hr`}`,
              tag:   `task-${task.id}-${minsBefore}`,
              url:   '/projects',
            })
          }
        }
      }
      else if (sub.taskNotifyMinsBefore != null) {
        // Legacy style: subscription-level default
        const minsBefore = sub.taskNotifyMinsBefore
        if (diff >= minsBefore - 1 && diff <= minsBefore) {
          await sendPush(sub, {
            title: task.title,
            body:  `Due in ${minsBefore} min`,
            tag:   `task-${task.id}`,
            url:   '/projects',
          })
        }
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
