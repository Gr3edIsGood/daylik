import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RateLimitError } from 'openai'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { PLUS_LIMITS } from '../shared/plus'
import type { AssistantContext, ChatFn } from '../server/utils/assistant'
import type * as Entitlements from '../server/utils/entitlements'

// server/db opens <cwd>/.data/daylik.db on import, so the suite runs in a
// temporary directory holding a database with the pre-Plus schema.
const originalCwd = process.cwd()
const workDir = mkdtempSync(join(tmpdir(), 'daylik-plus-'))
const dbPath = join(workDir, '.data', 'daylik.db')
let raw: Database.Database

let ent: typeof Entitlements
let handler: (event: { userId: string; body: unknown }) => Promise<unknown>

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const T0 = Date.parse('2027-01-10T09:00:00Z')

const ctx: AssistantContext = { inboxId: 'inbox', projects: [], tasks: [], contacts: [], routines: [], categories: [], accounts: [] }
const body = {
  input: 'тест',
  history: [],
  draft: [],
  clock: { date: '2027-01-10', time: '12:00', timezone: 'Europe/Moscow' },
  locale: 'ru',
}
const answer = JSON.stringify({ reply: 'Готово', needsAnswer: false, actions: [] })

let model: Mock<ChatFn>

function addUser(trialStartedAt: number | null = null): string {
  const id = randomUUID()
  raw.prepare(`INSERT INTO users (id, username, password_hash, created_at, trial_started_at) VALUES (?, ?, 'x', '2026-01-01T00:00:00Z', ?)`)
    .run(id, id, trialStartedAt)
  return id
}

function addUsage(userId: string, status: 'used' | 'reserved', createdAt: number, count = 1) {
  const insert = raw.prepare(`INSERT INTO ai_usage (user_id, status, created_at) VALUES (?, ?, ?)`)
  for (let i = 0; i < count; i++) insert.run(userId, status, createdAt)
}

const usageRows = (userId: string) =>
  raw.prepare(`SELECT status FROM ai_usage WHERE user_id = ?`).all(userId) as Array<{ status: string }>
const trialStart = (userId: string) =>
  raw.prepare<[string], { t: number | null }>(`SELECT trial_started_at AS t FROM users WHERE id = ?`).get(userId)?.t

/** Resolves to the error the handler threw, or fails if it succeeded. */
async function rejection(userId: string): Promise<{ statusCode: number; message: string; data?: { resetAt: string } }> {
  try {
    await handler({ userId, body })
  }
  catch (err) {
    return err as never
  }
  throw new Error('expected the turn to be rejected')
}

