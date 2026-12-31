<script setup lang="ts">
import { Plus, ChevronLeft, ChevronRight, SlidersHorizontal } from '@lucide/vue'
import { useFinanceStore } from '~/stores/finance'
import { useUndo }         from '~/composables/useUndo'
import { currentPeriodKey, reprojectPeriodKey, shiftPeriodKey, type PeriodGranularity } from '~/lib/money'
import type {
  AccountKind, CategoryKind, FinanceAccount, FinanceCategory, Transaction, TransactionKind,
} from '~/types'

const store = useFinanceStore()
const undo  = useUndo()
const { t } = useI18n()
const { money } = useCurrency()
const { categoryLabel, accountLabel, monthLabel, dayLabel } = useFinanceLabels()

const GRANULARITIES: PeriodGranularity[] = ['day', 'month', 'year']

const period   = ref<PeriodGranularity>('month')
const periodKey = ref(currentPeriodKey('month'))
const tab = ref<'month' | 'trend'>('month')
const showManage = ref(false)

const showQuick = ref(false)
const quickKind = ref<TransactionKind>('expense')
const editingTransaction = ref<Transaction | null>(null)

const showCategoryModal = ref(false)
const editingCategory = ref<FinanceCategory | null>(null)

const showAccountModal = ref(false)
const editingAccount = ref<FinanceAccount | null>(null)

/** Single inline error line — nothing here ever blocks the UI on a spinner. */
const saveError = ref('')

function describe(e: unknown) {
  const err = e as { data?: { message?: string }, message?: string }
  return err?.data?.message || err?.message || t('common.try_again')
}

/** Run a store mutation, surfacing failure inline instead of swallowing it. */
async function guard(run: () => Promise<unknown>) {
  saveError.value = ''
  try { await run() }
  catch (e) { saveError.value = describe(e) }
}

onMounted(() => {
  store.hydrate().catch((e: unknown) => { saveError.value = describe(e) })
})
// ── Period window ─────────────────────────────────────────────────────────────
const summary = computed(() => store.summaryFor(periodKey.value))
const spend = computed(() => store.spendByCategory(periodKey.value))
const periodTransactions = computed(() => store.forPeriod(periodKey.value))
const isEmptyModule = computed(() => !store.transactions.length)

const isMonth = computed(() => period.value === 'month')

/** No navigating into the future — there is nothing there to look at. */
const canGoNext = computed(() => periodKey.value < currentPeriodKey(period.value))

/**
 * Day: Today / Yesterday / 12 Aug. Month: the year is only spelled out when it
 * isn't the current one. Year: the plain number is already the whole label.
 */
const periodTitle = computed(() => {
  if (period.value === 'day') return dayLabel(periodKey.value)
  if (period.value === 'year') return periodKey.value
  const label = monthLabel(periodKey.value, 'long')
  const year = periodKey.value.slice(0, 4)
  return year === String(new Date().getFullYear()) ? label : `${label} ${year}`
})

function prevPeriod() { periodKey.value = shiftPeriodKey(periodKey.value, period.value, -1) }
function nextPeriod() { if (canGoNext.value) periodKey.value = shiftPeriodKey(periodKey.value, period.value, 1) }

/** Keep as much of the current position as the new granularity can express. */
function setPeriod(g: PeriodGranularity) {
  period.value = g
  periodKey.value = reprojectPeriodKey(periodKey.value, g)
}

const hasBudget = computed(() => isMonth.value && summary.value.budgetMinor > 0)
/** Uncapped on purpose: 143% is the interesting number, the bar itself clamps. */
const budgetPercent = computed(() =>
  hasBudget.value ? Math.round((summary.value.budgetedSpentMinor / summary.value.budgetMinor) * 100) : 0,
)
const budgetLeftMinor = computed(() => summary.value.budgetMinor - summary.value.budgetedSpentMinor)
const budgetOver = computed(() => budgetLeftMinor.value < 0)
const budgetText = computed(() => (budgetOver.value
  ? t('finance.budget_over', { amount: money(-budgetLeftMinor.value) })
  : t('finance.budget_left', { amount: money(budgetLeftMinor.value), budget: money(summary.value.budgetMinor) })))

