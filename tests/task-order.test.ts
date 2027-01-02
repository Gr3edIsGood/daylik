import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadBoardSort, orderBoardTasks, saveBoardSort } from '~/lib/taskOrder'
import type { Task, TaskPriority } from '~/types'

const task = (id: string, priority: TaskPriority, dueDate?: string): Task => ({
  id, projectId: 'p', title: id, status: 'todo', priority, dueDate, labels: [], createdAt: '', updatedAt: '',
})

const tasks = [
  task('undated-1', 'low'),
  task('late', 'medium', '2027-03-01'),
  task('tie-1', 'low', '2027-02-01'),
  task('undated-high', 'high'),
  task('tie-2', 'medium', '2027-02-01'),
  task('late-high', 'high', '2027-03-01'),
  task('undated-2', 'medium'),
]
const ids = (list: Task[]) => list.map(t => t.id)

describe('board task order', () => {
  it('puts the nearest due date first, undated last, ties in original order', () => {
    expect(ids(orderBoardTasks(tasks, 'dueDate'))).toEqual([
      'tie-1', 'tie-2', 'late', 'late-high', 'undated-1', 'undated-high', 'undated-2',
    ])
  })

  it('puts high priority first, then follows the due date', () => {
    expect(ids(orderBoardTasks(tasks, 'priority'))).toEqual([
      'late-high', 'undated-high', 'tie-1', 'tie-2', 'late', 'undated-1', 'undated-2',
    ])
  })

  it('gives the original order back after sorting', () => {
    const before = ids(tasks)
    orderBoardTasks(tasks, 'dueDate')
    orderBoardTasks(tasks, 'priority')
    expect(ids(orderBoardTasks(tasks, 'original'))).toEqual(before)
  })
})

describe('remembered board sort', () => {
  /** One browser's localStorage. */
  const device = () => {
    const store = new Map<string, string>()
    return {
      store,
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
    }
  }

  beforeEach(() => { vi.stubGlobal('localStorage', device()) })
  afterEach(() => { vi.unstubAllGlobals() })

  it('starts in the original order and keeps every choice, including the reset', () => {
    expect(loadBoardSort('ann', 'p1')).toBe('original')
    for (const sort of ['dueDate', 'priority', 'original'] as const) {
      saveBoardSort('ann', 'p1', sort)
      expect(loadBoardSort('ann', 'p1')).toBe(sort)
    }
  })

  it('keeps users, projects and devices apart', () => {
    saveBoardSort('ann', 'p1', 'dueDate')
    saveBoardSort('bob', 'p1', 'priority')
    expect(loadBoardSort('ann', 'p1')).toBe('dueDate')
    expect(loadBoardSort('bob', 'p1')).toBe('priority')
    expect(loadBoardSort('ann', 'p2')).toBe('original')

    vi.stubGlobal('localStorage', device())
    expect(loadBoardSort('ann', 'p1')).toBe('original')
  })

  it('falls back to the original order on an unknown value', () => {
    const browser = device()
    vi.stubGlobal('localStorage', browser)
    saveBoardSort('ann', 'p1', 'dueDate')
    for (const key of browser.store.keys()) browser.store.set(key, 'title')
    expect(loadBoardSort('ann', 'p1')).toBe('original')
  })
})