beforeAll(async () => {
  mkdirSync(join(workDir, '.data'))
  // The users table as it exists before Daylik+, with data in it.
  raw = new Database(dbPath)
  raw.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT,
      password_hash TEXT NOT NULL, created_at TEXT NOT NULL, signup_source TEXT
    );
    INSERT INTO users (id, username, password_hash, created_at, signup_source)
      VALUES ('old-user', 'old', 'hash', '2025-05-01T00:00:00Z', 'habr');
  `)
  process.chdir(workDir)

  // Dynamic: server/db must be first loaded after the chdir above.
  ent = await import('../server/utils/entitlements')
  const assistant = await import('../server/utils/assistant')
  vi.stubGlobal('defineEventHandler', (h: unknown) => h)
  vi.stubGlobal('requireUserId', async (event: { userId: string }) => event.userId)
  vi.stubGlobal('readBody', async (event: { body: unknown }) => event.body)
  vi.stubGlobal('createError', (input: Record<string, unknown>) => Object.assign(new Error(String(input.message)), input))
  vi.stubGlobal('runPlusAssistantTurn', ent.runPlusAssistantTurn)
  vi.stubGlobal('PlusAccessError', ent.PlusAccessError)
  vi.stubGlobal('runAssistantTurn', assistant.runAssistantTurn)
  vi.stubGlobal('loadAssistantContext', () => ctx)
  vi.stubGlobal('createAssistantChat', () => model)
  handler = (await import('../server/api/assistant/turn.post')).default as never
})

afterAll(() => {
  vi.unstubAllGlobals()
  process.chdir(originalCwd)
  raw.close()
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  process.env.PLUS_ENABLED = 'true'
  model = vi.fn<ChatFn>(async () => answer)
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete process.env.PLUS_ENABLED
})

describe('migration', () => {
  const columns = (table: string) => (raw.pragma(`table_info(${table})`) as Array<{ name: string }>).map(c => c.name)

  it('upgrades a pre-Plus database, keeps its data and can run again', async () => {
    expect(columns('users')).toContain('trial_started_at')
    for (const table of ['ai_usage', 'subscriptions', 'payments', 'billing_events', 'backups']) {
      expect(columns(table).length, table).toBeGreaterThan(0)
    }
    raw.prepare(`INSERT INTO subscriptions (id, user_id, status, period_ends_at, created_at, updated_at) VALUES ('sub-1', 'old-user', 'active', 1, 1, 1)`).run()

    // Runs the migration a second time against the same file.
    vi.resetModules()
    await import('../server/db/index')

    expect(raw.prepare(`SELECT username, signup_source, trial_started_at FROM users WHERE id = 'old-user'`).get())
      .toEqual({ username: 'old', signup_source: 'habr', trial_started_at: null })
    expect(raw.prepare(`SELECT count(*) AS n FROM subscriptions`).get()).toEqual({ n: 1 })
  })

  it('allows one pending checkout per user and any number of ownerless payments', () => {
    const insert = raw.prepare(`INSERT INTO payments (id, user_id, kind, status, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)`)
    insert.run('p1', 'old-user', 'checkout', 'pending')
    expect(() => insert.run('p2', 'old-user', 'checkout', 'pending')).toThrow(/UNIQUE/)
    insert.run('p3', 'old-user', 'checkout', 'failed')
    insert.run('p4', null, 'external', 'succeeded')
    insert.run('p5', null, 'external', 'succeeded')
    expect(() => raw.prepare(`INSERT INTO billing_events (event_id, event_type, received_at, payload) VALUES ('e1', 'x', 1, '{}')`).run().changes)
      .not.toThrow()
    expect(() => raw.prepare(`INSERT INTO billing_events (event_id, event_type, received_at, payload) VALUES ('e1', 'x', 2, '{}')`).run())
      .toThrow(/UNIQUE|PRIMARY/)
  })
})

describe('assistant turn limit', () => {
  it('rejects the 21st turn and frees slots as old turns leave the 24-hour window', async () => {
    const user = addUser()
    for (let i = 0; i < 10; i++) await handler({ userId: user, body })
    vi.setSystemTime(T0 + HOUR)
    for (let i = 0; i < 10; i++) await handler({ userId: user, body })

    const resetAt = new Date(T0 + 24 * HOUR).toISOString()
    const err = await rejection(user)
    expect(err).toMatchObject({ statusCode: 429, message: 'plus_limit', data: { resetAt } })
    expect(ent.getPlusStatus(user)).toMatchObject({ remaining: 0, resetAt })
    expect(model).toHaveBeenCalledTimes(20)

    vi.setSystemTime(T0 + 24 * HOUR - 1)
    expect((await rejection(user)).message).toBe('plus_limit')
    vi.setSystemTime(T0 + 24 * HOUR)
    expect(ent.getPlusStatus(user)).toMatchObject({ remaining: 10, resetAt: new Date(T0 + 25 * HOUR).toISOString() })
    await handler({ userId: user, body })
    expect(model).toHaveBeenCalledTimes(21)
  })

  it('reports the reservation expiry when it frees a slot before any used turn', async () => {
    const user = addUser(T0)
    addUsage(user, 'used', T0 - MINUTE, PLUS_LIMITS.assistantTurns - 1)
    addUsage(user, 'reserved', T0 - 2 * MINUTE)
    const expiresAt = T0 + 3 * MINUTE
    const resetAt = new Date(expiresAt).toISOString()
    const limitError = { statusCode: 429, message: 'plus_limit', data: { resetAt } }

    expect(await rejection(user)).toMatchObject(limitError)
    expect(ent.getPlusStatus(user)).toMatchObject({ remaining: 0, resetAt })

    vi.setSystemTime(expiresAt - 1)
    expect(await rejection(user)).toMatchObject(limitError)
    expect(model).not.toHaveBeenCalled()

    vi.setSystemTime(expiresAt)
    expect(ent.getPlusStatus(user)).toMatchObject({
      remaining: 1,
      resetAt: new Date(T0 - MINUTE + 24 * HOUR).toISOString(),
    })
    await handler({ userId: user, body })
    expect(model).toHaveBeenCalledTimes(1)
    expect(usageRows(user).filter(r => r.status === 'reserved')).toEqual([])
  })

  it('reports the oldest live reservation expiry when all slots are reserved', async () => {
    const user = addUser(T0)
    addUsage(user, 'reserved', T0, PLUS_LIMITS.assistantTurns - 1)
    addUsage(user, 'reserved', T0 - MINUTE)
    const expiresAt = T0 - MINUTE + ent.RESERVATION_TTL_MS
    const resetAt = new Date(expiresAt).toISOString()

    expect(await rejection(user)).toMatchObject({ statusCode: 429, message: 'plus_limit', data: { resetAt } })
    expect(ent.getPlusStatus(user)).toMatchObject({ remaining: 0, resetAt })
    expect(model).not.toHaveBeenCalled()

    vi.setSystemTime(expiresAt)
    expect(ent.getPlusStatus(user)).toMatchObject({
      remaining: 1,
      resetAt: new Date(T0 + ent.RESERVATION_TTL_MS).toISOString(),
    })
    await handler({ userId: user, body })
    expect(model).toHaveBeenCalledTimes(1)
  })

  it('lets only one of several concurrent requests take the last slot', async () => {
    const user = addUser(T0)
    addUsage(user, 'used', T0 - HOUR, PLUS_LIMITS.assistantTurns - 1)
    const gate = Promise.withResolvers<void>()
    model = vi.fn<ChatFn>(async () => { await gate.promise; return answer })

    const rejected: Array<{ message: string }> = []
    const turns = [1, 2, 3].map(() => handler({ userId: user, body }).catch((err) => { rejected.push(err) }))
    // The others are turned away while the first turn is still waiting for the model.
    await vi.waitFor(() => expect(rejected).toHaveLength(2))
    expect(rejected.map(e => e.message)).toEqual(['plus_limit', 'plus_limit'])
    gate.resolve()
    await Promise.all(turns)

    expect(model).toHaveBeenCalledTimes(1)
    expect(usageRows(user).filter(r => r.status === 'used')).toHaveLength(PLUS_LIMITS.assistantTurns)
  })

  it('returns the slot and starts no trial when the model fails', async () => {
    const user = addUser()
    model = vi.fn<ChatFn>(async () => { throw new Error('provider down') })
    expect(await rejection(user)).toMatchObject({ statusCode: 502, message: 'assistant_unavailable' })

    model = vi.fn<ChatFn>(async () => { throw Object.create(RateLimitError.prototype) })
    expect(await rejection(user)).toMatchObject({ statusCode: 429, message: 'assistant_busy' })

    expect(usageRows(user)).toEqual([])
    expect(trialStart(user)).toBeNull()
    expect(ent.getPlusStatus(user)).toMatchObject({ state: 'trial_available', remaining: 20, resetAt: null })
  })

  it('does not let a reservation left by a crashed process hold its slot forever', async () => {
    const user = addUser(T0)
    addUsage(user, 'used', T0 - HOUR, PLUS_LIMITS.assistantTurns - 1)
    addUsage(user, 'reserved', T0 - 1000)
    expect((await rejection(user)).message).toBe('plus_limit')

    vi.setSystemTime(T0 - 1000 + ent.RESERVATION_TTL_MS)
    await handler({ userId: user, body })
    expect(model).toHaveBeenCalledTimes(1)
    expect(usageRows(user).filter(r => r.status === 'reserved')).toEqual([])
  })
})

describe('trial and access', () => {
  it('starts the trial once, on the first successful turn, even for concurrent first turns', async () => {
    const user = addUser()
    expect(ent.getPlusStatus(user).state).toBe('trial_available')

    await Promise.all([handler({ userId: user, body }), handler({ userId: user, body })])
    expect(trialStart(user)).toBe(T0)

    vi.setSystemTime(T0 + 3 * 24 * HOUR)
    await handler({ userId: user, body })
    expect(trialStart(user)).toBe(T0)
    expect(ent.getPlusStatus(user)).toMatchObject({ state: 'trial', accessEndsAt: new Date(T0 + PLUS_LIMITS.trialMs).toISOString() })
  })

  it('never calls the model without access', async () => {
    const user = addUser(T0 - PLUS_LIMITS.trialMs)
    raw.prepare(`INSERT INTO subscriptions (id, user_id, status, period_ends_at, created_at, updated_at) VALUES (?, ?, 'revoked', ?, 1, 1)`)
      .run(randomUUID(), user, T0 + 10 * 24 * HOUR)

    expect(await rejection(user)).toMatchObject({ statusCode: 402, message: 'plus_required' })
    expect(model).not.toHaveBeenCalled()
    expect(usageRows(user)).toEqual([])
    expect(trialStart(user)).toBe(T0 - PLUS_LIMITS.trialMs)
    expect(ent.getPlusStatus(user)).toMatchObject({ state: 'expired', accessEndsAt: null })
  })

  it('keeps an active subscription through the renewal grace and a cancelled one to the period end', () => {
    const periodEnd = T0 + 5 * HOUR
    const active = ent.resolveAccess({ trialStartedAt: null, subscriptions: [{ status: 'active', periodEndsAt: periodEnd }] }, T0)
    expect(active).toEqual({ state: 'active', allowed: true, accessEndsAt: periodEnd + PLUS_LIMITS.renewalGraceMs, periodEndsAt: periodEnd })
    expect(ent.resolveAccess({ trialStartedAt: T0 - PLUS_LIMITS.trialMs, subscriptions: [{ status: 'active', periodEndsAt: periodEnd }] }, periodEnd + PLUS_LIMITS.renewalGraceMs).state)
      .toBe('expired')

    const cancelled = { trialStartedAt: T0 - PLUS_LIMITS.trialMs, subscriptions: [{ status: 'cancelled', periodEndsAt: periodEnd }] }
    expect(ent.resolveAccess(cancelled, periodEnd - 1)).toMatchObject({ state: 'cancelled', allowed: true, accessEndsAt: periodEnd })
    expect(ent.resolveAccess(cancelled, periodEnd)).toMatchObject({ state: 'expired', allowed: false })

    for (const status of ['revoked', 'expired']) {
      expect(ent.resolveAccess({ trialStartedAt: T0 - PLUS_LIMITS.trialMs, subscriptions: [{ status, periodEndsAt: periodEnd }] }, T0).allowed)
        .toBe(false)
    }
  })
})

describe('with PLUS_ENABLED off', () => {
  it('runs every turn without a limit, records nothing and starts no trial', async () => {
    delete process.env.PLUS_ENABLED
    const user = addUser()
    const expired = addUser(T0 - PLUS_LIMITS.trialMs)
    for (let i = 0; i < PLUS_LIMITS.assistantTurns + 1; i++) await handler({ userId: user, body })
    await handler({ userId: expired, body })

    expect(model).toHaveBeenCalledTimes(PLUS_LIMITS.assistantTurns + 2)
    expect(usageRows(user)).toEqual([])
    expect(trialStart(user)).toBeNull()
    expect(ent.getPlusStatus(user)).toMatchObject({ enabled: false, remaining: null, billingAvailable: false, backupsAvailable: false })
  })
})

describe('public info', () => {
  it('reports unset seller details as null and never exposes secrets', () => {
    vi.stubEnv('LAVA_API_KEY', 'secret-key')
    vi.stubEnv('LAVA_WEBHOOK_SECRET', 'secret-hook')
    vi.stubEnv('PLUS_SELLER_NAME', '  ')
    vi.stubEnv('PLUS_SUPPORT_CONTACT', 'help@example.com')
    try {
      const info = ent.plusPublicInfo()
      expect(info).toEqual({ enabled: true, seller: { name: null, inn: null }, supportContact: 'help@example.com' })
      expect(JSON.stringify(info)).not.toContain('secret')
      expect(ent.isBillingAvailable()).toBe(false)
    }
    finally {
      vi.unstubAllEnvs()
    }
  })
})
