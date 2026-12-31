import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DraftAction, TurnResponse } from '../shared/assistant'
import type { PlusStatusResponse } from '../shared/plus'

const store = vi.hoisted(() => ({ items: [], hydrate: async () => {} }))
vi.mock('~/stores/contacts', () => ({ useContactsStore: () => store }))
vi.mock('~/stores/finance', () => ({ useFinanceStore: () => store }))
vi.mock('~/stores/library', () => ({ useLibraryStore: () => store }))
vi.mock('~/stores/projects', () => ({ useProjectsStore: () => store }))
vi.mock('~/stores/routines', () => ({ useRoutinesStore: () => store }))
vi.mock('~/stores/tasks', () => ({ useTasksStore: () => store }))

// Vue is not a direct dependency, and these tests only read state after each call,
// so plain boxes stand in for Nuxt's auto-imported reactivity helpers.
// The conversation is a module-level singleton (the shared-account persistence
// work), so it evaluates `watch`/`effectScope` at import time and its state
// outlives a test: the reactive helpers must exist before the dynamic import,
// and beforeEach resets the module, as tests/assistant-conversation.test.ts does.
const ref = <T>(value: T) => ({ value })
const fetchMock = vi.fn()
let mounted: (() => unknown) | undefined
Object.assign(globalThis, {
  ref,
  shallowRef: ref,
  computed: <T>(get: () => T) => ({ get value() { return get() } }),
  readonly: <T>(value: T) => value,
  toRaw: <T>(value: T) => value,
  watch: () => {},
  effectScope: () => ({ run: <T>(fn: () => T): T => fn() }),
  onBeforeUnmount: () => {},
  onMounted: (fn: () => unknown) => { mounted = fn },
  useI18n: () => ({ locale: ref('ru') }),
  $fetch: fetchMock,
})

let useAssistant: typeof import('../app/composables/useAssistant')['useAssistant']

beforeEach(async () => {
  const mod = await import('../app/composables/useAssistant')
  useAssistant = mod.useAssistant
  mod.__assistantTest({ reset: true })
  fetchMock.mockReset()
  mounted = undefined
})

const task: DraftAction = { id: 'a1', type: 'create_task', title: 'Позвонить Маше' } as DraftAction
const reply: TurnResponse = { reply: 'Записал', needsAnswer: false, draft: [task] } as TurnResponse

function httpError(statusCode: number, message: string, data?: unknown) {
  return Object.assign(new Error(message), { statusCode, data: { statusCode, message, data } })
}

function status(state: PlusStatusResponse['state']): PlusStatusResponse {
  return {
    enabled: true, state, accessEndsAt: null, periodEndsAt: null, remaining: 20, resetAt: null,
    billingAvailable: true, backupsAvailable: true,
  }
}

/** Starts a conversation with one accepted turn, so a failing turn has a draft to keep. */
async function withDraft() {
  const assistant = useAssistant()
  fetchMock.mockResolvedValueOnce(reply)
  expect(await assistant.send('Позвонить Маше')).toBe(true)
  return assistant
}

describe('useAssistant Daylik+ errors', () => {
  it('keeps the conversation and draft on 402 plus_required', async () => {
    const assistant = await withDraft()
    fetchMock.mockRejectedValueOnce(httpError(402, 'plus_required'))

    expect(await assistant.send('Ещё купить хлеб')).toBe(false)
    expect(assistant.error.value).toBe('voice.error_plus_required')
    expect(assistant.draft.value).toEqual([task])
    expect(assistant.messages.value.map(m => m.content)).toEqual(['Позвонить Маше', 'Записал'])
    expect(assistant.phase.value).toBe('idle')
  })

  it('reports the reset time on 429 plus_limit and keeps the draft', async () => {
    const assistant = await withDraft()
    fetchMock.mockRejectedValueOnce(httpError(429, 'plus_limit', { resetAt: '2026-12-31T09:30:00.000Z' }))

    expect(await assistant.send('Ещё купить хлеб')).toBe(false)
    expect(assistant.error.value).toBe('voice.error_plus_limit')
    expect(assistant.limitResetAt.value).toBe('2026-12-31T09:30:00.000Z')
    expect(assistant.draft.value).toEqual([task])
  })

  it('keeps assistant_busy as the overloaded state', async () => {
    const assistant = useAssistant()
    fetchMock.mockRejectedValueOnce(httpError(429, 'assistant_busy'))

    expect(await assistant.send('Купить хлеб')).toBe(false)
    expect(assistant.error.value).toBe('voice.error_busy')
    expect(assistant.limitResetAt.value).toBeNull()
  })

  it('clears the reset time when the next turn starts', async () => {
    const assistant = useAssistant()
    fetchMock.mockRejectedValueOnce(httpError(429, 'plus_limit', { resetAt: '2026-12-31T09:30:00.000Z' }))
    await assistant.send('Купить хлеб')
    fetchMock.mockResolvedValueOnce(reply)

    expect(await assistant.send('Купить хлеб')).toBe(true)
    expect(assistant.error.value).toBeNull()
    expect(assistant.limitResetAt.value).toBeNull()
  })

  it('announces an available trial until the first successful turn starts it', async () => {
    const assistant = useAssistant()
    fetchMock.mockResolvedValueOnce(status('trial_available'))
    await mounted?.()
    expect(assistant.trialAvailable.value).toBe(true)

    fetchMock.mockResolvedValueOnce(reply).mockResolvedValueOnce(status('trial'))
    await assistant.send('Купить хлеб')
    await vi.waitFor(() => expect(assistant.trialAvailable.value).toBe(false))
  })

  it('does not announce a trial while Daylik+ is off', async () => {
    const assistant = useAssistant()
    fetchMock.mockResolvedValueOnce({ ...status('trial_available'), enabled: false, remaining: null })
    await mounted?.()
    expect(assistant.trialAvailable.value).toBe(false)
  })
})
