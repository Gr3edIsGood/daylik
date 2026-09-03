import { db } from '../db/index'
import { financeAccounts, financeCategories } from '../db/schema'
import { eq } from 'drizzle-orm'

/**
 * First-run finance bootstrap.
 *
 * Mirrors how projects.get.ts materializes the "Inbox" project: an empty
 * finance module is unusable (nowhere to put a tap), so the first read seeds a
 * cash account and a starter category set. Seeded categories carry a stable
 * `slug` so the client renders a localized label (`finance.cat.<slug>`) while
 * user-created ones keep whatever name was typed.
 */

export interface SeedCategory {
  slug: string
  /** English fallback, used only if the client has no label for the slug. */
  name: string
  icon: string
  color: string
  kind: 'expense' | 'income'
}

export const SEED_CATEGORIES: SeedCategory[] = [
  { slug: 'groceries',     name: 'Groceries',     icon: '🛒', color: '#16A34A', kind: 'expense' },
  { slug: 'cafe',          name: 'Cafés',         icon: '☕', color: '#D97706', kind: 'expense' },
  { slug: 'transport',     name: 'Transport',     icon: '🚌', color: '#0891B2', kind: 'expense' },
  { slug: 'home',          name: 'Home',          icon: '🏠', color: '#7C3AED', kind: 'expense' },
  { slug: 'health',        name: 'Health',        icon: '💊', color: '#DC2626', kind: 'expense' },
  { slug: 'fun',           name: 'Fun',           icon: '🎬', color: '#DB2777', kind: 'expense' },
  { slug: 'shopping',      name: 'Shopping',      icon: '🛍️', color: '#EA580C', kind: 'expense' },
  { slug: 'subscriptions', name: 'Subscriptions', icon: '🔁', color: '#0284C7', kind: 'expense' },
  { slug: 'other',         name: 'Other',         icon: '💸', color: '#64748B', kind: 'expense' },
  { slug: 'salary',        name: 'Salary',        icon: '💼', color: '#16A34A', kind: 'income'  },
  { slug: 'freelance',     name: 'Freelance',     icon: '💻', color: '#5B5BD6', kind: 'income'  },
  { slug: 'other_income',  name: 'Other income',  icon: '💰', color: '#64748B', kind: 'income'  },
]

/** Slug of the seeded account; the client localizes it as `finance.account.cash`. */
export const DEFAULT_ACCOUNT_SLUG = 'cash'

/**
 * Insert the starter account/categories if this user has none.
 *
 * Idempotent and keyed on emptiness rather than a flag column: a user who
 * deletes every category gets the starter set back, and one who curated their
 * own list is never re-seeded.
 */
export function ensureFinanceBootstrap(userId: string): void {
  const now = new Date().toISOString()

  const accounts = db.select({ id: financeAccounts.id })
    .from(financeAccounts)
    .where(eq(financeAccounts.userId, userId))
    .all()

  if (!accounts.length) {
    db.insert(financeAccounts).values({
      id:                  crypto.randomUUID(),
      userId,
      slug:                DEFAULT_ACCOUNT_SLUG,
      name:                'Cash',
      kind:                'cash',
      openingBalanceMinor: 0,
      archived:            false,
      createdAt:           now,
      updatedAt:           now,
    }).run()
  }

  const categories = db.select({ id: financeCategories.id })
    .from(financeCategories)
    .where(eq(financeCategories.userId, userId))
    .all()

  if (!categories.length) {
    db.insert(financeCategories).values(
      SEED_CATEGORIES.map((seed, index) => ({
        id:                crypto.randomUUID(),
        userId,
        slug:              seed.slug,
        name:              seed.name,
        icon:              seed.icon,
        color:             seed.color,
        kind:              seed.kind,
        monthlyLimitMinor: null,
        sortOrder:         index,
        createdAt:         now,
        updatedAt:         now,
      })),
    ).run()
  }
}