/** `forPeriod` is date-sorted, so consecutive runs are already whole days. */
const groupedDays = computed(() => {
  const groups: Array<{ date: string, items: Transaction[] }> = []
  for (const tx of periodTransactions.value) {
    const last = groups[groups.length - 1]
    if (last && last.date === tx.date) last.items.push(tx)
    else groups.push({ date: tx.date, items: [tx] })
  }
  return groups
})

function dayExpenseMinor(items: Transaction[]) {
  return items.reduce((sum, tx) => sum + (tx.kind === 'expense' ? tx.amountMinor : 0), 0)
}

// ── Trend / analytics ─────────────────────────────────────────────────────────
const trendData = computed(() => store.trend(6))

/**
 * Average over months that saw activity. Including the empty months before the
 * user started tracking would halve the average and make every real month look
 * like an overspend.
 */
const avgExpenseMinor = computed(() => {
  const active = trendData.value.filter(d => d.expenseMinor > 0 || d.incomeMinor > 0)
  if (!active.length) return 0
  return Math.round(active.reduce((sum, d) => sum + d.expenseMinor, 0) / active.length)
})

/**
 * Month-over-month expense delta as whole percent. Null when last month has no
 * expenses to divide by — "∞% more" is not a statement worth making.
 */
const vsPrev = computed<{ key: string, percent: number } | null>(() => {
  const d = trendData.value
  if (d.length < 2) return null
  const current = d[d.length - 1]!.expenseMinor
  const previous = d[d.length - 2]!.expenseMinor
  if (!previous) return current ? null : { key: 'finance.vs_prev_same', percent: 0 }
  const percent = Math.round((Math.abs(current - previous) / previous) * 100)
  if (!percent) return { key: 'finance.vs_prev_same', percent: 0 }
  return { key: current > previous ? 'finance.vs_prev_more' : 'finance.vs_prev_less', percent }
})

/**
 * Categories running more than 30% above their own average of the earlier
 * months in the window. Categories with no earlier spend are skipped: a brand
 * new category isn't "above usual", it has no usual yet.
 */
const aboveUsual = computed(() => {
  const months = trendData.value.map(d => d.month)
  if (months.length < 2) return []

  const perMonth = months.map((m) => {
    const map = new Map<string, number>()
    for (const s of store.spendByCategory(m)) map.set(s.category.id, s.spentMinor)
    return map
  })
  const current = perMonth[perMonth.length - 1]!
  const earlier = perMonth.slice(0, -1)

  const out: Array<{ id: string, name: string, percent: number }> = []
  for (const [id, spentMinor] of current) {
    const average = earlier.reduce((sum, m) => sum + (m.get(id) ?? 0), 0) / earlier.length
    if (average <= 0 || spentMinor <= average * 1.3) continue
    out.push({
      id,
      name: categoryLabel(store.categoryById(id)),
      percent: Math.round(((spentMinor - average) / average) * 100),
    })
  }
  return out.sort((a, b) => b.percent - a.percent)
})

// ── Entries ───────────────────────────────────────────────────────────────────
function openAdd(kind: TransactionKind = 'expense') {
  editingTransaction.value = null
  quickKind.value = kind
  showQuick.value = true
}

function openEditTransaction(tx: Transaction) {
  editingTransaction.value = tx
  quickKind.value = tx.kind
  showQuick.value = true
}

function onQuickOpen(open: boolean) {
  showQuick.value = open
  if (!open) editingTransaction.value = null
}

async function onQuickSubmit(payload: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'>) {
  const editing = editingTransaction.value
  showQuick.value = false
  editingTransaction.value = null
  await guard(() => (editing
    ? store.updateTransaction(editing.id, payload)
    : store.addTransaction(payload)))
}

