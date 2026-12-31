/**
 * Notification scheduler — runs every 60 seconds in production.
 * Checks for:
 *   • Routines whose notifyTimes[] contains the current HH:MM
 *     (falls back to legacy notifyAt for rows not yet migrated)
 *   • Tasks whose notifyTimes[] contains a "minutes before" value that matches now
 *     (falls back to subscription-level taskNotifyMinsBefore for tasks without notifyTimes)
 *
 * All time matching is done in the subscription's own timezone (tz column,
 * captured from the device at subscribe time). Subscriptions without tz fall
 * back to server time. Dead endpoints (404/410 from the push service) are
 * deleted so they don't fail silently forever.
 */

import { db } from '../db/index'
import { routines, tasks, pushSubscriptions } from '../db/schema'
import { eq, and, isNotNull, between, notInArray } from 'drizzle-orm'
import { sendNotification, setVapidDetails } from 'web-push'

function pad2(n: number) { return String(n).padStart(2, '0') }

// ── Per-timezone "now" context ────────────────────────────────────────────────

interface TzCtx {
  hhmm:       string  // '13:05' in that tz
  today:      string  // 'YYYY-MM-DD' in that tz
  dayKey:     string  // 'mon' … 'sun' in that tz
  nowMinutes: number  // minutes since local midnight
}

