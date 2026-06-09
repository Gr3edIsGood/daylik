import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto'
import { db } from '../../db/index'
import { users } from '../../db/schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const { currentPassword, newPassword } = await readBody<{
    currentPassword: string
    newPassword: string
  }>(event)

  if (!currentPassword || !newPassword) {
    throw createError({ statusCode: 400, message: 'Current and new password are required' })
  }
  if (newPassword.length < 6) {
    throw createError({ statusCode: 400, message: 'New password must be at least 6 characters' })
  }

  const user = db.select().from(users).where(eq(users.id, userId)).get()
  if (!user) {
    throw createError({ statusCode: 401, message: 'Not authenticated' })
  }

  // Verify current password (same scrypt + timingSafeEqual pattern as login)
  const [salt, storedHash] = user.passwordHash.split(':')
  const currentHash = scryptSync(currentPassword, salt, 64).toString('hex')
  const valid = timingSafeEqual(
    Buffer.from(storedHash, 'hex'),
    Buffer.from(currentHash, 'hex'),
  )
  if (!valid) {
    throw createError({ statusCode: 401, message: 'Current password is incorrect' })
  }

  // Hash and store the new password
  const newSalt = randomBytes(16).toString('hex')
  const newHash = scryptSync(newPassword, newSalt, 64).toString('hex')
  const passwordHash = `${newSalt}:${newHash}`

  db.update(users).set({ passwordHash }).where(eq(users.id, userId)).run()

  return { ok: true }
})
