import { db } from '../../db/index'
import { libraryItems } from '../../db/schema'
import { eq, and } from 'drizzle-orm'
import { deleteWithUndo } from '../../utils/deletionUndo'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const body   = await readBody(event)
  const now    = new Date().toISOString()

  if (body._action === 'update') {
    const { id, _action, ...data } = body
    db.update(libraryItems).set({
      ...data,
      tags: JSON.stringify(data.tags ?? []),
      updatedAt: now,
    }).where(and(eq(libraryItems.id, id), eq(libraryItems.userId, userId))).run()
    broadcastSync(userId, 'library')
    return { ok: true }
  }

  if (body._action === 'delete') {
    const exists = db.select({ id: libraryItems.id }).from(libraryItems)
      .where(and(eq(libraryItems.id, body.id), eq(libraryItems.userId, userId))).get()
    if (!exists) throw createError({ statusCode: 404, message: 'Library item not found' })
    const { undoId } = deleteWithUndo(userId, 'library', body.id, crypto.randomUUID())
    broadcastSync(userId, 'library')
    return { ok: true, undoId }
  }

  const row = {
    id:        crypto.randomUUID(),
    userId,
    type:      body.type ?? 'note',
    title:     body.title ?? null,
    content:   body.content,
    source:    body.source ?? null,
    tags:      JSON.stringify(body.tags ?? []),
    favorite:  body.favorite ?? false,
    createdAt: now,
    updatedAt: now,
  }
  db.insert(libraryItems).values(row).run()
  broadcastSync(userId, 'library')
  return { ...row, tags: body.tags ?? [] }
})
