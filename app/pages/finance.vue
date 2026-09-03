<script setup lang="ts">
import { Plus, ChevronLeft, ChevronRight, SlidersHorizontal, TrendingUp, Wallet } from '@lucide/vue'
import { useFinanceStore } from '~/stores/finance'
import { currentPeriodKey, reprojectPeriodKey, shiftPeriodKey, type PeriodGranularity } from '~/lib/money'
import type {
  AccountKind, CategoryKind, FinanceAccount, FinanceCategory, Transaction, TransactionKind,
} from '~/types'

const store = useFinanceStore()
const { t } = useI18n()
const isDesktop = useIsDesktop()
const { money } = useCurrency()
const { categoryLabel, accountLabel, monthLabel, dayLabel } = useFinanceLabels()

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
/** Uncapped on purpose: 143% is the interesting number, the ring itself clamps. */
const budgetPercent = computed(() =>
  hasBudget.value ? Math.round((summary.value.budgetedSpentMinor / summary.value.budgetMinor) * 100) : 0,
)
const budgetOver = computed(() => budgetPercent.value > 100)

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

async function onTransactionRemove(id: string) {
  if (!window.confirm(t('finance.delete_confirm'))) return
  await guard(() => store.removeTransaction(id))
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
  if (!window.confirm(t('finance.delete_category_confirm'))) return
  showCategoryModal.value = false
  editingCategory.value = null
  await guard(() => store.removeCategory(id))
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
  if (!window.confirm(t('finance.delete_account_confirm'))) return
  showAccountModal.value = false
  editingAccount.value = null
  await guard(() => store.removeAccount(id))
}

const managedCategories = computed(() => [...store.expenseCategories, ...store.incomeCategories])
</script>

