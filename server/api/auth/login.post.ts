import { scryptSync, timingSafeEqual } from 'node:crypto'
import { db } from '../../db/index'
import { users } from '../../db/schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const { username, password } = await readBody<{ username: string; password: string }>(event)

  if (!username || !password) {
    throw createError({ statusCode: 400, message: 'Username and password are required' })
  }

  const user = db.select().from(users).where(eq(users.username, username.trim().toLowerCase())).get()
  if (!user) {
    throw createError({ statusCode: 401, message: 'Invalid username or password' })
  }

  const [salt, storedHash] = user.passwordHash.split(':')
  const hash = scryptSync(password, salt, 64).toString('hex')

  const valid = timingSafeEqual(
    Buffer.from(storedHash, 'hex'),
    Buffer.from(hash, 'hex'),
  )

  if (!valid) {
    throw createError({ statusCode: 401, message: 'Invalid username or password' })
  }

  await setUserSession(event, {
    user: { id: user.id, username: user.username, displayName: user.displayName },
    loggedInAt: Date.now(),
  })

  return { ok: true }
})
