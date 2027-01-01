import { defineStore } from 'pinia'
import type {
  CategorySpend,
  FinanceAccount,
  FinanceCategory,
  MonthSummary,
  Transaction,
} from '~/types'
import { currentMonthKey, localDateKey, shiftMonthKey } from '~/lib/money'
import { usePendingDeletions } from './pendingDeletions'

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
 * State holds everything loaded; the `accounts`, `categories` and
 * `transactions` getters leave out what is waiting to be deleted.
 * Transfers move money between accounts — they are excluded from income,
 * expense and category rollups, but they do move `accountBalanceMinor`.
 */
export const useFinanceStore = defineStore('finance', {
  state: () => ({
    allAccounts:     [] as FinanceAccount[],
    allCategories:   [] as FinanceCategory[],
    allTransactions: [] as Transaction[],
    loaded:          false,
  }),

  getters: {
    accounts: (s): FinanceAccount[] => {
      const { hidden } = usePendingDeletions()
      return hidden.size ? s.allAccounts.filter(a => !hidden.has(`account:${a.id}`)) : s.allAccounts
    },

    categories: (s): FinanceCategory[] => {
      const { hidden } = usePendingDeletions()
      return hidden.size ? s.allCategories.filter(c => !hidden.has(`category:${c.id}`)) : s.allCategories
    },

    transactions: (s): Transaction[] => {
      const { hidden } = usePendingDeletions()
      return hidden.size ? s.allTransactions.filter(t => !hidden.has(`transaction:${t.id}`)) : s.allTransactions
    },

    categoryById(): (id: string) => FinanceCategory | undefined {
      return id => this.categories.find(c => c.id === id)
    },

    accountById(): (id: string) => FinanceAccount | undefined {
      return id => this.accounts.find(a => a.id === id)
    },

    expenseCategories(): FinanceCategory[] {
      return this.categories.filter((c) => c.kind === 'expense').sort((a, b) => a.sortOrder - b.sortOrder)
    },

    incomeCategories(): FinanceCategory[] {
      return this.categories.filter((c) => c.kind === 'income').sort((a, b) => a.sortOrder - b.sortOrder)
    },

    /** Net worth across every account. Transfers cancel out and are skipped. */
    balanceMinor(): number {
      let total = 0
      for (const a of this.accounts) total += a.openingBalanceMinor
      for (const t of this.transactions) {
        if (t.kind === 'income')       total += t.amountMinor
        else if (t.kind === 'expense') total -= t.amountMinor
      }
      return total
    },

    accountBalanceMinor(): (accountId: string) => number {
      return (accountId) => {
        let total = this.accounts.find((a) => a.id === accountId)?.openingBalanceMinor ?? 0
        for (const t of this.transactions) {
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
      }
    },

    /** Every transaction whose date falls in `period` (YYYY-MM-DD / YYYY-MM / YYYY), newest first. */
    forPeriod(): (period: string) => Transaction[] {
      return period => this.transactions
        .filter((t) => t.date.startsWith(period))
        .sort((a, b) =>
          a.date === b.date
            ? b.createdAt.localeCompare(a.createdAt)
            : b.date.localeCompare(a.date),
        )
    },

    /**
     * Totals for `period` (day / month / year key — date-prefix match).
     * Budget totals are monthly limits, so they are only meaningful when the
     * period is a whole month; for day and year views they stay zeroed.
     */
    summaryFor(): (period: string) => MonthSummary {
      return (period) => {
        let incomeMinor  = 0
        let expenseMinor = 0
        const spentByCategory = new Map<string, number>()

        for (const t of this.transactions) {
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
          for (const c of this.categories) {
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
      }
    },
    /**
     * Expense categories for `period` (day / month / year key), biggest first.
     * A category with no spend and no budget is omitted — it has nothing to
     * render — but a budgeted one is kept at 0 so its untouched budget shows.
     */
    spendByCategory(): (period: string) => CategorySpend[] {
      return (period) => {
        const spent = new Map<string, number>()
        let total = 0

        for (const t of this.transactions) {
          if (t.kind !== 'expense' || !t.date.startsWith(period)) continue
          total += t.amountMinor
          if (t.categoryId) {
            spent.set(t.categoryId, (spent.get(t.categoryId) ?? 0) + t.amountMinor)
          }
        }

        return this.categories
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
      }
    },

    /** Last `months` months, oldest → newest; the final entry is this month. */
    trend(): (months: number) => TrendPoint[] {
      return (months) => {
        const base    = currentMonthKey()
        const buckets = new Map<string, TrendPoint>()

        for (let i = months - 1; i >= 0; i--) {
          const month = shiftMonthKey(base, -i)
          buckets.set(month, { month, incomeMinor: 0, expenseMinor: 0 })
        }

        for (const t of this.transactions) {
          const bucket = buckets.get(monthOf(t.date))
          if (!bucket) continue
          if (t.kind === 'income')       bucket.incomeMinor  += t.amountMinor
          else if (t.kind === 'expense') bucket.expenseMinor += t.amountMinor
        }

        return [...buckets.values()]
      }
    },

    spentTodayMinor(): number {
      const today = localDateKey()
      let total = 0
      for (const t of this.transactions) {
        if (t.kind === 'expense' && t.date === today) total += t.amountMinor
      }
      return total
    },
  },

  actions: {
    async hydrate() {
      if (this.loaded) return
      const data = await $fetch<FinancePayload>(ENDPOINT)
      this.allAccounts     = data.accounts
      this.allCategories   = data.categories
      this.allTransactions = data.transactions
      this.loaded          = true
    },

    // ── Transactions ────────────────────────────────────────────────────────

    /** `idempotencyKey`: a retry with the same key returns the transaction created first. */
    async addTransaction(data: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'>, options: { idempotencyKey?: string } = {}): Promise<Transaction> {
      const transaction = await $fetch<Transaction>(ENDPOINT, {
        method: 'POST',
        body:   { _entity: 'transaction', ...data, ...options },
      })
      // A keyed retry can return a transaction this list already holds, even one waiting to be deleted.
      const index = this.allTransactions.findIndex(t => t.id === transaction.id)
      const existing = this.allTransactions[index]
      if (existing) {
        this.allTransactions[index] = { ...existing, ...transaction }
        usePendingDeletions().cancel('transaction', transaction.id)
      }
      else this.allTransactions.unshift(transaction)
      return transaction
    },

    async updateTransaction(id: string, data: Partial<Omit<Transaction, 'id' | 'createdAt'>>) {
      usePendingDeletions().cancel('transaction', id)
      await $fetch(ENDPOINT, {
        method: 'POST',
        body:   { _entity: 'transaction', _action: 'update', id, ...data },
      })
      const idx = this.allTransactions.findIndex((t) => t.id === id)
      if (idx !== -1) {
        this.allTransactions[idx] = { ...this.allTransactions[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    // The caller passes the labels: they depend on the language and currency.

    /** Hides the transaction; the request goes out after the undo window. */
    removeTransaction(id: string, label?: string) {
      usePendingDeletions().schedule({
        kind: 'transaction', id, label,
        url: ENDPOINT, method: 'POST', body: { _entity: 'transaction', _action: 'delete', id },
        settle: () => { this.allTransactions = this.allTransactions.filter(t => t.id !== id) },
        exists: async () => {
          this.loaded = false
          await this.hydrate()
          return this.allTransactions.some(t => t.id === id)
        },
      })
    },

    // ── Categories ──────────────────────────────────────────────────────────

    async addCategory(data: Omit<FinanceCategory, 'id' | 'createdAt' | 'updatedAt'>): Promise<FinanceCategory> {
      const category = await $fetch<FinanceCategory>(ENDPOINT, {
        method: 'POST',
        body:   { _entity: 'category', ...data },
      })
      this.allCategories.push(category)
      return category
    },

    async updateCategory(id: string, data: Partial<Omit<FinanceCategory, 'id' | 'createdAt'>>) {
      usePendingDeletions().cancel('category', id)
      await $fetch(ENDPOINT, {
        method: 'POST',
        body:   { _entity: 'category', _action: 'update', id, ...data },
      })
      const idx = this.allCategories.findIndex((c) => c.id === id)
      if (idx !== -1) {
        this.allCategories[idx] = { ...this.allCategories[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    /** Hides the category; the request goes out after the undo window. */
    removeCategory(id: string, label?: string) {
      usePendingDeletions().schedule({
        kind: 'category', id, label,
        url: ENDPOINT, method: 'POST', body: { _entity: 'category', _action: 'delete', id },
        settle: () => { this.allCategories = this.allCategories.filter(c => c.id !== id) },
        exists: async () => {
          this.loaded = false
          await this.hydrate()
          return this.allCategories.some(c => c.id === id)
        },
      })
    },

    // ── Accounts ────────────────────────────────────────────────────────────

    async addAccount(data: Omit<FinanceAccount, 'id' | 'createdAt' | 'updatedAt'>): Promise<FinanceAccount> {
      const account = await $fetch<FinanceAccount>(ENDPOINT, {
        method: 'POST',
        body:   { _entity: 'account', ...data },
      })
      this.allAccounts.push(account)
      return account
    },

    async updateAccount(id: string, data: Partial<Omit<FinanceAccount, 'id' | 'createdAt'>>) {
      usePendingDeletions().cancel('account', id)
      await $fetch(ENDPOINT, {
        method: 'POST',
        body:   { _entity: 'account', _action: 'update', id, ...data },
      })
      const idx = this.allAccounts.findIndex((a) => a.id === id)
      if (idx !== -1) {
        this.allAccounts[idx] = { ...this.allAccounts[idx], ...data, updatedAt: new Date().toISOString() }
      }
    },

    /** Hides the account; the request goes out after the undo window. */
    removeAccount(id: string, label?: string) {
      usePendingDeletions().schedule({
        kind: 'account', id, label,
        url: ENDPOINT, method: 'POST', body: { _entity: 'account', _action: 'delete', id },
        settle: () => { this.allAccounts = this.allAccounts.filter(a => a.id !== id) },
        exists: async () => {
          this.loaded = false
          await this.hydrate()
          return this.allAccounts.some(a => a.id === id)
        },
      })
    },
  },
})
