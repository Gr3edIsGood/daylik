<script setup lang="ts">
import { ArrowRightLeft, Trash2 } from '@lucide/vue'
import { useFinanceStore } from '~/stores/finance'
import type { Transaction } from '~/types'

const props = defineProps<{ transaction: Transaction }>()
const emit = defineEmits<{ edit: [Transaction]; remove: [string] }>()

const { t } = useI18n()
const { money } = useCurrency()
const store = useFinanceStore()
const { categoryLabel, accountLabel } = useFinanceLabels()

const category = computed(() => store.categoryById(props.transaction.categoryId ?? ''))
const account = computed(() => store.accountById(props.transaction.accountId ?? ''))
const toAccount = computed(() => store.accountById(props.transaction.toAccountId ?? ''))

const isTransfer = computed(() => props.transaction.kind === 'transfer')

/** Transfers have no category, so they borrow the neutral surface palette. */
const color = computed(() => {
  if (isTransfer.value) return 'var(--muted-foreground)'
  return category.value?.color ?? 'var(--muted-foreground)'
})

const amountColor = computed(() => {
  if (isTransfer.value) return 'var(--muted-foreground)'
  return props.transaction.kind === 'income' ? 'var(--primary)' : 'var(--destructive)'
})

/** Sign carries the direction — amounts themselves are always stored positive. */
const amountText = computed(() => {
  const value = money(props.transaction.amountMinor)
  if (isTransfer.value) return value
  return props.transaction.kind === 'income' ? `+${value}` : `−${value}`
})

const title = computed(() =>
  isTransfer.value ? t('finance.kinds.transfer') : categoryLabel(category.value),
)

/** Second line: the note if there is one, else where the money sat. */
const subtitle = computed(() => {
  if (props.transaction.note) return props.transaction.note
  if (isTransfer.value) return `${accountLabel(account.value)} → ${accountLabel(toAccount.value)}`
  return props.transaction.accountId ? accountLabel(account.value) : ''
})

/** Account chip is redundant when the subtitle already shows the account. */
const accountChip = computed(() => {
  if (isTransfer.value || !props.transaction.note || !props.transaction.accountId) return ''
  return accountLabel(account.value)
})
</script>

<template>
  <div
    class="flex items-center gap-2.5 rounded-[16px] border border-border bg-card px-3 py-2.5 cursor-pointer transition-colors hover:bg-secondary"
    @click="emit('edit', transaction)"
  >
    <div
      class="w-9 h-9 rounded-[11px] grid place-items-center text-[15px] flex-none"
      :style="{
        background: `color-mix(in oklab, ${color} 15%, var(--card))`,
        border: `1px solid color-mix(in oklab, ${color} 26%, transparent)`,
      }"
    >
      <ArrowRightLeft v-if="isTransfer" :size="15" :style="{ color }" />
      <template v-else>{{ category?.icon || '•' }}</template>
    </div>

    <div class="flex-1 min-w-0">
      <p class="text-[14px] font-semibold truncate">{{ title }}</p>
      <p v-if="subtitle" class="text-[12px] text-muted-foreground truncate">{{ subtitle }}</p>
    </div>

    <span
      v-if="accountChip"
      class="hidden sm:inline-flex flex-none px-2 py-0.5 rounded-full bg-secondary text-[11px] font-medium text-secondary-foreground"
    >{{ accountChip }}</span>

    <p class="text-[14px] font-bold tabular-nums flex-none" :style="{ color: amountColor }">{{ amountText }}</p>

    <button
      class="w-8 h-8 rounded-[10px] grid place-items-center text-muted-foreground flex-none transition-colors hover:text-destructive hover:bg-destructive/10"
      :aria-label="t('common.delete')"
      :title="t('common.delete')"
      @click.stop="emit('remove', transaction.id)"
    >
      <Trash2 :size="14" />
    </button>
  </div>
</template>
