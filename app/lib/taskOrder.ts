import type { Task } from '~/types'

export type BoardSort = 'original' | 'dueDate' | 'priority'

/** Nearest due date first; undated tasks sink to the end. */
export function compareTaskDueDate(a: Task, b: Task): number {
  return (a.dueDate || 'z').localeCompare(b.dueDate || 'z')
}

/** High priority first, then the nearest due date. */
export function compareTaskPriority(a: Task, b: Task): number {
  return Number(b.priority === 'high') - Number(a.priority === 'high') || compareTaskDueDate(a, b)
}

/** Never reorders `tasks` itself; equal tasks keep their original order. */
export function orderBoardTasks(tasks: Task[], sort: BoardSort): Task[] {
  if (sort === 'original') return tasks
  return [...tasks].sort(sort === 'dueDate' ? compareTaskDueDate : compareTaskPriority)
}

/** Carries the user id, so two accounts on one browser keep separate choices. */
const boardSortKey = (userId: string, projectId: string) => `daylik:boardSort:${userId}:${projectId}`

/** A missing or unknown value means the original order. */
export function loadBoardSort(userId: string, projectId: string): BoardSort {
  const stored = localStorage.getItem(boardSortKey(userId, projectId))
  return stored === 'dueDate' || stored === 'priority' ? stored : 'original'
}

export function saveBoardSort(userId: string, projectId: string, sort: BoardSort) {
  localStorage.setItem(boardSortKey(userId, projectId), sort)
}
