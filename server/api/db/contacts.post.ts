import { db } from '../../db/index'
import { contacts, contactNotes } from '../../db/schema'
import { eq, and } from 'drizzle-orm'
import { readIdempotencyKey } from '../../utils/idempotency'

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
    db.delete(contactNotes).where(and(eq(contactNotes.contactId, body.id), eq(contactNotes.userId, userId))).run()
    db.delete(contacts).where(and(eq(contacts.id, body.id), eq(contacts.userId, userId))).run()
    broadcastSync(userId, 'contacts')
    return { ok: true }
  }

  if (body._action === 'add_note') {
    const note = { id: crypto.randomUUID(), userId, contactId: body.contactId, content: body.content, createdAt: now }
    db.insert(contactNotes).values(note).run()
    broadcastSync(userId, 'contacts')
    return note
  }

  if (body._action === 'delete_note') {
    db.delete(contactNotes).where(and(eq(contactNotes.id, body.noteId), eq(contactNotes.userId, userId))).run()
    broadcastSync(userId, 'contacts')
    return { ok: true }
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
  const idempotencyKey = readIdempotencyKey(body)
  const inserted = db.insert(contacts).values({ ...row, idempotencyKey })
    .onConflictDoNothing({ target: [contacts.userId, contacts.idempotencyKey] }).run()
  if (!inserted.changes) {
    // A retry of a create that already landed: return that contact with its notes; no second row, no broadcast.
    const { idempotencyKey: _key, ...existing } = db.select().from(contacts)
      .where(and(eq(contacts.userId, userId), eq(contacts.idempotencyKey, idempotencyKey!))).get()!
    return {
      ...existing,
      tags:  JSON.parse(existing.tags),
      notes: db.select().from(contactNotes).where(eq(contactNotes.contactId, existing.id)).all(),
    }
  }
  broadcastSync(userId, 'contacts')
  return { ...row, tags: body.tags ?? [], notes: [] }
})
