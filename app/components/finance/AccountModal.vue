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
    <div class="space-y-5">

      <!-- Name — a seeded account shows its localized label above the raw editable value -->
      <label class="block">
        <span class="mb-1 block text-xs text-muted-foreground">{{ t('finance.account_name') }}</span>
        <span v-if="account?.slug" class="mb-1 block text-xs text-muted-foreground">{{ accountLabel(account) }}</span>
        <UiInput
          v-model="form.name"
          :placeholder="t('finance.account_name')"
          class="h-11"
          @keydown.enter="save"
        />
      </label>

      <div role="group" :aria-label="t('finance.account')">
        <p class="mb-2 text-xs text-muted-foreground" aria-hidden="true">{{ t('finance.account') }}</p>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="k in KINDS"
            :key="k"
            type="button"
            class="h-11 rounded-md border px-3 transition-colors"
            :class="form.kind === k ? 'border-foreground bg-foreground text-background' : 'border-input hover:bg-secondary'"
            :aria-pressed="form.kind === k"
            @click="form.kind = k"
          >{{ t(`finance.account_kinds.${k}`) }}</button>
        </div>
      </div>

      <label class="block">
        <span class="mb-1 block text-xs text-muted-foreground">{{ t('finance.opening_balance') }}</span>
        <UiInput
          v-model="form.balance"
          inputmode="decimal"
          :placeholder="t('finance.opening_balance')"
          class="h-11"
          @keydown.enter="save"
        />
        <span class="mt-1 block text-xs" :class="balanceMinor === undefined ? 'text-destructive' : 'text-muted-foreground'">
          {{ t('finance.opening_balance_hint') }}
        </span>
      </label>

    </div>

    <template #footer>
      <div v-if="confirmRemove" class="space-y-3">
        <p>{{ t('finance.delete_account_confirm') }}</p>
        <div class="flex items-center gap-2">
          <UiButton type="button" variant="ghost" class="h-11 flex-1" @click="confirmRemove = false">
            {{ t('common.cancel') }}
          </UiButton>
          <UiButton type="button" variant="destructive" class="h-11 flex-1" @click="remove">
            {{ t('common.delete') }}
          </UiButton>
        </div>
      </div>
      <div v-else class="flex items-center gap-2">
        <UiButton
          v-if="account"
          type="button"
          variant="ghost"
          class="h-11 text-destructive hover:bg-destructive/10 hover:text-destructive"
          @click="confirmRemove = true"
        >{{ t('common.delete') }}</UiButton>
        <UiButton type="button" class="h-11 flex-1" :disabled="!canSave" @click="save">
          {{ account ? t('common.save') : t('common.add') }}
        </UiButton>
      </div>
    </template>
  </UiModal>
</template>
