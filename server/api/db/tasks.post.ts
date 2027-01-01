import { db }            from '../../db/index'
import { tasks, projects, users, pushSubscriptions } from '../../db/schema'
import { eq, and, or, isNull, lt, sql } from 'drizzle-orm'
import { sendNotification, setVapidDetails } from 'web-push'
import { getProjectPermission, getProjectUserIds } from '../../utils/permissions'
import { isRecurrenceInterval } from '../../../shared/recurrence'

// ── Push helper (inline — same pattern as notification-scheduler) ─────────────
async function sendSharePush(
  sub: { endpoint: string; p256dh: string; auth: string },
  adderName: string, taskTitle: string, projectName: string,
) {
  try {
    setVapidDetails(
      'mailto:noreply@daylik.app',
      process.env.VAPID_PUBLIC_KEY!,
      process.env.VAPID_PRIVATE_KEY!,
    )
    await sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify({
        title: projectName,
        body:  `${adderName} added "${taskTitle}"`,
        tag:   'shared-task',
        url:   '/',
      }),
    )
  } catch (err: any) {
    const code = err?.statusCode
    if (code === 404 || code === 410) {
      // Endpoint permanently gone — remove so it doesn't fail silently forever
      db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, sub.endpoint)).run()
    }
  }
}

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const body   = await readBody(event)
  const now    = new Date().toISOString()

  if (body.recurrenceInterval !== undefined && !isRecurrenceInterval(body.recurrenceInterval)) {
    throw createError({ statusCode: 400, message: 'Invalid recurrence interval' })
  }

  // ── DELETE — task creator OR project owner ───────────────────────────────
  if (body._action === 'delete') {
    const task = db.select({ userId: tasks.userId, projectId: tasks.projectId })
      .from(tasks).where(eq(tasks.id, body.id)).get()
    if (!task) throw createError({ statusCode: 404 })
    const perm = getProjectPermission(userId, task.projectId)
    if (task.userId !== userId && perm !== 'owner') {
      throw createError({ statusCode: 403, message: 'Only the task creator or project owner can delete it' })
    }
    db.delete(tasks).where(eq(tasks.id, body.id)).run()
    for (const uid of getProjectUserIds(task.projectId)) broadcastSync(uid, 'tasks')
    return { ok: true }
  }

  // ── UPDATE — creator, owner, or a shared user with 'edit' permission ──────
  if (body._action === 'update') {
    const task = db.select({ userId: tasks.userId, projectId: tasks.projectId })
      .from(tasks).where(eq(tasks.id, body.id)).get()
    if (!task) throw createError({ statusCode: 404 })

    const perm = getProjectPermission(userId, task.projectId)
    if (!perm) throw createError({ statusCode: 403, message: 'No access to this project' })
    // View-only is read-only for everyone — even the task's author when their
    // share permission was later downgraded. Updating must fail for them too.
    if (perm === 'view') {
      throw createError({ statusCode: 403, message: 'View-only access' })
    }

    // Writable fields are whitelisted rather than spread from the body:
    // `userId` must never be client-settable, and an unknown key would blow
    // up Drizzle's set() builder at runtime.
    const WRITABLE = ['title', 'description', 'status', 'priority', 'dueDate', 'dueTime', 'labels', 'notifyTimes', 'recurrence', 'recurrenceInterval'] as const
    const { id, _action, projectId, writeSeq, idempotencyKey, ...rest } = body
    const data: Record<string, unknown> = {}
    for (const k of WRITABLE) {
      if (rest[k] !== undefined) data[k] = rest[k]
    }

    // Every edit takes a place in the task's server-side write order. A
    // numbered write lands only if its number is higher than the recorded
    // one and records it; an unnumbered edit (form, status toggle, old build)
    // applies as the newest write and advances the recorded number itself, so
    // a later arriving numbered request with an older number cannot overwrite it.
    let seq: number | undefined
    if (writeSeq !== undefined) {
      if (typeof writeSeq !== 'number' || !Number.isSafeInteger(writeSeq) || writeSeq < 1) {
        throw createError({ statusCode: 400, message: 'Invalid write sequence' })
      }
      seq = writeSeq
    }
    let key: string | undefined
    if (idempotencyKey !== undefined && idempotencyKey !== null) {
      if (typeof idempotencyKey !== 'string' || !/^[\w-]{1,128}$/.test(idempotencyKey)) {
        throw createError({ statusCode: 400, message: 'Invalid idempotency key' })
      }
      key = idempotencyKey
    }

    // Moving a task is owner/author-only, and the target project must be
    // reachable — an editor must not shuttle someone else's task out of a
    // project they merely edit.
    if (projectId !== undefined && String(projectId) !== task.projectId) {
      if (task.userId !== userId && perm !== 'owner') {
        throw createError({ statusCode: 403, message: 'Only the task creator or project owner can move it' })
      }
      const targetPerm = getProjectPermission(userId, String(projectId))
      if (!targetPerm || targetPerm === 'view') {
        throw createError({ statusCode: 403, message: 'No access to the target project' })
      }
      data.projectId = String(projectId)
    }

    const guard = seq !== undefined
      ? and(
          eq(tasks.id, id),
          or(isNull(tasks.writeSeq), lt(tasks.writeSeq, seq)),
          key !== undefined ? eq(tasks.idempotencyKey, key) : undefined,
        )!
      : eq(tasks.id, id)

    const result = db.update(tasks).set({
      ...data,
      labels:      data.labels !== undefined ? JSON.stringify(data.labels) : undefined,
      notifyTimes: data.notifyTimes !== undefined
        ? (Array.isArray(data.notifyTimes) && data.notifyTimes.length ? JSON.stringify(data.notifyTimes) : null)
        : undefined,
      writeSeq: seq !== undefined ? seq : sql`coalesce(${tasks.writeSeq}, 0) + 1`,
      updatedAt: now,
    }).where(guard).run()

    const recordedSeq = () =>
      db.select({ writeSeq: tasks.writeSeq }).from(tasks).where(eq(tasks.id, id)).get()?.writeSeq ?? 0

    // A stale numbered write changed nothing: report it with the recorded
    // number and no broadcast, so the client re-reads the task instead of
    // showing «Saved» and knows the number its next write must beat.
    if (seq !== undefined && result.changes === 0) return { ok: true, applied: false, writeSeq: recordedSeq() }

    for (const uid of new Set([...getProjectUserIds(data.projectId ?? task.projectId), ...getProjectUserIds(task.projectId)])) {
      broadcastSync(uid, 'tasks')
    }
    return { ok: true, applied: true, writeSeq: seq !== undefined ? seq : recordedSeq() }
  }

  // ── ADD — need at least 'edit' permission ─────────────────────────────────
  const inboxId      = `inbox-${userId}`
  const targetProject = body.projectId ?? inboxId

  const perm = getProjectPermission(userId, targetProject)
  if (!perm) throw createError({ statusCode: 403, message: 'No access to this project' })
  if (perm === 'view') throw createError({ statusCode: 403, message: 'View-only access' })

  const idempotencyKey: unknown = body.idempotencyKey ?? null
  if (idempotencyKey !== null && (typeof idempotencyKey !== 'string' || !/^[\w-]{1,128}$/.test(idempotencyKey))) {
    throw createError({ statusCode: 400, message: 'Invalid idempotency key' })
  }

  const row = {
    id:          crypto.randomUUID(),
    userId,
    projectId:   targetProject,
    title:       body.title,
    description: body.description ?? null,
    status:      body.status      ?? 'todo',
    priority:    body.priority    ?? 'medium',
    dueDate:     body.dueDate     ?? null,
    dueTime:     body.dueTime     ?? null,
    labels:      JSON.stringify(body.labels ?? []),
    notifyTimes: body.notifyTimes?.length ? JSON.stringify(body.notifyTimes) : null,
    recurrence:  body.recurrence ?? null,
    recurrenceInterval: body.recurrenceInterval ?? 1,
    createdAt:   now,
    updatedAt:   now,
  }
  const inserted = db.insert(tasks).values({ ...row, idempotencyKey })
    .onConflictDoNothing({ target: [tasks.userId, tasks.idempotencyKey] }).run()
  if (!inserted.changes) {
    // A retry of a create that already landed: return that task; no second row, broadcast or push.
    const { idempotencyKey: _key, writeSeq: _seq, ...existing } = db.select().from(tasks)
      .where(and(eq(tasks.userId, userId), eq(tasks.idempotencyKey, idempotencyKey as string))).get()!
    return { ...existing, labels: JSON.parse(existing.labels), notifyTimes: existing.notifyTimes ? JSON.parse(existing.notifyTimes) : [] }
  }

  // Broadcast to all project members
  for (const uid of getProjectUserIds(targetProject)) broadcastSync(uid, 'tasks')

  // Push notification to project owner if a shared user added the task
  if (perm !== 'owner' && process.env.VAPID_PUBLIC_KEY) {
    const project = db.select({ userId: projects.userId, name: projects.name })
      .from(projects).where(eq(projects.id, targetProject)).get()
    if (project && project.userId !== userId) {
      const adder = db.select({ username: users.username, displayName: users.displayName })
        .from(users).where(eq(users.id, userId)).get()
      const adderName = adder?.displayName || adder?.username || 'Someone'
      const subs = db.select().from(pushSubscriptions)
        .where(eq(pushSubscriptions.userId, project.userId)).all()
      for (const sub of subs) {
        sendSharePush(sub, adderName, row.title, project.name)
      }
    }
  }

  return { ...row, labels: body.labels ?? [], notifyTimes: body.notifyTimes ?? [] }
})
