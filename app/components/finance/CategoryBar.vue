<script setup lang="ts">
import type { CategorySpend } from '~/types'

const props = defineProps<{ spend: CategorySpend }>()

const { t } = useI18n()
const { money } = useCurrency()
const { categoryLabel } = useFinanceLabels()

/** Share of the month's expense total, clamped for the bar width. */
const sharePercent = computed(() => Math.min(100, Math.round(props.spend.share * 100)))

const limitMinor = computed(() => props.spend.category.monthlyLimitMinor ?? 0)

/** Over budget once the ratio passes 1 — the only thing that turns a row red. */
const over = computed(() => props.spend.limitRatio !== null && props.spend.limitRatio > 1)

const budgetText = computed(() => {
  if (props.spend.limitRatio === null) return ''
  const diff = props.spend.spentMinor - limitMinor.value
  return over.value
    ? t('finance.budget_over', { amount: money(diff) })
    : t('finance.budget_left', { amount: money(-diff), budget: money(limitMinor.value) })
})
</script>

<template>
  <li class="py-3">
    <div class="flex items-baseline gap-4">
      <p class="min-w-0 flex-1 [overflow-wrap:anywhere]">{{ spend.category.icon }} {{ categoryLabel(spend.category) }}</p>
      <p class="flex-none">{{ money(spend.spentMinor) }}</p>
    </div>
    <p class="mt-0.5 text-xs text-muted-foreground">
      {{ t('finance.share', { percent: sharePercent }) }}
      <template v-if="budgetText">· <span :class="over ? 'text-destructive' : ''">{{ budgetText }}</span></template>
    </p>
    <div class="mt-2 h-1 overflow-hidden rounded-full bg-[var(--track)]" aria-hidden="true">
      <div
        class="h-full rounded-full"
        :class="over ? 'bg-destructive' : 'bg-foreground'"
        :style="{ width: `${sharePercent}%` }"
      />
    </div>
  </li>
</template>