// No confirm: the 10 s undo toast replaces it. A failed delete rolls the row
// back in the store and surfaces inline via guard().
async function onTransactionRemove(id: string) {
  await guard(async () => {
    const res = await store.removeTransaction(id)
    if (res) undo.add('transaction', t('undo.deleted_transaction'), res.undoId, u => store.restoreTransaction(u))
  })
}

// ── Categories ────────────────────────────────────────────────────────────────
function openNewCategory() { editingCategory.value = null; showCategoryModal.value = true }
function openEditCategory(category: FinanceCategory) { editingCategory.value = category; showCategoryModal.value = true }

function onCategoryOpen(open: boolean) {
  showCategoryModal.value = open
  if (!open) editingCategory.value = null
}

function nextSortOrder(kind: CategoryKind) {
  return store.categories
    .filter(c => c.kind === kind)
    .reduce((max, c) => Math.max(max, c.sortOrder), 0) + 1
}

async function onCategorySave(data: {
  name: string
  icon: string
  color: string
  kind: CategoryKind
  monthlyLimitMinor: number | null
}) {
  const editing = editingCategory.value
  showCategoryModal.value = false
  editingCategory.value = null
  await guard(() => (editing
    ? store.updateCategory(editing.id, data)
    : store.addCategory({ ...data, slug: null, sortOrder: nextSortOrder(data.kind) })))
}

async function onCategoryRemove(id: string) {
  // The modal itself no longer closes on delete; it stays open on a failure
  // (the toast says so) and closes on success.
  const res = await undo.track(
    'category',
    () => store.removeCategory(id),
    u => store.restoreCategory(u),
  )
  if (res) {
    showCategoryModal.value = false
    editingCategory.value = null
  }
}

// ── Accounts ──────────────────────────────────────────────────────────────────
function openNewAccount() { editingAccount.value = null; showAccountModal.value = true }
function openEditAccount(account: FinanceAccount) { editingAccount.value = account; showAccountModal.value = true }

function onAccountOpen(open: boolean) {
  showAccountModal.value = open
  if (!open) editingAccount.value = null
}

async function onAccountSave(data: { name: string, kind: AccountKind, openingBalanceMinor: number }) {
  const editing = editingAccount.value
  showAccountModal.value = false
  editingAccount.value = null
  await guard(() => (editing
    ? store.updateAccount(editing.id, data)
    : store.addAccount({ ...data, slug: null, archived: false })))
}

async function onAccountRemove(id: string) {
  // The modal itself no longer closes on delete; it stays open on a failure
  // (the toast says so) and closes on success.
  const res = await undo.track(
    'account',
    () => store.removeAccount(id),
    u => store.restoreAccount(u),
  )
  if (res) {
    showAccountModal.value = false
    editingAccount.value = null
  }
}

const managedCategories = computed(() => [...store.expenseCategories, ...store.incomeCategories])
</script>

