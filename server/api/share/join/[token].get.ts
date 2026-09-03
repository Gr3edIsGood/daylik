/**
 * GET /api/share/join/:token
 *
 * Public endpoint — returns invite metadata so the join page can render
 * before the user is authenticated.
 */
import { db }               from '../../../db/index'
import { projectShares, projects, users } from '../../../db/schema'
import { eq, and }          from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')!

  const share = db.select()
    .from(projectShares)
    .where(and(eq(projectShares.token, token), eq(projectShares.status, 'pending')))
    .get()

  if (!share) throw createError({ statusCode: 404, message: 'Invite not found or already used' })

  const project = db.select({ name: projects.name, icon: projects.icon, color: projects.color })
    .from(projects).where(eq(projects.id, share.projectId)).get()

  const owner = db.select({ username: users.username, displayName: users.displayName })
    .from(users).where(eq(users.id, share.ownerUserId)).get()

  return {
    projectId:   share.projectId,
    projectName: project?.name ?? '?',
    projectIcon: project?.icon ?? '📂',
    projectColor: project?.color ?? '#64748B',
    permission:  share.permission as 'view' | 'edit',
    ownerName:   owner?.displayName || owner?.username || 'Someone',
  }
})
