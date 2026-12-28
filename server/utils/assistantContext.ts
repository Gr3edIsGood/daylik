import { and, eq } from 'drizzle-orm'
import { db } from '../db/index'
import {
  contacts,
  financeAccounts,
  financeCategories,
  projectShares,
  projects,
  routines,
  tasks,
} from '../db/schema'
import en from '../../i18n/en.json'
import ru from '../../i18n/ru.json'
import type { AssistantContext } from './assistant'

const FINANCE_LABELS = { en: en.finance, ru: ru.finance } as const

/**
 * The caller's data the assistant may read and reference: own projects plus
 * projects shared with *edit* rights (view-only ones can't be written, so the
 * model never sees them as targets). Finance labels are localized the same way
 * the client does it (useFinanceLabels), so the model reads what the user reads.
 */
export function loadAssistantContext(userId: string, locale: 'ru' | 'en'): AssistantContext {
  const inboxId = `inbox-${userId}`
  ensureFinanceBootstrap(userId)

  const own = db.select({ id: projects.id, name: projects.name, status: projects.status })
    .from(projects).where(eq(projects.userId, userId)).all()
  const sharedEditable = db.select({ id: projects.id, name: projects.name, status: projects.status })
    .from(projectShares)
    .innerJoin(projects, eq(projectShares.projectId, projects.id))
    .where(and(
      eq(projectShares.sharedWithUserId, userId),
      eq(projectShares.status, 'accepted'),
      eq(projectShares.permission, 'edit'),
    ))
    .all()

  const writable = [...own, ...sharedEditable]
  const writableIds = new Set(writable.map(p => p.id))

  const taskRows = db.select({
    id:        tasks.id,
    title:     tasks.title,
    projectId: tasks.projectId,
    status:    tasks.status,
    priority:  tasks.priority,
    dueDate:   tasks.dueDate,
    dueTime:   tasks.dueTime,
    updatedAt: tasks.updatedAt,
  }).from(tasks).all().filter(t => writableIds.has(t.projectId))

  const labels = FINANCE_LABELS[locale] as { cat: Record<string, string>; account_labels: Record<string, string> }
  const categoryRows = db.select().from(financeCategories)
    .where(eq(financeCategories.userId, userId)).orderBy(financeCategories.sortOrder).all()
  const accountRows = db.select().from(financeAccounts)
    .where(and(eq(financeAccounts.userId, userId), eq(financeAccounts.archived, false))).all()

  return {
    inboxId,
    projects: writable.filter(p => p.id !== inboxId),
    tasks:    taskRows,
    contacts: db.select({ id: contacts.id, name: contacts.name, relationship: contacts.relationship })
      .from(contacts).where(eq(contacts.userId, userId)).all(),
    routines: db.select({ title: routines.title, active: routines.active })
      .from(routines).where(eq(routines.userId, userId)).all(),
    categories: categoryRows.map(c => ({
      id:    c.id,
      label: (c.slug && labels.cat[c.slug]) || c.name,
      kind:  c.kind as 'expense' | 'income',
    })),
    accounts: accountRows.map(a => ({
      id:    a.id,
      label: (a.slug && labels.account_labels[a.slug]) || a.name,
    })),
  }
}
