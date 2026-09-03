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
    <div class="flex items-center gap-4 mb-3">
      <span class="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-muted-foreground">
        <i class="w-2.5 h-2.5 rounded-[3px]" style="background: var(--destructive)" />
        {{ t('finance.expense') }}
      </span>
      <span class="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-muted-foreground">
        <i class="w-2.5 h-2.5 rounded-[3px]" style="background: var(--primary)" />
        {{ t('finance.income') }}
      </span>
    </div>

    <div class="flex items-end gap-2" :style="{ height: `${CHART_HEIGHT + 44}px` }">
      <div v-for="col in columns" :key="col.month" class="flex-1 min-w-0 flex flex-col items-center justify-end gap-1.5">
        <!-- Value label: the expense, which is what the tab is about -->
        <span class="text-[10.5px] font-semibold text-muted-foreground tabular-nums truncate max-w-full">
          {{ col.expenseMinor ? money(col.expenseMinor, { compact: true }) : '' }}
        </span>

        <div class="flex items-end justify-center gap-[3px] w-full" :style="{ height: `${CHART_HEIGHT}px` }">
          <div
            class="w-full max-w-[16px] rounded-t-[5px]"
            :style="{
              height: `${col.expenseHeight}px`,
              background: 'var(--destructive)',
              transition: 'height .6s cubic-bezier(.2,.8,.2,1)',
            }"
          />
          <div
            class="w-full max-w-[16px] rounded-t-[5px]"
            :style="{
              height: `${col.incomeHeight}px`,
              background: 'var(--primary)',
              opacity: col.incomeMinor ? 1 : 0.45,
              transition: 'height .6s cubic-bezier(.2,.8,.2,1)',
            }"
          />
        </div>

        <span class="text-[11px] font-semibold text-muted-foreground truncate max-w-full">{{ col.label }}</span>
      </div>
    </div>
  </div>
</template>
