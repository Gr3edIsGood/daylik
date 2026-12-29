<script setup lang="ts">
const props = defineProps<{ data: Array<{ month: string; incomeMinor: number; expenseMinor: number }> }>()

const { t } = useI18n()
const { money } = useCurrency()
const { monthLabel } = useFinanceLabels()

const CHART_HEIGHT = 116

/** Tallest bar in the window; 0 for an empty dataset — never used as a divisor. */
const peak = computed(() =>
  props.data.reduce((max, d) => Math.max(max, d.expenseMinor, d.incomeMinor), 0),
)

/**
 * Bar height in pixels. A zero peak (nothing tracked yet) collapses every bar
 * to the 2px baseline instead of dividing by zero; non-zero values keep a 3px
 * floor so a tiny month still reads as "something happened".
 */
function barHeight(value: number) {
  if (!peak.value || value <= 0) return 2
  return Math.max(3, Math.round((value / peak.value) * CHART_HEIGHT))
}

const columns = computed(() =>
  props.data.map((d) => ({
    month: d.month,
    label: monthLabel(d.month),
    // Plain spaces instead of no-break ones let the amount wrap in a narrow column.
    expenseText: d.expenseMinor ? `−${money(d.expenseMinor, { compact: true }).replace(/\s/g, ' ')}` : '',
    expenseMinor: d.expenseMinor,
    incomeMinor: d.incomeMinor,
    expenseHeight: barHeight(d.expenseMinor),
    incomeHeight: barHeight(d.incomeMinor),
  })),
)
</script>

<template>
  <div>
    <!-- Legend -->
    <div class="flex items-center gap-4 pb-4 text-xs text-muted-foreground">
      <span class="inline-flex items-center gap-1.5">
        <i class="size-2.5 rounded-full bg-foreground" aria-hidden="true" />
        {{ t('finance.expense') }}
      </span>
      <span class="inline-flex items-center gap-1.5">
        <i class="size-2.5 rounded-full bg-primary" aria-hidden="true" />
        {{ t('finance.income') }}
      </span>
    </div>

    <div class="flex items-start gap-1 text-xs text-muted-foreground min-[900px]:gap-2">
      <div v-for="col in columns" :key="col.month" class="flex min-w-0 flex-1 flex-col items-center gap-1.5">
        <div class="flex w-full items-end justify-center gap-1" :style="{ height: `${CHART_HEIGHT}px` }">
          <div
            class="w-full max-w-4 rounded-t-sm"
            :class="col.expenseMinor ? 'bg-foreground' : 'bg-[var(--track)]'"
            :style="{ height: `${col.expenseHeight}px` }"
          />
          <div
            class="w-full max-w-4 rounded-t-sm"
            :class="col.incomeMinor ? 'bg-primary' : 'bg-[var(--track)]'"
            :style="{ height: `${col.incomeHeight}px` }"
          />
        </div>

        <span class="max-w-full truncate">{{ col.label }}</span>
        <!-- The expense, which is what the tab is about. Kept off the bars: above
             the pair it reads as the value of the taller one, often the income. -->
        <span class="max-w-full text-center text-foreground">{{ col.expenseText }}</span>
      </div>
    </div>
  </div>
</template>
