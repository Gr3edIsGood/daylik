import { db } from '../../db/index'
import { financeAccounts, financeCategories, transactions } from '../../db/schema'
import { eq, desc } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const userId = await requireUserId(event)

  // Same contract as the Inbox project in projects.get.ts: a finance module
  // with no account and no categories has nowhere to put a tap, so the first
  // read materializes the starter set. Idempotent.
  ensureFinanceBootstrap(userId)

  const accountRows = db.select({
    id:                  financeAccounts.id,
    slug:                financeAccounts.slug,
    name:                financeAccounts.name,
    kind:                financeAccounts.kind,
    openingBalanceMinor: financeAccounts.openingBalanceMinor,
    archived:            financeAccounts.archived,
    createdAt:           financeAccounts.createdAt,
    updatedAt:           financeAccounts.updatedAt,
  })
    .from(financeAccounts)
    .where(eq(financeAccounts.userId, userId))
    .all()

  const categoryRows = db.select({
    id:                financeCategories.id,
    slug:              financeCategories.slug,
    name:              financeCategories.name,
    icon:              financeCategories.icon,
    color:             financeCategories.color,
    kind:              financeCategories.kind,
    monthlyLimitMinor: financeCategories.monthlyLimitMinor,
    sortOrder:         financeCategories.sortOrder,
    createdAt:         financeCategories.createdAt,
    updatedAt:         financeCategories.updatedAt,
  })
    .from(financeCategories)
    .where(eq(financeCategories.userId, userId))
    .orderBy(financeCategories.sortOrder)
    .all()

  const transactionRows = db.select({
    id:          transactions.id,
    kind:        transactions.kind,
    amountMinor: transactions.amountMinor,
    accountId:   transactions.accountId,
    toAccountId: transactions.toAccountId,
    categoryId:  transactions.categoryId,
    projectId:   transactions.projectId,
    date:        transactions.date,
    note:        transactions.note,
    createdAt:   transactions.createdAt,
    updatedAt:   transactions.updatedAt,
  })
    .from(transactions)
    .where(eq(transactions.userId, userId))
    .orderBy(desc(transactions.date), desc(transactions.createdAt))
    .all()

  return {
    accounts: accountRows.map(r => ({
      ...r,
      kind:     r.kind as 'cash' | 'card' | 'savings',
      archived: Boolean(r.archived),
    })),
    categories: categoryRows.map(r => ({
      ...r,
      kind: r.kind as 'expense' | 'income',
    })),
    transactions: transactionRows.map(r => ({
      ...r,
      kind: r.kind as 'expense' | 'income' | 'transfer',
    })),
  }
})
