import { describe, expect, it } from 'vitest'
import { orderBoardTasks } from '~/lib/taskOrder'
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