<template>
  <!-- ═══════════════════════════════════════════════════════
       DESKTOP
       ═══════════════════════════════════════════════════════ -->
  <template v-if="isDesktop">
    <div class="d-screen-wrap">

      <!-- Header -->
      <div class="d-screen-header">
        <div class="d-screen-header-inner" style="max-width:1060px">
          <div style="flex:1;min-width:0">
            <div class="d-subtitle">{{ t('finance.balance') }}</div>
            <h1 class="d-title">{{ money(store.balanceMinor) }}</h1>
          </div>
          <button class="d-btn-surface" :title="t('finance.manage')" @click="showManage = !showManage">
            <SlidersHorizontal :size="15" />
          </button>
          <button class="d-btn-primary" @click="openAdd('expense')">
            <Plus :size="15" />
            {{ t('finance.add') }}
          </button>
        </div>
      </div>

      <!-- Body -->
      <div class="d-screen-body">
        <div style="max-width:1060px;margin:0 auto;width:100%">

          <p v-if="saveError" style="color:var(--destructive);font-size:13px;margin-bottom:12px">{{ saveError }}</p>

          <!-- Period nav + granularity + tabs -->
          <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;margin-bottom:20px">
            <div class="d-month-nav">
              <button class="d-month-btn" @click="prevPeriod"><ChevronLeft :size="16" /></button>
              <span class="d-month-label">{{ periodTitle }}</span>
              <button class="d-month-btn" :disabled="!canGoNext" @click="nextPeriod"><ChevronRight :size="16" /></button>
            </div>
            <div class="d-segmented" style="max-width:260px">
              <button class="d-segmented-btn" :class="period === 'day' ? 'd-segmented-btn--active' : ''" @click="setPeriod('day')">{{ t('finance.gran_day') }}</button>
              <button class="d-segmented-btn" :class="period === 'month' ? 'd-segmented-btn--active' : ''" @click="setPeriod('month')">{{ t('finance.gran_month') }}</button>
              <button class="d-segmented-btn" :class="period === 'year' ? 'd-segmented-btn--active' : ''" @click="setPeriod('year')">{{ t('finance.gran_year') }}</button>
            </div>
            <div class="d-segmented" style="max-width:240px">
              <button class="d-segmented-btn" :class="tab === 'month' ? 'd-segmented-btn--active' : ''" @click="tab = 'month'">{{ t('finance.tab_overview') }}</button>
              <button class="d-segmented-btn" :class="tab === 'trend' ? 'd-segmented-btn--active' : ''" @click="tab = 'trend'">{{ t('finance.tab_trend') }}</button>
            </div>
          </div>

          <!-- Month totals + budget ring -->
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:14px;margin-bottom:24px">
            <div class="d-fin-card">
              <div class="d-fin-card-label">{{ t('finance.income') }}</div>
              <div class="d-fin-card-value" style="color:var(--primary)">{{ money(summary.incomeMinor) }}</div>
            </div>
            <div class="d-fin-card">
              <div class="d-fin-card-label">{{ t('finance.expense') }}</div>
              <div class="d-fin-card-value" style="color:var(--destructive)">{{ money(summary.expenseMinor) }}</div>
            </div>
            <div class="d-fin-card">
              <div class="d-fin-card-label">{{ t('finance.net') }}</div>
              <div class="d-fin-card-value">{{ money(summary.netMinor, { signed: true }) }}</div>
            </div>
            <div v-if="isMonth" class="d-fin-card" style="display:flex;align-items:center;gap:14px">
              <UiProgressRing
                v-if="hasBudget"
                :value="Math.min(100, budgetPercent)"
                :size="62"
                :stroke="7"
                :color="budgetOver ? 'var(--destructive)' : 'var(--primary)'"
              >
                <span style="font-size:13px;font-weight:700" :style="{ color: budgetOver ? 'var(--destructive)' : 'var(--foreground)' }">{{ budgetPercent }}%</span>
              </UiProgressRing>
              <div v-else style="width:62px;height:62px;border-radius:50%;display:grid;place-items:center;flex:none;background:var(--secondary);border:1px dashed var(--input)">
                <Wallet :size="20" style="color:var(--muted-foreground)" />
              </div>
              <div style="min-width:0">
                <div class="d-fin-card-label">{{ hasBudget ? t('finance.budget_ring') : t('finance.budget_none') }}</div>
                <div v-if="hasBudget" style="font-size:14px;font-weight:700">
                  {{ money(summary.budgetedSpentMinor) }} / {{ money(summary.budgetMinor) }}
                </div>
              </div>
            </div>
          </div>

          <!-- ── MONTH TAB ── -->
          <template v-if="tab === 'month'">

            <!-- Nothing tracked at all -->
            <div v-if="isEmptyModule" style="text-align:center;padding:56px 0">
              <p style="font-size:44px;margin-bottom:12px">💸</p>
              <p style="font-weight:700;font-size:16px;margin-bottom:6px">{{ t('finance.empty_title') }}</p>
              <p style="font-size:14px;color:var(--muted-foreground);max-width:320px;margin:0 auto 18px">{{ t('finance.empty_hint') }}</p>
              <button class="d-btn-primary" style="margin:0 auto" @click="openAdd('expense')">
                <Plus :size="15" />
                {{ t('finance.add') }}
              </button>
            </div>

            <template v-else>
              <!-- Where it goes -->
              <template v-if="spend.length">
                <h2 class="d-section-title">{{ t('finance.top_categories') }}</h2>
                <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px;margin-bottom:26px">
                  <FinanceCategoryBar v-for="entry in spend" :key="entry.category.id" :spend="entry" />
                </div>
              </template>

              <!-- Entries -->
              <p v-if="!groupedDays.length" style="text-align:center;padding:42px 0;color:var(--muted-foreground);font-size:14px">
                {{ t('finance.empty_month') }}
              </p>
              <div v-for="group in groupedDays" :key="group.date" style="margin-bottom:18px">
                <div style="display:flex;align-items:baseline;gap:8px;margin-bottom:8px">
                  <h3 style="font-size:13px;font-weight:700;letter-spacing:.01em">{{ dayLabel(group.date) }}</h3>
                  <div style="flex:1" />
                  <span v-if="dayExpenseMinor(group.items)" style="font-size:12.5px;color:var(--muted-foreground);font-weight:600">
                    {{ money(dayExpenseMinor(group.items)) }}
                  </span>
                </div>
                <div style="display:flex;flex-direction:column;gap:8px">
                  <FinanceTransactionRow
                    v-for="tx in group.items"
                    :key="tx.id"
                    :transaction="tx"
                    @edit="openEditTransaction"
                    @remove="onTransactionRemove"
                  />
                </div>
              </div>
            </template>

            <!-- Manage categories + accounts -->
            <div v-if="showManage" class="d-fin-card" style="margin-top:26px">
              <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px">
                <h2 style="font-size:15px;font-weight:700;margin:0">{{ t('finance.categories') }}</h2>
                <div style="flex:1" />
                <button class="d-chip-btn" @click="openNewCategory">
                  <Plus :size="13" />
                  {{ t('finance.new_category') }}
                </button>
              </div>
              <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px;margin-bottom:24px">
                <button
                  v-for="category in managedCategories"
                  :key="category.id"
                  class="d-manage-row"
                  @click="openEditCategory(category)"
                >
                  <span
                    style="width:30px;height:30px;border-radius:9px;display:grid;place-items:center;font-size:14px;flex:none"
                    :style="{
                      background: `color-mix(in oklab, ${category.color} 16%, var(--card))`,
                      border: `1px solid color-mix(in oklab, ${category.color} 28%, transparent)`,
                    }"
                  >{{ category.icon }}</span>
                  <span style="flex:1;min-width:0;text-align:left">
                    <span style="display:block;font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ categoryLabel(category) }}</span>
                    <span style="display:block;font-size:11.5px;color:var(--muted-foreground)">
                      {{ category.monthlyLimitMinor ? money(category.monthlyLimitMinor) : t('finance.kinds.' + category.kind) }}
                    </span>
                  </span>
                </button>
              </div>

              <div style="display:flex;align-items:center;gap:10px;margin-bottom:14px">
                <h2 style="font-size:15px;font-weight:700;margin:0">{{ t('finance.accounts') }}</h2>
                <div style="flex:1" />
                <button class="d-chip-btn" @click="openNewAccount">
                  <Plus :size="13" />
                  {{ t('finance.new_account') }}
                </button>
              </div>
              <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px">
                <button
                  v-for="account in store.accounts"
                  :key="account.id"
                  class="d-manage-row"
                  @click="openEditAccount(account)"
                >
                  <span style="width:30px;height:30px;border-radius:9px;display:grid;place-items:center;flex:none;background:var(--secondary);border:1px solid var(--border)">
                    <Wallet :size="14" style="color:var(--muted-foreground)" />
                  </span>
                  <span style="flex:1;min-width:0;text-align:left">
                    <span style="display:block;font-size:13.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{{ accountLabel(account) }}</span>
                    <span style="display:block;font-size:11.5px;color:var(--muted-foreground)">{{ t('finance.account_kinds.' + account.kind) }}</span>
                  </span>
                  <span style="font-size:13px;font-weight:700;flex:none">{{ money(store.accountBalanceMinor(account.id)) }}</span>
                </button>
              </div>
            </div>
          </template>

          <!-- ── TREND TAB ── -->
          <template v-else>
            <div class="d-fin-card" style="margin-bottom:16px">
              <h2 style="font-size:15px;font-weight:700;margin:0 0 14px">{{ t('finance.trend_title') }}</h2>
              <FinanceTrendChart :data="trendData" />
            </div>

            <div class="d-fin-card" style="margin-bottom:16px">
              <div style="display:flex;align-items:center;gap:10px;font-size:14px;font-weight:600">
                <TrendingUp :size="16" style="color:var(--primary);flex:none" />
                {{ t('finance.trend_avg', { amount: money(avgExpenseMinor) }) }}
              </div>
              <div v-if="vsPrev" style="display:flex;align-items:center;gap:10px;font-size:13.5px;color:var(--muted-foreground);margin-top:10px">
                <ChevronRight :size="16" style="flex:none" />
                {{ t(vsPrev.key, { percent: vsPrev.percent }) }}
              </div>
            </div>

            <div v-if="aboveUsual.length" class="d-fin-card">
              <div
                v-for="(item, i) in aboveUsual"
                :key="item.id"
                style="display:flex;align-items:center;gap:10px;font-size:13.5px;font-weight:600"
                :style="i ? 'margin-top:10px' : ''"
              >
                <span style="width:7px;height:7px;border-radius:50%;background:var(--destructive);flex:none" />
                <span style="color:var(--destructive)">{{ t('finance.cat_above_usual', { name: item.name, percent: item.percent }) }}</span>
              </div>
            </div>
          </template>

        </div>
      </div>
    </div>
  </template>

  <!-- ═══════════════════════════════════════════════════════
       MOBILE
       ═══════════════════════════════════════════════════════ -->
  <template v-else>
    <div class="pb-nav">

      <!-- Sticky header -->
      <div
        class="sticky top-0 z-30 px-[18px]"
        style="padding-top:calc(8px + env(safe-area-inset-top));padding-bottom:12px;
               background:color-mix(in oklab,var(--background) 92%,transparent);
               backdrop-filter:blur(12px)"
      >
        <div class="flex items-center gap-3 mb-3">
          <div class="flex-1 min-w-0">
            <div class="text-[12.5px] font-semibold text-primary tracking-[.02em] mb-0.5">{{ t('finance.balance') }}</div>
            <h1 class="text-[26px] font-extrabold tracking-tight leading-none" style="letter-spacing:-.02em">
              {{ money(store.balanceMinor) }}
            </h1>
          </div>
          <button
            class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border"
            :aria-label="t('finance.manage')"
            @click="showManage = !showManage"
          >
            <SlidersHorizontal :size="17" />
          </button>
          <button
            class="w-9 h-9 rounded-[11px] grid place-items-center bg-primary text-primary-foreground"
            :aria-label="t('finance.add')"
            @click="openAdd('expense')"
          >
            <Plus :size="18" />
          </button>
        </div>

        <!-- Period nav -->
        <div class="flex items-center gap-1 mb-2">
          <button class="w-8 h-8 rounded-[10px] grid place-items-center text-muted-foreground bg-secondary border border-border" @click="prevPeriod">
            <ChevronLeft :size="16" />
          </button>
          <span class="flex-1 text-center text-[13.5px] font-bold">{{ periodTitle }}</span>
          <button
            class="w-8 h-8 rounded-[10px] grid place-items-center text-muted-foreground bg-secondary border border-border disabled:opacity-40"
            :disabled="!canGoNext"
            @click="nextPeriod"
          >
            <ChevronRight :size="16" />
          </button>
        </div>

        <!-- Granularity -->
        <div class="flex gap-1 p-1 rounded-[13px] bg-secondary border border-border mb-2">
          <button
            class="flex-1 px-2 py-[5px] rounded-[9px] text-[12px] font-semibold transition-all"
            :class="period === 'day' ? 'bg-card text-foreground' : 'text-muted-foreground'"
            @click="setPeriod('day')"
          >{{ t('finance.gran_day') }}</button>
          <button
            class="flex-1 px-2 py-[5px] rounded-[9px] text-[12px] font-semibold transition-all"
            :class="period === 'month' ? 'bg-card text-foreground' : 'text-muted-foreground'"
            @click="setPeriod('month')"
          >{{ t('finance.gran_month') }}</button>
          <button
            class="flex-1 px-2 py-[5px] rounded-[9px] text-[12px] font-semibold transition-all"
            :class="period === 'year' ? 'bg-card text-foreground' : 'text-muted-foreground'"
            @click="setPeriod('year')"
          >{{ t('finance.gran_year') }}</button>
        </div>

        <!-- Tabs -->
        <div class="flex gap-1 p-1 rounded-[13px] bg-secondary border border-border">
          <button
            class="flex-1 px-2 py-[7px] rounded-[9px] text-[12.5px] font-semibold transition-all"
            :class="tab === 'month' ? 'bg-card text-foreground' : 'text-muted-foreground'"
            :style="tab === 'month' ? 'box-shadow: var(--shadow-card)' : ''"
            @click="tab = 'month'"
          >{{ t('finance.tab_overview') }}</button>
          <button
            class="flex-1 px-2 py-[7px] rounded-[9px] text-[12.5px] font-semibold transition-all"
            :class="tab === 'trend' ? 'bg-card text-foreground' : 'text-muted-foreground'"
            :style="tab === 'trend' ? 'box-shadow: var(--shadow-card)' : ''"
            @click="tab = 'trend'"
          >{{ t('finance.tab_trend') }}</button>
        </div>

        <p v-if="saveError" class="text-xs text-destructive mt-2">{{ saveError }}</p>
      </div>

      <div class="px-[18px] pt-3">

        <!-- Month totals + budget ring -->
        <div class="rounded-[20px] border border-border bg-card p-4 mb-4" style="box-shadow: var(--shadow-card)">
          <div class="flex items-center gap-4">
            <UiProgressRing
              v-if="isMonth && hasBudget"
              :value="Math.min(100, budgetPercent)"
              :size="72"
              :stroke="8"
              :color="budgetOver ? 'var(--destructive)' : 'var(--primary)'"
            >
              <span
                class="text-[14px] font-bold"
                :style="{ color: budgetOver ? 'var(--destructive)' : 'var(--foreground)' }"
              >{{ budgetPercent }}%</span>
            </UiProgressRing>
            <div
              v-else-if="isMonth"
              class="w-[72px] h-[72px] rounded-full grid place-items-center flex-none bg-secondary"
              style="border:1px dashed var(--input)"
            >
              <Wallet :size="22" class="text-muted-foreground" />
            </div>

            <div class="flex-1 min-w-0">
              <p class="text-[11.5px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                {{ isMonth ? (hasBudget ? t('finance.budget_ring') : t('finance.budget_none')) : t('finance.period_totals') }}
              </p>
              <p v-if="hasBudget" class="text-[14.5px] font-bold tabular-nums">
                {{ money(summary.budgetedSpentMinor) }} / {{ money(summary.budgetMinor) }}
              </p>
              <p class="text-[12.5px] text-muted-foreground mt-1">
                {{ t('finance.net') }} <strong class="text-foreground">{{ money(summary.netMinor, { signed: true }) }}</strong>
              </p>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2 mt-4">
            <div class="rounded-[13px] bg-secondary px-3 py-2">
              <p class="text-[11px] font-semibold text-muted-foreground">{{ t('finance.income') }}</p>
              <p class="text-[14px] font-bold tabular-nums" style="color:var(--primary)">{{ money(summary.incomeMinor) }}</p>
            </div>
            <div class="rounded-[13px] bg-secondary px-3 py-2">
              <p class="text-[11px] font-semibold text-muted-foreground">{{ t('finance.expense') }}</p>
              <p class="text-[14px] font-bold tabular-nums" style="color:var(--destructive)">{{ money(summary.expenseMinor) }}</p>
            </div>
          </div>
        </div>

        <!-- ── MONTH TAB ── -->
        <template v-if="tab === 'month'">

          <div v-if="isEmptyModule" class="text-center py-12">
            <p class="text-4xl mb-3">💸</p>
            <p class="font-bold text-base mb-1">{{ t('finance.empty_title') }}</p>
            <p class="text-sm text-muted-foreground mb-5 max-w-[280px] mx-auto leading-relaxed">{{ t('finance.empty_hint') }}</p>
            <UiButton @click="openAdd('expense')"><Plus :size="16" class="mr-1" />{{ t('finance.add') }}</UiButton>
          </div>

          <template v-else>
            <template v-if="spend.length">
              <h2 class="text-[12px] font-bold uppercase tracking-wider text-muted-foreground mb-2">{{ t('finance.top_categories') }}</h2>
              <div class="flex flex-col gap-2 mb-5">
                <FinanceCategoryBar v-for="entry in spend" :key="entry.category.id" :spend="entry" />
              </div>
            </template>

            <p v-if="!groupedDays.length" class="text-center py-10 text-sm text-muted-foreground">
              {{ t('finance.empty_month') }}
            </p>

            <div v-for="group in groupedDays" :key="group.date" class="mb-4">
              <div class="flex items-baseline gap-2 mb-2">
                <h3 class="text-[12.5px] font-bold">{{ dayLabel(group.date) }}</h3>
                <div class="flex-1" />
                <span v-if="dayExpenseMinor(group.items)" class="text-[12px] font-semibold text-muted-foreground tabular-nums">
                  {{ money(dayExpenseMinor(group.items)) }}
                </span>
              </div>
              <div class="flex flex-col gap-2">
                <FinanceTransactionRow
                  v-for="tx in group.items"
                  :key="tx.id"
                  :transaction="tx"
                  @edit="openEditTransaction"
                  @remove="onTransactionRemove"
                />
              </div>
            </div>
          </template>

          <!-- Manage categories + accounts -->
          <div v-if="showManage" class="rounded-[20px] border border-border bg-card p-4 mt-4" style="box-shadow: var(--shadow-card)">
            <div class="flex items-center gap-2 mb-3">
              <h2 class="text-[14px] font-bold">{{ t('finance.categories') }}</h2>
              <div class="flex-1" />
              <UiButton size="sm" variant="outline" @click="openNewCategory">
                <Plus :size="13" class="mr-1" />{{ t('finance.new_category') }}
              </UiButton>
            </div>
            <div class="flex flex-col gap-1.5 mb-5">
              <button
                v-for="category in managedCategories"
                :key="category.id"
                class="flex items-center gap-2.5 px-2 py-1.5 rounded-[12px] bg-secondary text-left active:bg-muted"
                @click="openEditCategory(category)"
              >
                <span
                  class="w-7 h-7 rounded-[9px] grid place-items-center text-[13px] flex-none"
                  :style="{
                    background: `color-mix(in oklab, ${category.color} 16%, var(--card))`,
                    border: `1px solid color-mix(in oklab, ${category.color} 28%, transparent)`,
                  }"
                >{{ category.icon }}</span>
                <span class="flex-1 min-w-0">
                  <span class="block text-[13px] font-semibold truncate">{{ categoryLabel(category) }}</span>
                  <span class="block text-[11px] text-muted-foreground">
                    {{ category.monthlyLimitMinor ? money(category.monthlyLimitMinor) : t('finance.kinds.' + category.kind) }}
                  </span>
                </span>
              </button>
            </div>

            <div class="flex items-center gap-2 mb-3">
              <h2 class="text-[14px] font-bold">{{ t('finance.accounts') }}</h2>
              <div class="flex-1" />
              <UiButton size="sm" variant="outline" @click="openNewAccount">
                <Plus :size="13" class="mr-1" />{{ t('finance.new_account') }}
              </UiButton>
            </div>
            <div class="flex flex-col gap-1.5">
              <button
                v-for="account in store.accounts"
                :key="account.id"
                class="flex items-center gap-2.5 px-2 py-1.5 rounded-[12px] bg-secondary text-left active:bg-muted"
                @click="openEditAccount(account)"
              >
                <span class="w-7 h-7 rounded-[9px] grid place-items-center flex-none bg-card border border-border">
                  <Wallet :size="13" class="text-muted-foreground" />
                </span>
                <span class="flex-1 min-w-0">
                  <span class="block text-[13px] font-semibold truncate">{{ accountLabel(account) }}</span>
                  <span class="block text-[11px] text-muted-foreground">{{ t('finance.account_kinds.' + account.kind) }}</span>
                </span>
                <span class="text-[12.5px] font-bold tabular-nums flex-none">{{ money(store.accountBalanceMinor(account.id)) }}</span>
              </button>
            </div>
          </div>
        </template>

        <!-- ── TREND TAB ── -->
        <template v-else>
          <div class="rounded-[20px] border border-border bg-card p-4 mb-3" style="box-shadow: var(--shadow-card)">
            <h2 class="text-[14px] font-bold mb-3">{{ t('finance.trend_title') }}</h2>
            <FinanceTrendChart :data="trendData" />
          </div>

          <div class="rounded-[20px] border border-border bg-card p-4 mb-3" style="box-shadow: var(--shadow-card)">
            <p class="flex items-center gap-2 text-[13.5px] font-semibold">
              <TrendingUp :size="15" style="color:var(--primary)" class="flex-none" />
              {{ t('finance.trend_avg', { amount: money(avgExpenseMinor) }) }}
            </p>
            <p v-if="vsPrev" class="flex items-center gap-2 text-[13px] text-muted-foreground mt-2">
              <ChevronRight :size="15" class="flex-none" />
              {{ t(vsPrev.key, { percent: vsPrev.percent }) }}
            </p>
          </div>

          <div v-if="aboveUsual.length" class="rounded-[20px] border border-border bg-card p-4" style="box-shadow: var(--shadow-card)">
            <p
              v-for="(item, i) in aboveUsual"
              :key="item.id"
              class="flex items-center gap-2 text-[13px] font-semibold"
              :class="i ? 'mt-2' : ''"
              style="color:var(--destructive)"
            >
              <span class="w-[7px] h-[7px] rounded-full flex-none" style="background:var(--destructive)" />
              {{ t('finance.cat_above_usual', { name: item.name, percent: item.percent }) }}
            </p>
          </div>
        </template>

        <div class="h-6" />
      </div>
    </div>
  </template>

  <!-- ═══ Entry sheet + management modals (both breakpoints) ═══════════════ -->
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
</template>