function serverCtx(): TzCtx {
  const d = new Date()
  const dayKeys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
  const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  return {
    hhmm,
    today:      `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
    dayKey:     dayKeys[d.getDay()],
    nowMinutes: d.getHours() * 60 + d.getMinutes(),
  }
}

function ctxForTz(tz: string | null, cache: Map<string, TzCtx>): TzCtx {
  const key = tz || '@server'
  const hit = cache.get(key)
  if (hit) return hit

  let ctx: TzCtx
  if (!tz) {
    ctx = serverCtx()
  }
  else {
    try {
      const now = new Date()
      const hhmm = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).format(now)
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(now)
      const dayKey = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, weekday: 'short',
      }).format(now).toLowerCase()
      const [h, m] = hhmm.split(':').map(Number)
      ctx = { hhmm, today, dayKey, nowMinutes: h * 60 + m }
    }
    catch {
      // Invalid tz string from client — fall back to server time
      ctx = serverCtx()
    }
  }
  cache.set(key, ctx)
  return ctx
}

// ── Push send with dead-endpoint cleanup ──────────────────────────────────────

async function sendPush(sub: { endpoint: string; p256dh: string; auth: string }, payload: object): Promise<boolean> {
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
  catch (err: any) {
    const code = err?.statusCode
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

// ── Task reminder de-duplication ──────────────────────────────────────────────
// A reminder matches during a two-minute window, so consecutive ticks both see
// it. Remember reminders sent (or in flight) per subscription, keyed by the
// task's due date as well, and forget them once that date falls below the query window.
// Process memory only: a restart between two ticks can still repeat one reminder.

const sentReminders = new Map<string, string>()  // key → task dueDate

async function sendTaskReminder(
  sub: { endpoint: string; p256dh: string; auth: string },
  task: { id: string; dueDate: string | null; dueTime: string | null },
  minsBefore: number,
  payload: object,
) {
  const key = JSON.stringify([task.id, task.dueDate, task.dueTime, minsBefore, sub.endpoint])
  if (sentReminders.has(key)) return true
  sentReminders.set(key, task.dueDate!)
  if (await sendPush(sub, payload)) return true
  sentReminders.delete(key)
  return false
}

// ── Tick ──────────────────────────────────────────────────────────────────────

async function tick() {
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return

  // One tz→now lookup per tick, shared across all users
  const tzCache = new Map<string, TzCtx>()

  // ── Routines ─────────────────────────────────────────────────────────────────
  const allRoutines = db.select().from(routines).all()

  for (const r of allRoutines) {
    if (!r.active) continue
    const days = JSON.parse(r.repeatDays ?? '[]') as string[]

    // New style: notifyTimes JSON array. Fallback: legacy notifyAt single value.
    const times: string[] = r.notifyTimes
      ? (JSON.parse(r.notifyTimes) as string[])
      : (r.notifyAt ? [r.notifyAt] : [])
    if (!times.length) continue

    const subs = db.select().from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, r.userId)).all()

    for (const sub of subs) {
      const ctx = ctxForTz(sub.tz, tzCache)
      if (!days.includes(ctx.dayKey)) continue
      if (!times.includes(ctx.hhmm)) continue
      await sendPush(sub, {
        title: r.title,
        body:  'Time for your routine ✅',
        tag:   `routine-${r.id}`,
        url:   '/',
      })
    }
  }

  // ── Tasks ─────────────────────────────────────────────────────────────────────
  // A reminder can be any number of minutes (days) before the due time, so
  // every task due from the earliest date any timezone can still call
  // "yesterday" onwards is a candidate. A subscription's date trails the
  // server's by at most two days (UTC+14 vs UTC−12), and a reminder at 0 min
  // may still match one minute after a due time of 23:59: three days back.
  //
  // Forward, the longest reminder the app offers is 10080 min (7 days, the
  // assistant's notifyMins limit in shared/assistant.ts). Minutes until due are
  // (days ahead) × 1440 + dueMinutes − nowMinutes ≤ 10080, and dueMinutes −
  // nowMinutes ≥ −1439, so the due date is at most 7 days after the
  // subscription's date (8 days would give ≥ 10081). The subscription's date
  // leads the server's by at most two days: nine days ahead.
  const dayOffset = (days: number) => {
    const d = new Date()
    d.setDate(d.getDate() + days)
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
  }
  const minDueDate = dayOffset(-3)
  const maxDueDate = dayOffset(9)
  for (const [key, dueDate] of sentReminders) {
    if (dueDate < minDueDate) sentReminders.delete(key)
  }

  const windowTasks = db.select().from(tasks)
    .where(and(
      isNotNull(tasks.dueTime),
      between(tasks.dueDate, minDueDate, maxDueDate),
      notInArray(tasks.status, ['done', 'skipped']),
    ))
    .all()

  // Subscriptions are read once per user and tick; a failed send drops the
  // user's entry so the next task re-reads them (a 404/410 deletes the row).
  const subsByUser = new Map<string, (typeof pushSubscriptions.$inferSelect)[]>()

  for (const task of windowTasks) {
    const [h, m]     = task.dueTime!.split(':').map(Number)
    const dueMinutes = h * 60 + m
    const dueDay     = Date.parse(task.dueDate!) / 86_400_000  // whole days since epoch

    let subs = subsByUser.get(task.userId)
    if (!subs) {
      subs = db.select().from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, task.userId)).all()
      subsByUser.set(task.userId, subs)
    }

    // Per-task notify times (new style)
    const taskNotifyMins: number[] = task.notifyTimes ? JSON.parse(task.notifyTimes) : []

    for (const sub of subs) {
      const ctx = ctxForTz(sub.tz, tzCache)
      // Minutes until due on the subscription's wall clock, across date changes.
      const diff = (dueDay - Date.parse(ctx.today) / 86_400_000) * 1440 + dueMinutes - ctx.nowMinutes

      if (taskNotifyMins.length > 0) {
        // New style: each value in the task's notifyTimes array
        for (const minsBefore of taskNotifyMins) {
          // Allow ±1 min window to handle scheduler timing drift
          if (diff >= minsBefore - 1 && diff <= minsBefore) {
            const ok = await sendTaskReminder(sub, task, minsBefore, {
              title: task.title,
              body:  `Due in ${minsBefore < 60 ? `${minsBefore} min` : `${minsBefore / 60} hr`}`,
              tag:   `task-${task.id}-${minsBefore}`,
              url:   '/projects',
            })
            if (!ok) subsByUser.delete(task.userId)
          }
        }
      }
      else if (sub.taskNotifyMinsBefore != null) {
        // Legacy style: subscription-level default
        const minsBefore = sub.taskNotifyMinsBefore
        if (diff >= minsBefore - 1 && diff <= minsBefore) {
          const ok = await sendTaskReminder(sub, task, minsBefore, {
            title: task.title,
            body:  `Due in ${minsBefore} min`,
            tag:   `task-${task.id}`,
            url:   '/projects',
          })
          if (!ok) subsByUser.delete(task.userId)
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
