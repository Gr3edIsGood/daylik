<script setup lang="ts">
/**
 * Create / edit a finance account.
 *
 * Controlled component: it never touches the store. The parent applies `save`
 * and `remove`, so the modal closes instantly and failures surface on the page.
 */
import type { AccountKind, FinanceAccount } from '~/types'
import { parseAmountInput } from '~/lib/money'

const props = defineProps<{ open: boolean; account?: FinanceAccount | null }>()
const emit  = defineEmits<{
  'update:open': [boolean]
  save: [data: { name: string; kind: AccountKind; openingBalanceMinor: number }]
  remove: [id: string]
}>()

const { t } = useI18n()
const { money } = useCurrency()
const { accountLabel } = useFinanceLabels()

const KINDS: AccountKind[] = ['cash', 'card', 'savings']

const form = reactive({
  name: '',
  kind: 'cash' as AccountKind,
  /** Raw text: an in-progress "1 20" must not be coerced to a number. */
  balance: '',
})

const confirmRemove = ref(false)

/** An empty field means "started from zero", not "invalid". */
const balanceMinor = computed<number | undefined>(() => {
  if (!form.balance.trim()) return 0
  return parseAmountInput(form.balance) ?? undefined
})

const canSave = computed(() => Boolean(form.name.trim()) && balanceMinor.value !== undefined)

watch(() => props.open, (open) => {
  if (!open) return
  confirmRemove.value = false
  if (props.account) {
    Object.assign(form, {
      name:    props.account.name,
      kind:    props.account.kind,
      balance: props.account.openingBalanceMinor
        ? money(props.account.openingBalanceMinor, { bare: true })
        : '',
    })
  } else {
    Object.assign(form, { name: '', kind: 'cash', balance: '' })
  }
}, { immediate: true })

function close() {
  emit('update:open', false)
}

function save() {
  if (!canSave.value || balanceMinor.value === undefined) return
  emit('save', {
    name: form.name.trim(),
    kind: form.kind,
    openingBalanceMinor: balanceMinor.value,
  })
  close()
}

function remove() {
  if (!props.account) return
  emit('remove', props.account.id)
  close()
}
</script>

<template>
  <UiModal
    :title="account ? t('finance.edit_account') : t('finance.new_account')"
    :show="open"
    @close="close"
  >
    <div class="space-y-4">

      <!-- Name — a seeded account shows its localized label above the raw editable value -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('finance.account_name') }}</label>
        <p v-if="account?.slug" class="text-xs text-muted-foreground/70 mb-1">{{ accountLabel(account) }}</p>
        <UiInput
          v-model="form.name"
          :placeholder="t('finance.account_name')"
          class="h-11 text-base font-medium"
          @keydown.enter="save"
        />
      </div>

      <!-- Kind -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-2 block">{{ t('finance.account') }}</label>
        <div class="flex gap-1 rounded-full bg-secondary p-1">
          <button
            v-for="k in KINDS"
            :key="k"
            class="flex-1 h-8 rounded-full text-xs font-semibold transition-colors"
            :class="form.kind === k ? 'bg-card text-foreground shadow-[var(--shadow-card)]' : 'text-muted-foreground hover:text-foreground'"
            @click="form.kind = k"
          >{{ t(`finance.account_kinds.${k}`) }}</button>
        </div>
      </div>

      <!-- Opening balance -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('finance.opening_balance') }}</label>
        <UiInput
          v-model="form.balance"
          inputmode="decimal"
          :placeholder="t('finance.opening_balance')"
          class="h-11 tabular-nums"
          @keydown.enter="save"
        />
        <p class="text-xs mt-1" :class="balanceMinor === undefined ? 'text-destructive' : 'text-muted-foreground'">
          {{ t('finance.opening_balance_hint') }}
        </p>
      </div>

    </div>

    <template #footer>
      <div v-if="confirmRemove" class="space-y-2">
        <p class="text-xs text-muted-foreground">{{ t('finance.delete_account_confirm') }}</p>
        <div class="flex items-center gap-2">
          <UiButton variant="ghost" size="sm" class="flex-1 h-10" @click="confirmRemove = false">
            {{ t('common.cancel') }}
          </UiButton>
          <UiButton
            size="sm"
            class="flex-1 h-10 bg-destructive text-white hover:bg-destructive/90"
            @click="remove"
          >{{ t('common.delete') }}</UiButton>
        </div>
      </div>
      <div v-else class="flex items-center gap-2">
        <UiButton
          v-if="account"
          variant="ghost"
          size="sm"
          class="text-destructive hover:text-destructive hover:bg-destructive/10"
          @click="confirmRemove = true"
        >{{ t('common.delete') }}</UiButton>
        <UiButton size="sm" class="flex-1 h-10" :disabled="!canSave" @click="save">
          {{ account ? t('common.save') : t('common.add') }}
        </UiButton>
      </div>
    </template>
  </UiModal>
</template>