<style scoped>
.d-screen-wrap { display:flex;flex-direction:column;height:100%;overflow:hidden }
.d-screen-header { padding:26px 38px 0;flex-shrink:0 }
.d-screen-header-inner { margin:0 auto;width:100%;display:flex;align-items:flex-end;gap:12px }
.d-subtitle { font-size:13px;font-weight:600;color:var(--primary);letter-spacing:.02em;margin-bottom:4px }
.d-title { margin:0;font-size:30px;font-weight:800;letter-spacing:-.025em;line-height:1.05 }
.d-screen-body { flex:1;min-height:0;overflow-y:auto;padding:22px 38px 44px }
.d-btn-primary {
  display:flex;align-items:center;gap:8px;padding:12px 18px;border-radius:13px;
  background:var(--primary);color:var(--primary-foreground);
  font-size:15px;font-weight:600;white-space:nowrap;flex-shrink:0;transition:opacity .15s
}
.d-btn-primary:hover { opacity:.88 }
.d-btn-surface {
  display:flex;align-items:center;justify-content:center;
  width:42px;height:42px;border-radius:13px;
  background:var(--card);color:var(--foreground);
  border:1px solid var(--input);flex-shrink:0;transition:background .15s
}
.d-btn-surface:hover { background:var(--secondary) }
.d-segmented { display:flex;gap:4px;padding:4px;background:var(--secondary);border:1px solid var(--border);border-radius:13px }
.d-segmented-btn { flex:1;padding:7px 12px;border-radius:9px;font-size:12.5px;font-weight:600;color:var(--muted-foreground);transition:all .15s;white-space:nowrap }
.d-segmented-btn--active { background:var(--card);color:var(--foreground);box-shadow:var(--shadow-card) }
.d-month-nav {
  display:flex;align-items:center;gap:4px;padding:4px;
  background:var(--secondary);border:1px solid var(--border);border-radius:13px
}
.d-month-btn {
  width:30px;height:30px;border-radius:9px;display:grid;place-items:center;
  color:var(--muted-foreground);transition:background .15s
}
.d-month-btn:hover:not(:disabled) { background:var(--card);color:var(--foreground) }
.d-month-btn:disabled { opacity:.35 }
.d-month-label { min-width:120px;text-align:center;font-size:13px;font-weight:700 }
.d-fin-card {
  background:var(--card);border:1px solid var(--border);border-radius:var(--radius-card,20px);
  box-shadow:var(--shadow-card);padding:16px 18px
}
.d-fin-card-label { font-size:11.5px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-foreground);margin-bottom:5px }
.d-fin-card-value { font-size:19px;font-weight:800;letter-spacing:-.015em;font-variant-numeric:tabular-nums }
.d-section-title { font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted-foreground);margin:0 0 10px }
.d-chip-btn {
  display:inline-flex;align-items:center;gap:5px;height:30px;padding:0 11px;border-radius:99px;
  background:var(--secondary);border:1px solid var(--border);
  font-size:12.5px;font-weight:600;color:var(--foreground);transition:background .15s;white-space:nowrap
}
.d-chip-btn:hover { background:var(--muted) }
.d-manage-row {
  display:flex;align-items:center;gap:10px;padding:7px 9px;border-radius:12px;
  background:var(--secondary);border:1px solid transparent;transition:border-color .15s
}
.d-manage-row:hover { border-color:var(--input) }
</style>
