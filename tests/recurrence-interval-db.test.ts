import Database from 'better-sqlite3'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

// server/db opens <cwd>/.data/daylik.db on import, so the suite runs in a temporary directory.
const originalCwd = process.cwd()
const workDir = mkdtempSync(join(tmpdir(), 'daylik-interval-'))

type Handler = (event: { userId: string; body?: unknown }) => Promise<any>
let post: (body: unknown) => Promise<any>
let list: () => Promise<any[]>
let sqlite: Database.Database

beforeAll(async () => {
  // A database from before intervals existed, with a task of every repeat kind.
  mkdirSync(join(workDir, '.data'))
  const old = new Database(join(workDir, '.data', 'daylik.db'))
  old.exec(`
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, project_id TEXT NOT NULL DEFAULT 'inbox', title TEXT NOT NULL,
      description TEXT, status TEXT NOT NULL DEFAULT 'todo', priority TEXT NOT NULL DEFAULT 'medium',
      due_date TEXT, due_time TEXT, labels TEXT NOT NULL DEFAULT '[]', notify_times TEXT, recurrence TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    INSERT INTO tasks (id, user_id, project_id, title, due_date, recurrence, created_at, updated_at) VALUES
      ('d', 'u', 'inbox-u', 'D', '2026-01-31', 'daily', '', ''), ('w', 'u', 'inbox-u', 'W', '2026-01-31', 'weekly', '', ''),
      ('m', 'u', 'inbox-u', 'M', '2026-01-31', 'monthly', '', ''), ('y', 'u', 'inbox-u', 'Y', '2026-01-31', 'yearly', '', ''),
      ('n', 'u', 'inbox-u', 'N', NULL, NULL, '', '');`)
  old.close()

  process.chdir(workDir)
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('requireUserId', async (event: { userId: string }) => event.userId)
  vi.stubGlobal('readBody', async (event: { body: unknown }) => event.body)
  vi.stubGlobal('broadcastSync', () => {})
  vi.stubGlobal('createError', (e: { statusCode: number; message?: string }) => Object.assign(new Error(e.message), e))
  // Dynamic on purpose: the DB module opens and migrates the file above on evaluation.
  sqlite = (await import('../server/db/index')).db.$client
  sqlite.exec(`INSERT INTO projects (id, user_id, name, created_at, updated_at) VALUES ('inbox-u', 'u', 'Inbox', '', '')`)
  const postHandler = (await import('../server/api/db/tasks.post')).default as unknown as Handler
  const getHandler = (await import('../server/api/db/tasks.get')).default as unknown as Handler
  post = body => postHandler({ userId: 'u', body })
  list = () => getHandler({ userId: 'u' })
})

afterAll(() => {
  sqlite?.close()
  process.chdir(originalCwd)
  vi.unstubAllGlobals()
})

describe('repeat interval in the database', () => {
  it('migrates existing tasks to an interval of 1 and leaves the rest of them alone', async () => {
    expect((await list()).map(t => [t.id, t.dueDate, t.recurrence, t.recurrenceInterval])).toEqual([
      ['d', '2026-01-31', 'daily', 1], ['w', '2026-01-31', 'weekly', 1], ['m', '2026-01-31', 'monthly', 1],
      ['y', '2026-01-31', 'yearly', 1], ['n', null, null, 1],
    ])
  })

  it('stores, returns and changes the interval; an edit without it keeps it', async () => {
    const created = await post({ title: 'Полить цветы', recurrence: 'daily', recurrenceInterval: 3 })
    expect(created.recurrenceInterval).toBe(3)
    const saved = async () => (await list()).find(t => t.id === created.id)
    await post({ _action: 'update', id: created.id, title: 'Полить фикус' })
    expect(await saved()).toMatchObject({ title: 'Полить фикус', recurrence: 'daily', recurrenceInterval: 3 })
    await post({ _action: 'update', id: created.id, recurrence: 'weekly', recurrenceInterval: 2 })
    expect(await saved()).toMatchObject({ recurrence: 'weekly', recurrenceInterval: 2 })
  })

  it('a create without an interval repeats every single unit', async () => {
    expect(await post({ title: 'Старый клиент', recurrence: 'daily' })).toMatchObject({ recurrenceInterval: 1 })
  })

  it.each([0, -1, 1.5, 366, '3', null])('rejects %j on create and update', async (recurrenceInterval) => {
    const before = await list()
    await expect(post({ title: 'X', recurrence: 'daily', recurrenceInterval })).rejects.toMatchObject({ statusCode: 400 })
    await expect(post({ _action: 'update', id: 'd', recurrenceInterval })).rejects.toMatchObject({ statusCode: 400 })
    expect(await list()).toEqual(before)
  })
})
