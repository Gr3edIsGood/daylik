import { createRequire } from 'node:module'
import { createPinia, setActivePinia } from 'pinia'
import type * as Vue from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DraftAction, TurnResponse } from '../shared/assistant'
import { UNDO_LIMIT_MS, usePendingDeletions } from '../app/stores/pendingDeletions'
import { useProjectsStore } from '../app/stores/projects'
import { useTasksStore } from '../app/stores/tasks'

/**
 * A chat edit applied to a task that waits out its undo window, with the real
 * stores: the edit must land at the first attempt, with a write number above
 * the one the server holds, and the task must stay.
 */

const require = createRequire(import.meta.url)
// `vue` is not resolvable from the repo root.
const vue = createRequire(require.resolve('nuxt/package.json'))('vue') as typeof Vue

const edit: DraftAction = { id: 'u1', type: 'update_task', taskId: 't', taskTitle: 'Bread 2', changes: { title: 'Bread 3' } }

/** The server's row: an earlier chat edit has already taken a write number. */
const row = { id: 't', projectId: 'p1', title: 'Bread 2', status: 'todo', priority: 'medium', labels: [], writeSeq: 4, createdAt: '', updatedAt: '' }
let server: typeof row
/** Write numbers of the updates that reached the server. */
let seqs: number[]
let deleted: string[]

beforeEach(() => {
  vi.useFakeTimers()
  setActivePinia(createPinia())
  for (const key of ['ref', 'computed', 'readonly', 'shallowRef', 'toRaw', 'watch', 'effectScope'] as const) vi.stubGlobal(key, vue[key])
  vi.stubGlobal('onMounted', () => {})
  vi.stubGlobal('useI18n', () => ({ locale: vue.ref('en') }))
  server = { ...row }
  seqs = []
  deleted = []
  vi.stubGlobal('$fetch', async (url: string, options?: { body?: Record<string, unknown> }) => {
    if (url === '/api/assistant/turn') return { reply: 'Ready', needsAnswer: false, draft: [edit] } satisfies TurnResponse
    const { _action, id, writeSeq, ...data } = options?.body ?? {}
    if (!_action) return [{ ...server }]
    if (_action === 'delete') {
      deleted.push(String(id))
      return { ok: true }
    }
    // tasks.post.ts: a numbered edit lands only above the recorded number.
    seqs.push(writeSeq as number)
    if ((writeSeq as number) <= server.writeSeq) return { ok: true, applied: false, writeSeq: server.writeSeq }
    Object.assign(server, data, { writeSeq })
    return { ok: true, applied: true, writeSeq }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it.each(['task', 'project'] as const)('applies the edit at once while the %s waits to be deleted, and keeps it', async (kind) => {
  // Dynamic: the module reads the Nuxt globals stubbed above while it loads.
  const { useAssistant, __assistantTest } = await import('../app/composables/useAssistant')
  __assistantTest({ reset: true })
  const tasks = useTasksStore()
  tasks.all = [{ ...row }] as never
  const projects = useProjectsStore()
  projects.all = [{ id: 'p1', name: 'Home' }] as never

  const chat = useAssistant()
  await chat.send('Rename Bread 2 to Bread 3')
  if (kind === 'task') tasks.remove('t')
  else projects.remove('p1')
  expect(tasks.items).toEqual([])

  expect(await chat.apply()).toBe(true)
  expect(chat.error.value).toBeNull()
  expect(seqs).toEqual([5])
  expect(server).toMatchObject({ title: 'Bread 3', writeSeq: 5 })
  expect(tasks.items).toMatchObject([{ id: 't', title: 'Bread 3', writeSeq: 5 }])

  expect(usePendingDeletions().entries).toEqual([])
  await vi.advanceTimersByTimeAsync(UNDO_LIMIT_MS)
  expect(deleted).toEqual([])
})
