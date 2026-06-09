/**
 * Permission helpers for the project sharing system.
 *
 * Permission levels:
 *   'owner' — owns the project (full control)
 *   'edit'  — shared with edit permission (can add/edit tasks, cannot delete)
 *   'view'  — shared with view permission (read-only)
 *   null    — no access
 *
 * Only task creators can delete their own tasks (regardless of project role).
 * Only project owners can share, revoke, or modify project settings.
 */

import { db }                         from '../db/index'
import { projects, projectShares }    from '../db/schema'
import { eq, and }                    from 'drizzle-orm'

export type ProjectPermission = 'owner' | 'edit' | 'view' | null

/** Returns the caller's access level for a project, or null if no access. */
export function getProjectPermission(userId: string, projectId: string): ProjectPermission {
  const project = db
    .select({ userId: projects.userId })
    .from(projects)
    .where(eq(projects.id, projectId))
    .get()

  if (!project) return null
  if (project.userId === userId) return 'owner'

  const share = db
    .select({ permission: projectShares.permission })
    .from(projectShares)
    .where(and(
      eq(projectShares.projectId,        projectId),
      eq(projectShares.sharedWithUserId, userId),
      eq(projectShares.status,           'accepted'),
    ))
    .get()

  if (!share) return null
  return share.permission as 'view' | 'edit'
}

/**
 * Returns all user IDs that should receive a WS broadcast when tasks in a
 * project change: the owner + everyone with an accepted share.
 */
export function getProjectUserIds(projectId: string): string[] {
  const project = db
    .select({ userId: projects.userId })
    .from(projects)
    .where(eq(projects.id, projectId))
    .get()

  if (!project) return []

  const shares = db
    .select({ sharedWithUserId: projectShares.sharedWithUserId })
    .from(projectShares)
    .where(and(
      eq(projectShares.projectId, projectId),
      eq(projectShares.status,    'accepted'),
    ))
    .all()

  const ids = [project.userId]
  for (const s of shares) {
    if (s.sharedWithUserId) ids.push(s.sharedWithUserId)
  }
  return ids
}
