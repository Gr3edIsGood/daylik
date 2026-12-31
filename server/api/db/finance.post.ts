import { db } from '../../db/index'
import { financeAccounts, financeCategories, transactions } from '../../db/schema'
import { eq, and } from 'drizzle-orm'
import { deleteWithUndo } from '../../utils/deletionUndo'

/**
 * Finance mutations for all three entities behind one route.
 *
 * Body: { _entity: 'transaction' | 'category' | 'account', _action?: 'update' | 'delete', ...fields }
 * No `_action` → create (returns the created row in client shape).
 *
 * Writable fields are whitelisted per entity rather than spread from the body:
 * `userId` must never be client-settable, and an unknown key would blow up the
 * Drizzle `set()` builder at runtime instead of being ignored.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Amounts are integers of minor units, always positive — direction lives in
 * `kind`. A NaN or float slipping through here corrupts every derived total
 * downstream (month summary, budgets, balances), so it's a hard 400.
 */
function assertAmountMinor(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw createError({
      statusCode:    400,
      statusMessage: 'amountMinor must be a positive integer of minor units',
    })
  }
  return value
}

function assertDate(value: unknown): string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) {
    throw createError({ statusCode: 400, statusMessage: 'date must be YYYY-MM-DD' })
  }
  return value
}

/** Copy only the listed keys that the caller actually sent (undefined = untouched). */
function pickPresent<T extends object>(
  body: Record<string, unknown>,
  keys: readonly (keyof T & string)[],
): Partial<T> {
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    if (body[key] !== undefined) out[key] = body[key]
  }
  return out as Partial<T>
}

const TRANSACTION_FIELDS = ['kind', 'amountMinor', 'accountId', 'toAccountId', 'categoryId', 'projectId', 'date', 'note'] as const
const CATEGORY_FIELDS    = ['name', 'icon', 'color', 'kind', 'monthlyLimitMinor', 'sortOrder'] as const
const ACCOUNT_FIELDS     = ['name', 'kind', 'openingBalanceMinor', 'archived'] as const

