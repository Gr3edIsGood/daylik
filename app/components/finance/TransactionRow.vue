<script setup lang="ts">
import { ArrowRightLeft, Trash2 } from '@lucide/vue'
import { useFinanceStore } from '~/stores/finance'
import type { Transaction } from '~/types'

const props = defineProps<{ transaction: Transaction }>()
const emit = defineEmits<{ edit: [Transaction]; remove: [id: string, label: string] }>()

const { t } = useI18n()
const { money } = useCurrency()
const store = useFinanceStore()
const { categoryLabel, accountLabel } = useFinanceLabels()

const category = computed(() => store.categoryById(props.transaction.categoryId ?? ''))
const account = computed(() => store.accountById(props.transaction.accountId ?? ''))
const toAccount = computed(() => store.accountById(props.transaction.toAccountId ?? ''))

const isTransfer = computed(() => props.transaction.kind === 'transfer')

const amountClass = computed(() => {
  if (isTransfer.value) return 'text-muted-foreground'
  return props.transaction.kind === 'income' ? 'text-primary' : ''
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

/** Names the entry in the undo toast; the amount leads, so a long note cannot push it out. */
const undoLabel = computed(() => [amountText.value, title.value, props.transaction.note].filter(Boolean).join(' · '))

/** Naming the account is redundant when the subtitle already shows the account. */
const accountName = computed(() => {
  if (isTransfer.value || !props.transaction.note || !props.transaction.accountId) return ''
  return accountLabel(account.value)
})
</script>

<template>
  <li class="flex items-center">
    <button type="button" class="flex min-w-0 flex-1 items-center gap-3 py-3 text-left" @click="emit('edit', transaction)">
      <span class="grid w-6 flex-none place-items-center" aria-hidden="true">
        <ArrowRightLeft v-if="isTransfer" :size="18" class="text-muted-foreground" />
        <template v-else>{{ category?.icon || '•' }}</template>
      </span>

      <span class="min-w-0 flex-1">
        <span class="block [overflow-wrap:anywhere]">{{ title }}</span>
        <span v-if="subtitle" class="mt-0.5 flex gap-1 text-xs text-muted-foreground">
          <span class="min-w-0 truncate">{{ subtitle }}</span>
          <span v-if="accountName" class="max-w-1/2 flex-none truncate">· {{ accountName }}</span>
        </span>
      </span>

      <span class="flex-none" :class="amountClass">{{ amountText }}</span>
    </button>

    <button
      type="button"
      class="icon-btn -mr-3"
      :aria-label="t('common.delete')"
      :title="t('common.delete')"
      @click="emit('remove', transaction.id, undoLabel)"
    >
      <Trash2 :size="18" aria-hidden="true" />
    </button>
  </li>
</template>
