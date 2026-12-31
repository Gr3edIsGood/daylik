import { db } from '../../db/index'
import { contacts, contactNotes } from '../../db/schema'
import { eq, and } from 'drizzle-orm'
import { deleteWithUndo } from '../../utils/deletionUndo'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const body   = await readBody(event)
  const now    = new Date().toISOString()

  if (body._action === 'update') {
    const { id, _action, ...data } = body
    db.update(contacts).set({
      ...data,
      tags: JSON.stringify(data.tags ?? []),
      updatedAt: now,
    }).where(and(eq(contacts.id, id), eq(contacts.userId, userId))).run()
    broadcastSync(userId, 'contacts')
    return { ok: true }
  }

  if (body._action === 'delete') {
    const exists = db.select({ id: contacts.id }).from(contacts)
      .where(and(eq(contacts.id, body.id), eq(contacts.userId, userId))).get()
    if (!exists) throw createError({ statusCode: 404, message: 'Contact not found' })
    const { undoId } = deleteWithUndo(userId, 'contact', body.id, crypto.randomUUID())
    broadcastSync(userId, 'contacts')
    return { ok: true, undoId }
  }

  if (body._action === 'add_note') {
    const note = { id: crypto.randomUUID(), userId, contactId: body.contactId, content: body.content, createdAt: now }
    db.insert(contactNotes).values(note).run()
    broadcastSync(userId, 'contacts')
    return note
  }

  if (body._action === 'delete_note') {
    const exists = db.select({ id: contactNotes.id }).from(contactNotes)
      .where(and(eq(contactNotes.id, body.noteId), eq(contactNotes.userId, userId))).get()
    if (!exists) throw createError({ statusCode: 404, message: 'Note not found' })
    const { undoId } = deleteWithUndo(userId, 'contact_note', body.noteId, crypto.randomUUID())
    broadcastSync(userId, 'contacts')
    return { ok: true, undoId }
  }

  const row = {
    id:              crypto.randomUUID(),
    userId,
    name:            body.name,
    relationship:    body.relationship ?? 'friend',
    company:         body.company ?? null,
    role:            body.role ?? null,
    email:           body.email ?? null,
    phone:           body.phone ?? null,
    birthday:        body.birthday ?? null,
    lastContactDate: body.lastContactDate ?? null,
    tags:            JSON.stringify(body.tags ?? []),
    color:           body.color ?? '#64748B',
    createdAt:       now,
    updatedAt:       now,
  }
  db.insert(contacts).values(row).run()
  broadcastSync(userId, 'contacts')
  return { ...row, tags: body.tags ?? [], notes: [] }
})
