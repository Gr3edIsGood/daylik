<script setup lang="ts">
import type { CategorySpend } from '~/types'

const props = defineProps<{ spend: CategorySpend }>()

const { t } = useI18n()
const { money } = useCurrency()
const { categoryLabel } = useFinanceLabels()

/** Share of the month's expense total, clamped for the bar width. */
const sharePercent = computed(() => Math.min(100, Math.round(props.spend.share * 100)))

const limitMinor = computed(() => props.spend.category.monthlyLimitMinor ?? 0)

/** Over budget once the ratio passes 1 — drives the destructive palette below. */
const over = computed(() => props.spend.limitRatio !== null && props.spend.limitRatio > 1)

/** Bar fill: the category's own colour, red once it breaks its budget. */
const barColor = computed(() => (over.value ? 'var(--destructive)' : props.spend.category.color))

/** Budget bar is clamped at 100% — the overflow is stated in words instead. */
const budgetPercent = computed(() =>
  props.spend.limitRatio === null ? 0 : Math.min(100, Math.round(props.spend.limitRatio * 100)),
)

const budgetText = computed(() => {
  if (props.spend.limitRatio === null) return ''
  const diff = props.spend.spentMinor - limitMinor.value
  return over.value
    ? t('finance.budget_over', { amount: money(diff) })
    : t('finance.budget_left', { amount: money(-diff), budget: money(limitMinor.value) })
})
</script>

<template>
  <div class="rounded-[16px] border border-border bg-card px-3.5 py-3" style="box-shadow: var(--shadow-card)">
    <div class="flex items-center gap-2.5">
      <div
        class="w-8 h-8 rounded-[10px] grid place-items-center text-[15px] flex-none"
        :style="{
          background: `color-mix(in oklab, ${spend.category.color} 16%, var(--card))`,
          border: `1px solid color-mix(in oklab, ${spend.category.color} 28%, transparent)`,
        }"
      >{{ spend.category.icon }}</div>

      <div class="flex-1 min-w-0">
        <p class="text-[13.5px] font-semibold truncate">{{ categoryLabel(spend.category) }}</p>
        <p class="text-[11.5px] text-muted-foreground">{{ sharePercent }}%</p>
      </div>

      <p class="text-[14px] font-bold tabular-nums flex-none">{{ money(spend.spentMinor) }}</p>
    </div>

    <!-- Share of the month -->
    <div class="h-[6px] rounded-full overflow-hidden mt-2.5" style="background: var(--ring-track)">
      <div
        class="h-full rounded-full"
        :style="{ width: `${sharePercent}%`, background: barColor, transition: 'width .6s cubic-bezier(.2,.8,.2,1)' }"
      />
    </div>

    <!-- Budget, only for categories that have one -->
    <template v-if="spend.limitRatio !== null">
      <div class="flex items-center justify-between gap-2 mt-2.5 mb-1">
        <span
          class="text-[11.5px] font-semibold"
          :style="{ color: over ? 'var(--destructive)' : 'var(--muted-foreground)' }"
        >{{ budgetText }}</span>
        <span
          class="text-[11.5px] font-semibold tabular-nums"
          :style="{ color: over ? 'var(--destructive)' : 'var(--muted-foreground)' }"
        >{{ Math.round((spend.limitRatio ?? 0) * 100) }}%</span>
      </div>
      <div
        class="h-[4px] rounded-full overflow-hidden"
        :style="{ background: over ? 'color-mix(in oklab, var(--destructive) 18%, transparent)' : 'var(--ring-track)' }"
      >
        <div
          class="h-full rounded-full"
          :style="{
            width: `${budgetPercent}%`,
            background: over ? 'var(--destructive)' : 'var(--primary)',
            transition: 'width .6s cubic-bezier(.2,.8,.2,1)',
          }"
        />
      </div>
    </template>
  </div>
</template>
