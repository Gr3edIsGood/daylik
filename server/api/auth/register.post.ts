import { scryptSync, randomBytes } from 'node:crypto'
import { db } from '../../db/index'
import { users, projects } from '../../db/schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const { username, password, displayName, signupSource } = await readBody<{
    username: string
    password: string
    displayName?: string
    signupSource?: unknown
  }>(event)

  if (!username?.trim()) {
    throw createError({ statusCode: 400, message: 'Username is required' })
  }
  if (!password || password.length < 6) {
    throw createError({ statusCode: 400, message: 'Password must be at least 6 characters' })
  }

  // Check username taken
  const existing = db.select().from(users).where(eq(users.username, username.trim().toLowerCase())).get()
  if (existing) {
    throw createError({ statusCode: 409, message: 'Username already taken' })
  }

  // Hash password
  const salt = randomBytes(16).toString('hex')
  const hash = scryptSync(password, salt, 64).toString('hex')
  const passwordHash = `${salt}:${hash}`

  const now = new Date().toISOString()
  const userId = crypto.randomUUID()

  // Create user
  db.insert(users).values({
    id:           userId,
    username:     username.trim().toLowerCase(),
    displayName:  displayName?.trim() || username.trim(),
    passwordHash,
    signupSource: typeof signupSource === 'string' ? signupSource.trim().slice(0, 100) || null : null,
    createdAt:    now,
  }).run()

  // Seed personal Inbox project for this user
  db.insert(projects).values({
    id:          `inbox-${userId}`,
    userId,
    name:        'Inbox',
    description: 'Uncategorized tasks',
    color:       '#64748B',
    icon:        '📥',
    status:      'active',
    type:        'project',
    createdAt:   now,
    updatedAt:   now,
  }).run()

  await setUserSession(event, {
    user: { id: userId, username: username.trim().toLowerCase(), displayName: displayName?.trim() || username.trim() },
    loggedInAt: Date.now(),
  })

  return { ok: true }
})