function requireId(body: Record<string, unknown>): string {
  if (typeof body.id !== 'string' || !body.id) {
    throw createError({ statusCode: 400, statusMessage: 'id is required' })
  }
  return body.id
}

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)
  const body   = await readBody(event) as Record<string, unknown>
  const now    = new Date().toISOString()
  const action = body._action as 'update' | 'delete' | undefined

  switch (body._entity) {
    // ── Transactions ────────────────────────────────────────────────────────
    case 'transaction': {
      if (action === 'delete') {
        const id = requireId(body)
        const exists = db.select({ id: transactions.id }).from(transactions)
          .where(and(eq(transactions.id, id), eq(transactions.userId, userId))).get()
        if (!exists) throw createError({ statusCode: 404, statusMessage: 'Transaction not found' })
        const { undoId } = deleteWithUndo(userId, 'transaction', id, crypto.randomUUID())
        broadcastSync(userId, 'finance')
        return { ok: true, undoId }
      }

      if (action === 'update') {
        const id   = requireId(body)
        const data = pickPresent<typeof transactions.$inferInsert>(body, TRANSACTION_FIELDS)
        // Validate on edit too — an edited amount corrupts totals exactly as
        // badly as a created one.
        if (data.amountMinor !== undefined) data.amountMinor = assertAmountMinor(data.amountMinor)
        if (data.date        !== undefined) data.date        = assertDate(data.date)
        db.update(transactions)
          .set({ ...data, updatedAt: now })
          .where(and(eq(transactions.id, id), eq(transactions.userId, userId)))
          .run()
        broadcastSync(userId, 'finance')
        return { ok: true }
      }

      const row = {
        id:          crypto.randomUUID(),
        userId,
        kind:        (body.kind as string) ?? 'expense',
        amountMinor: assertAmountMinor(body.amountMinor),
        accountId:   (body.accountId   as string | null) ?? null,
        toAccountId: (body.toAccountId as string | null) ?? null,
        categoryId:  (body.categoryId  as string | null) ?? null,
        projectId:   (body.projectId   as string | null) ?? null,
        date:        assertDate(body.date),
        note:        (body.note as string | null) ?? null,
        createdAt:   now,
        updatedAt:   now,
      }
      db.insert(transactions).values(row).run()
      broadcastSync(userId, 'finance')
      const { userId: _txUser, ...transaction } = row
      return transaction
    }

    // ── Categories ──────────────────────────────────────────────────────────
    case 'category': {
      if (action === 'delete') {
        const id = requireId(body)
        const exists = db.select({ id: financeCategories.id }).from(financeCategories)
          .where(and(eq(financeCategories.id, id), eq(financeCategories.userId, userId))).get()
        if (!exists) throw createError({ statusCode: 404, statusMessage: 'Category not found' })
        const { undoId } = deleteWithUndo(userId, 'category', id, crypto.randomUUID())
        broadcastSync(userId, 'finance')
        return { ok: true, undoId }
      }

      if (action === 'update') {
        const id = requireId(body)
        db.update(financeCategories)
          .set({ ...pickPresent<typeof financeCategories.$inferInsert>(body, CATEGORY_FIELDS), updatedAt: now })
          .where(and(eq(financeCategories.id, id), eq(financeCategories.userId, userId)))
          .run()
        broadcastSync(userId, 'finance')
        return { ok: true }
      }

      const row = {
        id:                crypto.randomUUID(),
        userId,
        // Slugs identify seeded categories the client localizes; anything
        // created here is user-authored and renders its typed `name`.
        slug:              null,
        name:              (body.name as string) ?? '',
        icon:              (body.icon as string) ?? '💸',
        color:             (body.color as string) ?? '#64748B',
        kind:              (body.kind as string) ?? 'expense',
        monthlyLimitMinor: (body.monthlyLimitMinor as number | null) ?? null,
        sortOrder:         (body.sortOrder as number) ?? 0,
        createdAt:         now,
        updatedAt:         now,
      }
      db.insert(financeCategories).values(row).run()
      broadcastSync(userId, 'finance')
      const { userId: _catUser, ...category } = row
      return category
    }

    // ── Accounts ────────────────────────────────────────────────────────────
    case 'account': {
      if (action === 'delete') {
        const id = requireId(body)
        const exists = db.select({ id: financeAccounts.id }).from(financeAccounts)
          .where(and(eq(financeAccounts.id, id), eq(financeAccounts.userId, userId))).get()
        if (!exists) throw createError({ statusCode: 404, statusMessage: 'Account not found' })
        const { undoId } = deleteWithUndo(userId, 'account', id, crypto.randomUUID())
        broadcastSync(userId, 'finance')
        return { ok: true, undoId }
      }

      if (action === 'update') {
        const id = requireId(body)
        db.update(financeAccounts)
          .set({ ...pickPresent<typeof financeAccounts.$inferInsert>(body, ACCOUNT_FIELDS), updatedAt: now })
          .where(and(eq(financeAccounts.id, id), eq(financeAccounts.userId, userId)))
          .run()
        broadcastSync(userId, 'finance')
        return { ok: true }
      }

      const row = {
        id:                  crypto.randomUUID(),
        userId,
        slug:                null,
        name:                (body.name as string) ?? '',
        kind:                (body.kind as string) ?? 'cash',
        openingBalanceMinor: (body.openingBalanceMinor as number) ?? 0,
        archived:            Boolean(body.archived ?? false),
        createdAt:           now,
        updatedAt:           now,
      }
      db.insert(financeAccounts).values(row).run()
      broadcastSync(userId, 'finance')
      const { userId: _accUser, ...account } = row
      return account
    }

    default:
      throw createError({
        statusCode:    400,
        statusMessage: `Unknown finance entity: ${String(body._entity)}`,
      })
  }
})
