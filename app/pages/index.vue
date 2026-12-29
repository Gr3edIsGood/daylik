<script setup lang="ts">
import { Settings } from '@lucide/vue'
import { useFinanceStore } from '~/stores/finance'
import { currentMonthKey } from '~/lib/money'
import type { DayEntry } from '~/composables/useToday'
import type { Task } from '~/types'

const { t, locale } = useI18n()
const { showSettings } = useAppState()
const { now, clock, total, done, passed, upcoming, untimed, overdue, queue, current, postpone, toggle } = useToday()

const dateLabel = computed(() => {
  const label = now.value.toLocaleDateString(locale.value === 'ru' ? 'ru-RU' : 'en-US', { weekday: 'long', month: 'long', day: 'numeric' })
  return label.charAt(0).toUpperCase() + label.slice(1)
})

const currentNote = computed(() => {
  const entry = current.value
  if (!entry) return ''
  return [entry.note, entry.task?.dueTime ? t('today.until', { time: entry.time }) : entry.time].filter(Boolean).join(' · ')
})

// ── Money (Finance module, optional) ─────────────────────────────────────────
const financeStore  = useFinanceStore()
const { navConfig } = useNavConfig()
const { money }     = useCurrency()

// Today is a work surface, not an onboarding one: the money line appears only
// once the module is on AND the month actually has entries to summarise.
const monthKey  = computed(() => currentMonthKey(now.value))
const showMoney = computed(() => navConfig.value.showFinance && financeStore.forPeriod(monthKey.value).length > 0)

const budget = computed(() => {
  const { budgetMinor, budgetedSpentMinor } = financeStore.summaryFor(monthKey.value)
  if (budgetMinor <= 0) return null
  const left = budgetMinor - budgetedSpentMinor
  return left >= 0
    ? { over: false, text: t('today.month_left', { amount: money(left) }) }
    : { over: true,  text: t('finance.budget_over', { amount: money(-left) }) }
})

// ── Second column ────────────────────────────────────────────────────────────
// Only when both columns have something to show; otherwise the day stays one centred column.
const isWide   = useIsWide()
const hasDay   = computed(() => passed.value.length + upcoming.value.length + untimed.value.length > 0)
const hasAside = computed(() => overdue.value.length > 0 || showMoney.value)
const split    = computed(() => isWide.value && hasDay.value && hasAside.value)

// ── Task details ─────────────────────────────────────────────────────────────
const openedTask    = ref<Task | null>(null)
const showTaskModal = ref(false)

function open(entry: DayEntry) {
  if (!entry.task) return
  openedTask.value = entry.task
  showTaskModal.value = true
}
</script>

<template>
  <LayoutPageShell :width="split ? 1072 : 680">
    <div class="lead flex min-h-11 items-center gap-3">
      <h1 class="section-title min-w-0 flex-1">{{ dateLabel }}</h1>
      <p v-if="total" class="flex-none text-muted-foreground">{{ t('today.progress', { done, total }) }}</p>
      <button class="icon-btn -mr-2.5 min-[900px]:hidden" :aria-label="t('settings.title')" @click="showSettings = true">
        <Settings :size="20" />
      </button>
    </div>

    <section class="now lead" :aria-label="t('today.now')">
      <template v-if="current">
        <h2 class="now-title">{{ current.title }}</h2>
        <p v-if="currentNote" class="mt-2 text-muted-foreground">{{ currentNote }}</p>
        <div class="mt-[18px] flex items-center gap-5">
          <UiButton v-if="!current.locked" class="h-11 px-[22px]" @click="toggle(current)">{{ t('board.act.finish') }}</UiButton>
          <button v-if="queue.length > 1" class="later" @click="postpone(current)">{{ t('today.later') }}</button>
        </div>
      </template>
      <template v-else>
        <h2 class="now-title">{{ total ? t('today.all_done') : t('today.empty_title') }}</h2>
        <p class="mt-2 max-w-[44ch] text-muted-foreground">
          {{ total ? t('today.all_done_hint', { done, total }) : t('today.empty_hint') }}
        </p>
      </template>
    </section>

    <div :class="{ split }">
      <div v-if="hasDay">
        <ol v-if="passed.length || upcoming.length">
          <TodayEntryRow
            v-for="entry in passed"
            :key="entry.key"
            :entry="entry"
            past
            :current="entry.key === current?.key"
            @toggle="toggle(entry)"
            @open="open(entry)"
          />
          <li class="mark" aria-hidden="true"><span class="mark-time">{{ clock }}</span><span class="mark-line" /></li>
          <TodayEntryRow
            v-for="entry in upcoming"
            :key="entry.key"
            :entry="entry"
            :current="entry.key === current?.key"
            @toggle="toggle(entry)"
            @open="open(entry)"
          />
        </ol>

        <section v-if="untimed.length" class="block-gap">
          <h2 class="section-title pb-1">{{ t('today.untimed') }}</h2>
          <ol>
            <TodayEntryRow
              v-for="entry in untimed"
              :key="entry.key"
              :entry="entry"
              :current="entry.key === current?.key"
              @toggle="toggle(entry)"
              @open="open(entry)"
            />
          </ol>
        </section>
      </div>

      <div v-if="hasAside">
        <section v-if="overdue.length" class="block-gap">
          <h2 class="section-title pb-1">{{ t('today.overdue') }}</h2>
          <ol>
            <TodayEntryRow
              v-for="entry in overdue"
              :key="entry.key"
              :entry="entry"
              late
              @toggle="toggle(entry)"
              @open="open(entry)"
            />
          </ol>
        </section>

        <NuxtLink v-if="showMoney" to="/finance" class="money block-gap">
          <span class="font-semibold">{{ t('today.spent', { amount: money(financeStore.spentTodayMinor) }) }}</span>
          <span v-if="budget" :class="budget.over ? 'text-destructive' : 'text-muted-foreground'">{{ budget.text }}</span>
        </NuxtLink>
      </div>
    </div>

    <ModalsTaskModal
      :show="showTaskModal"
      :task="openedTask"
      @close="showTaskModal = false"
      @saved="showTaskModal = false"
    />
  </LayoutPageShell>
</template>

<style scoped>
.now { padding: 22px 0 30px; }
.now-title {
  font-size: var(--text-title);
  line-height: 1.14;
  letter-spacing: -0.015em;
  font-weight: 600;
  text-wrap: balance;
  overflow-wrap: anywhere;
}
.later { min-height: 44px; color: var(--muted-foreground); transition: color 150ms ease; }

.mark { display: grid; grid-template-columns: 64px 1fr; height: 20px; }
.mark-time { font-size: var(--text-xs); line-height: 20px; font-weight: 600; color: var(--primary); }
.mark-line { position: relative; border-left: 2px solid var(--foreground); }
.mark-line::after {
  content: "";
  position: absolute;
  left: -6px;
  top: 5px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--primary);
}

.block-gap { padding-top: 26px; }
.money { display: flex; flex-wrap: wrap; gap: 0 10px; }

@media (min-width: 900px) {
  .lead { max-width: 680px; }
  .now { padding: 36px 0 44px; }
  .now-title { font-size: 2.5rem; line-height: 1.08; letter-spacing: -0.022em; }
}
.split { display: grid; grid-template-columns: minmax(0, 680px) minmax(240px, 320px); gap: 0 72px; align-items: start; }
.split > div > :first-child { padding-top: 0; }
.split .money { flex-direction: column; }
@media (hover: hover) and (pointer: fine) {
  .later:hover { color: var(--foreground); }
}
</style>
