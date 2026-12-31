import { defineStore } from 'pinia'
import type {
  CategorySpend,
  FinanceAccount,
  FinanceCategory,
  MonthSummary,
  Transaction,
} from '~/types'
import { currentMonthKey, localDateKey, shiftMonthKey } from '~/lib/money'

export interface TrendPoint {
  /** YYYY-MM */
  month: string
  incomeMinor: number
  expenseMinor: number
}

interface FinancePayload {
  accounts: FinanceAccount[]
  categories: FinanceCategory[]
  transactions: Transaction[]
}

const ENDPOINT = '/api/db/finance'

/** YYYY-MM slice of a YYYY-MM-DD key — cheaper and safer than parsing a Date. */
function monthOf(date: string): string {
  return date.slice(0, 7)
}

/**
 * Finance store.
 *
 * Everything is derived from `transactions`: no total is ever cached in state,
 * so editing or deleting a single row can't leave a stale balance behind.
 * Transfers move money between accounts — they are excluded from income,
 * expense and category rollups, but they do move `accountBalanceMinor`.
 */
export const useFinanceStore = defineStore('finance', {
  state: () => ({
    accounts:     [] as FinanceAccount[],
    categories:   [] as FinanceCategory[],
    transactions: [] as Transaction[],
    loaded:       false,
  }),

  getters: {
    categoryById: (s) => (id: string): FinanceCategory | undefined =>
      s.categories.find((c) => c.id === id),

    accountById: (s) => (id: string): FinanceAccount | undefined =>
      s.accounts.find((a) => a.id === id),

    expenseCategories: (s): FinanceCategory[] =>
      s.categories.filter((c) => c.kind === 'expense').sort((a, b) => a.sortOrder - b.sortOrder),

    incomeCategories: (s): FinanceCategory[] =>
      s.categories.filter((c) => c.kind === 'income').sort((a, b) => a.sortOrder - b.sortOrder),

    /** Net worth across every account. Transfers cancel out and are skipped. */
    balanceMinor: (s): number => {
      let total = 0
      for (const a of s.accounts) total += a.openingBalanceMinor
      for (const t of s.transactions) {
        if (t.kind === 'income')       total += t.amountMinor
        else if (t.kind === 'expense') total -= t.amountMinor
      }
      return total
    },

    accountBalanceMinor: (s) => (accountId: string): number => {
      let total = s.accounts.find((a) => a.id === accountId)?.openingBalanceMinor ?? 0
      for (const t of s.transactions) {
        if (t.kind === 'transfer') {
          if (t.accountId   === accountId) total -= t.amountMinor
          if (t.toAccountId === accountId) total += t.amountMinor
          continue
        }
        if (t.accountId !== accountId) continue
        if (t.kind === 'income') total += t.amountMinor
        else                     total -= t.amountMinor
      }
      return total
    },

    /** Every transaction whose date falls in `period` (YYYY-MM-DD / YYYY-MM / YYYY), newest first. */
    forPeriod: (s) => (period: string): Transaction[] =>
      s.transactions
        .filter((t) => t.date.startsWith(period))
        .sort((a, b) =>
          a.date === b.date
            ? b.createdAt.localeCompare(a.createdAt)
            : b.date.localeCompare(a.date),
        ),

    /**
     * Totals for `period` (day / month / year key — date-prefix match).
     * Budget totals are monthly limits, so they are only meaningful when the
     * period is a whole month; for day and year views they stay zeroed.
     */
    summaryFor: (s) => (period: string): MonthSummary => {
      let incomeMinor  = 0
      let expenseMinor = 0
      const spentByCategory = new Map<string, number>()

      for (const t of s.transactions) {
        if (!t.date.startsWith(period)) continue
        if (t.kind === 'income') { incomeMinor += t.amountMinor; continue }
        if (t.kind !== 'expense') continue           // transfer — not spending
        expenseMinor += t.amountMinor
        if (t.categoryId) {
          spentByCategory.set(t.categoryId, (spentByCategory.get(t.categoryId) ?? 0) + t.amountMinor)
        }
      }

      // Budget totals only count categories that actually declare a limit —
      // otherwise "spent vs budget" would compare against an imaginary ceiling.
      let budgetMinor        = 0
      let budgetedSpentMinor = 0
      if (period.length === 7) {
        for (const c of s.categories) {
          if (c.kind !== 'expense' || !c.monthlyLimitMinor) continue
          budgetMinor        += c.monthlyLimitMinor
          budgetedSpentMinor += spentByCategory.get(c.id) ?? 0
        }
      }

      return {
        month: period,
        incomeMinor,
        expenseMinor,
        netMinor: incomeMinor - expenseMinor,
        budgetMinor,
        budgetedSpentMinor,
      }
    },
    /**
     * Expense categories for `period` (day / month / year key), biggest first.
     * A category with no spend and no budget is omitted — it has nothing to
     * render — but a budgeted one is kept at 0 so its untouched budget shows.
     */
    spendByCategory: (s) => (period: string): CategorySpend[] => {
      const spent = new Map<string, number>()
      let total = 0

      for (const t of s.transactions) {
        if (t.kind !== 'expense' || !t.date.startsWith(period)) continue
        total += t.amountMinor
        if (t.categoryId) {
          spent.set(t.categoryId, (spent.get(t.categoryId) ?? 0) + t.amountMinor)
        }
      }

      return s.categories
        .filter((c) => c.kind === 'expense')
        .map((category): CategorySpend => {
          const spentMinor = spent.get(category.id) ?? 0
          return {
            category,
            spentMinor,
            share:      total > 0 ? spentMinor / total : 0,
            limitRatio: category.monthlyLimitMinor ? spentMinor / category.monthlyLimitMinor : null,
          }
        })
        .filter((row) => row.spentMinor > 0 || row.limitRatio !== null)
        .sort((a, b) => b.spentMinor - a.spentMinor)
    },

    /** Last `months` months, oldest → newest; the final entry is this month. */
    trend: (s) => (months: number): TrendPoint[] => {
      const base    = currentMonthKey()
      const buckets = new Map<string, TrendPoint>()

      for (let i = months - 1; i >= 0; i--) {
        const month = shiftMonthKey(base, -i)
        buckets.set(month, { month, incomeMinor: 0, expenseMinor: 0 })
      }

      for (const t of s.transactions) {
        const bucket = buckets.get(monthOf(t.date))
        if (!bucket) continue
        if (t.kind === 'income')       bucket.incomeMinor  += t.amountMinor
        else if (t.kind === 'expense') bucket.expenseMinor += t.amountMinor
      }

      return [...buckets.values()]
    },

    spentTodayMinor: (s): number => {
      const today = localDateKey()
      let total = 0
      for (const t of s.transactions) {
        if (t.kind === 'expense' && t.date === today) total += t.amountMinor
      }
      return total
    },
  },

  actions: {
    async hydrate() {
      if (this.loaded) return
      const data = await $fetch<FinancePayload>(ENDPOINT)
      this.accounts     = data.accounts
      this.categories   = data.categories
      this.transactions = data.transactions
      this.loaded       = true
    },

    // ── Transactions ────────────────────────────────────────────────────────

    async addTransaction(data: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'>): Promise<Transaction> {
      const transaction = await $fetch<Transaction>(ENDPOINT, {
        method: 'POST',
        body:   { _entity: 'transaction', ...data },
      })
      this.transactions.unshift(transaction)
      return transaction
    },

    async updateTransaction(id: string, data: Partial<Omit<Transaction, 'id' | 'createdAt'>>) {
      await $fetch(ENDPOINT, {
        method: 'POST',
        body:   { _entity: 'transaction', _action: 'update', id, ...data },
      })
      const idx = this.transactions.findIndex((t) => t.id === id)
      if (idx !== -1) {
        this.transactions[idx] = { ...this.transactions[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    /** Optimistic: the row leaves the list at once; a failed request puts it back at its index. */
    async removeTransaction(id: string): Promise<{ undoId: string } | null> {
      const index = this.transactions.findIndex(t => t.id === id)
      if (index === -1) return null
      const removed = this.transactions[index]!
      this.transactions.splice(index, 1)
      try {
        return await $fetch<{ ok: boolean; undoId: string }>(ENDPOINT, {
          method: 'POST',
          body:   { _entity: 'transaction', _action: 'delete', id },
        })
      }
      catch (err) {
        this.transactions.splice(Math.min(index, this.transactions.length), 0, removed)
        throw err
      }
    },

    /** Restores the transaction: re-reads the whole payload (balances are derived). */
    async restoreTransaction(undoId: string) {
      await $fetch(`/api/undo/${undoId}`, { method: 'POST' })
      this.loaded = false
      await this.hydrate()
    },

    // ── Categories ──────────────────────────────────────────────────────────

    async addCategory(data: Omit<FinanceCategory, 'id' | 'createdAt' | 'updatedAt'>): Promise<FinanceCategory> {
      const category = await $fetch<FinanceCategory>(ENDPOINT, {
        method: 'POST',
        body:   { _entity: 'category', ...data },
      })
      this.categories.push(category)
      return category
    },

    async updateCategory(id: string, data: Partial<Omit<FinanceCategory, 'id' | 'createdAt'>>) {
      await $fetch(ENDPOINT, {
        method: 'POST',
        body:   { _entity: 'category', _action: 'update', id, ...data },
      })
      const idx = this.categories.findIndex((c) => c.id === id)
      if (idx !== -1) {
        this.categories[idx] = { ...this.categories[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    /** Optimistic: the row leaves the list at once; a failed request puts it back at its index. */
    async removeCategory(id: string): Promise<{ undoId: string } | null> {
      const index = this.categories.findIndex(c => c.id === id)
      if (index === -1) return null
      const removed = this.categories[index]!
      this.categories.splice(index, 1)
      try {
        return await $fetch<{ ok: boolean; undoId: string }>(ENDPOINT, {
          method: 'POST',
          body:   { _entity: 'category', _action: 'delete', id },
        })
      }
      catch (err) {
        this.categories.splice(Math.min(index, this.categories.length), 0, removed)
        throw err
      }
    },

    /** Restores the category: re-reads the whole payload. */
    async restoreCategory(undoId: string) {
      await $fetch(`/api/undo/${undoId}`, { method: 'POST' })
      this.loaded = false
      await this.hydrate()
    },

    // ── Accounts ────────────────────────────────────────────────────────────

    async addAccount(data: Omit<FinanceAccount, 'id' | 'createdAt' | 'updatedAt'>): Promise<FinanceAccount> {
      const account = await $fetch<FinanceAccount>(ENDPOINT, {
        method: 'POST',
        body:   { _entity: 'account', ...data },
      })
      this.accounts.push(account)
      return account
    },

    async updateAccount(id: string, data: Partial<Omit<FinanceAccount, 'id' | 'createdAt'>>) {
      await $fetch(ENDPOINT, {
        method: 'POST',
        body:   { _entity: 'account', _action: 'update', id, ...data },
      })
      const idx = this.accounts.findIndex((a) => a.id === id)
      if (idx !== -1) {
        this.accounts[idx] = { ...this.accounts[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    /** Optimistic: the row leaves the list at once; a failed request puts it back at its index. */
    async removeAccount(id: string): Promise<{ undoId: string } | null> {
      const index = this.accounts.findIndex(a => a.id === id)
      if (index === -1) return null
      const removed = this.accounts[index]!
      this.accounts.splice(index, 1)
      try {
        return await $fetch<{ ok: boolean; undoId: string }>(ENDPOINT, {
          method: 'POST',
          body:   { _entity: 'account', _action: 'delete', id },
        })
      }
      catch (err) {
        this.accounts.splice(Math.min(index, this.accounts.length), 0, removed)
        throw err
      }
    },

    /** Restores the account: re-reads the whole payload. */
    async restoreAccount(undoId: string) {
      await $fetch(`/api/undo/${undoId}`, { method: 'POST' })
      this.loaded = false
      await this.hydrate()
    },
  },
})