<template>
  <LayoutPageShell :title="money(store.balanceMinor)" :subtitle="t('finance.balance')" :width="680">
    <template #actions>
      <button
        type="button"
        class="icon-btn"
        :class="showManage ? 'bg-secondary text-foreground' : ''"
        :aria-pressed="showManage"
        :aria-label="t('finance.manage')"
        :title="t('finance.manage')"
        @click="showManage = !showManage"
      >
        <SlidersHorizontal :size="20" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="icon-btn"
        :aria-label="t('finance.add')"
        :title="t('finance.add')"
        @click="openAdd('expense')"
      >
        <Plus :size="22" aria-hidden="true" />
      </button>
    </template>

    <template #toolbar>
      <div class="-ml-3 mt-2 flex items-center">
        <button
          type="button"
          class="icon-btn"
          :aria-label="t('finance.prev_period')"
          :title="t('finance.prev_period')"
          @click="prevPeriod"
        >
          <ChevronLeft :size="20" aria-hidden="true" />
        </button>
        <p class="min-w-36 text-center font-semibold first-letter:uppercase" aria-live="polite">{{ periodTitle }}</p>
        <button
          type="button"
          class="icon-btn"
          :aria-label="t('finance.next_period')"
          :title="t('finance.next_period')"
          :disabled="!canGoNext"
          @click="nextPeriod"
        >
          <ChevronRight :size="20" aria-hidden="true" />
        </button>
      </div>

      <!-- Both strips share one line, so their hairlines read as a single rule -->
      <div class="flex">
        <div class="tab-strip min-w-0 flex-1 gap-4 pr-6 min-[900px]:gap-5" role="group" :aria-label="t('finance.period')">
          <button
            v-for="g in GRANULARITIES"
            :key="g"
            type="button"
            :aria-pressed="period === g"
            @click="setPeriod(g)"
          >{{ t(`finance.gran_${g}`) }}</button>
        </div>
        <div class="tab-strip flex-none gap-4 min-[900px]:gap-5" role="group" :aria-label="t('finance.view')">
          <button type="button" :aria-pressed="tab === 'month'" @click="tab = 'month'">{{ t('finance.tab_overview') }}</button>
          <button type="button" :aria-pressed="tab === 'trend'" @click="tab = 'trend'">{{ t('finance.tab_trend') }}</button>
        </div>
      </div>
    </template>

    <!-- Sticky: a failed delete far down the list must still be noticed -->
    <p
      v-if="saveError"
      role="alert"
      class="pt-safe sticky top-0 z-10 bg-background pb-3 text-destructive [overflow-wrap:anywhere]"
    >{{ saveError }}</p>

    <!-- Manage categories + accounts -->
    <div v-if="showManage" class="space-y-7 pb-9">
      <section>
        <div class="flex items-center justify-between gap-3 pb-1">
          <h2 class="section-title">{{ t('finance.categories') }}</h2>
          <UiButton type="button" variant="outline" size="sm" class="h-11 min-[900px]:h-9" @click="openNewCategory">
            <Plus aria-hidden="true" />{{ t('finance.new_category') }}
          </UiButton>
        </div>
        <ul class="rows">
          <li v-for="category in managedCategories" :key="category.id">
            <button type="button" class="flex w-full items-center gap-3 py-3 text-left" @click="openEditCategory(category)">
              <span class="w-6 flex-none text-center" aria-hidden="true">{{ category.icon }}</span>
              <span class="min-w-0 flex-1">
                <span class="block [overflow-wrap:anywhere]">{{ categoryLabel(category) }}</span>
                <span class="mt-0.5 block text-xs text-muted-foreground">
                  {{ category.monthlyLimitMinor ? money(category.monthlyLimitMinor) : t('finance.kinds.' + category.kind) }}
                </span>
              </span>
            </button>
          </li>
        </ul>
      </section>

      <section>
        <div class="flex items-center justify-between gap-3 pb-1">
          <h2 class="section-title">{{ t('finance.accounts') }}</h2>
          <UiButton type="button" variant="outline" size="sm" class="h-11 min-[900px]:h-9" @click="openNewAccount">
            <Plus aria-hidden="true" />{{ t('finance.new_account') }}
          </UiButton>
        </div>
        <ul class="rows">
          <li v-for="account in store.accounts" :key="account.id">
            <button type="button" class="flex w-full items-center gap-4 py-3 text-left" @click="openEditAccount(account)">
              <span class="min-w-0 flex-1">
                <span class="block [overflow-wrap:anywhere]">{{ accountLabel(account) }}</span>
                <span class="mt-0.5 block text-xs text-muted-foreground">{{ t('finance.account_kinds.' + account.kind) }}</span>
              </span>
              <span class="flex-none">{{ money(store.accountBalanceMinor(account.id)) }}</span>
            </button>
          </li>
        </ul>
      </section>
    </div>

    <!-- Period totals -->
    <dl class="flex flex-col gap-x-8 gap-y-1 min-[900px]:flex-row min-[900px]:flex-wrap">
      <div class="flex justify-between gap-2">
        <dt class="text-muted-foreground">{{ t('finance.income') }}</dt>
        <dd>{{ money(summary.incomeMinor) }}</dd>
      </div>
      <div class="flex justify-between gap-2">
        <dt class="text-muted-foreground">{{ t('finance.expense') }}</dt>
        <dd>{{ money(summary.expenseMinor) }}</dd>
      </div>
      <div class="flex justify-between gap-2">
        <dt class="text-muted-foreground">{{ t('finance.net') }}</dt>
        <dd class="font-semibold">{{ money(summary.netMinor, { signed: true }) }}</dd>
      </div>
    </dl>

    <div v-if="hasBudget" class="pt-5">
      <div class="flex flex-wrap items-baseline justify-between gap-x-4">
        <p :class="budgetOver ? 'text-destructive' : ''">{{ budgetText }}</p>
        <p class="text-xs text-muted-foreground">{{ t('finance.budget_used', { percent: budgetPercent }) }}</p>
      </div>
      <div class="mt-2 h-1 overflow-hidden rounded-full bg-[var(--track)]" aria-hidden="true">
        <div
          class="h-full rounded-full"
          :class="budgetOver ? 'bg-destructive' : 'bg-foreground'"
          :style="{ width: `${Math.min(100, budgetPercent)}%` }"
        />
      </div>
    </div>

    <!-- Overview -->
    <template v-if="tab === 'month'">
      <EmptyState v-if="isEmptyModule" :title="t('finance.empty_title')" :hint="t('finance.empty_hint')">
        <UiButton type="button" @click="openAdd('expense')">{{ t('finance.add') }}</UiButton>
      </EmptyState>

      <template v-else>
        <section v-if="spend.length" class="pt-7">
          <h2 class="section-title pb-1">{{ t('finance.top_categories') }}</h2>
          <ul class="rows">
            <FinanceCategoryBar v-for="entry in spend" :key="entry.category.id" :spend="entry" />
          </ul>
        </section>

        <p v-if="!groupedDays.length" class="pt-7 text-muted-foreground">{{ t('finance.empty_period') }}</p>

        <section v-for="group in groupedDays" :key="group.date" class="pt-7">
          <!-- pr-8 lines the day's total up with the amounts, which stop short of the delete button -->
          <div class="flex items-baseline justify-between gap-4 pb-1 pr-8">
            <h2 class="section-title">{{ dayLabel(group.date) }}</h2>
            <span v-if="dayExpenseMinor(group.items)" class="flex-none text-xs text-muted-foreground">
              {{ money(dayExpenseMinor(group.items)) }}
            </span>
          </div>
          <ul class="rows">
            <FinanceTransactionRow
              v-for="tx in group.items"
              :key="tx.id"
              :transaction="tx"
              @edit="openEditTransaction"
              @remove="onTransactionRemove"
            />
          </ul>
        </section>
      </template>
    </template>

    <!-- Trend -->
    <section v-else class="pt-7">
      <h2 class="section-title pb-3">{{ t('finance.trend_title') }}</h2>
      <FinanceTrendChart :data="trendData" />

      <ul class="rows pt-5">
        <li class="py-3">{{ t('finance.trend_avg', { amount: money(avgExpenseMinor) }) }}</li>
        <li v-if="vsPrev" class="py-3">{{ t(vsPrev.key, { percent: vsPrev.percent }) }}</li>
        <li v-for="item in aboveUsual" :key="item.id" class="py-3 text-destructive [overflow-wrap:anywhere]">
          {{ t('finance.cat_above_usual', { name: item.name, percent: item.percent }) }}
        </li>
      </ul>
    </section>

    <FinanceQuickAmountSheet
      :open="showQuick"
      :default-kind="quickKind"
      :transaction="editingTransaction"
      @update:open="onQuickOpen"
      @submit="onQuickSubmit"
    />

    <FinanceCategoryModal
      :open="showCategoryModal"
      :category="editingCategory"
      @update:open="onCategoryOpen"
      @save="onCategorySave"
      @remove="onCategoryRemove"
    />

    <FinanceAccountModal
      :open="showAccountModal"
      :account="editingAccount"
      @update:open="onAccountOpen"
      @save="onAccountSave"
      @remove="onAccountRemove"
    />
  </LayoutPageShell>
</template>
