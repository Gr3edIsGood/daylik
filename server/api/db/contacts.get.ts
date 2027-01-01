import { db } from '../../db/index'
import { contacts, contactNotes } from '../../db/schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId     = await requireUserId(event)
  const contactRows = db.select().from(contacts).where(eq(contacts.userId, userId)).all()
  const noteRows    = db.select().from(contactNotes).where(eq(contactNotes.userId, userId)).all()

  return contactRows.map(({ idempotencyKey: _key, ...c }) => ({
    ...c,
    tags:  JSON.parse(c.tags),
    notes: noteRows
      .filter(n => n.contactId === c.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  }))
})
