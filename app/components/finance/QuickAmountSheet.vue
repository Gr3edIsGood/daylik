<script setup lang="ts">
/**
 * Quick money entry — the primary path into the finance module.
 *
 * Optimized for "type amount → tap category → done": the numpad and the
 * category chips sit next to each other and the submit button lights up the
 * moment the payload is valid. Nothing here talks to the store beyond reading
 * categories/accounts for display; the page owns persistence, so the sheet can
 * close instantly without a spinner.
 *
 * Doubles as the editor: pass `transaction` and every field prefills from it.
 * The emitted payload is identical either way, so the page — not the sheet —
 * decides create vs update. One editor, not two.
 */
import type { Transaction, TransactionKind } from '~/types'
import { localDateKey, parseAmountInput } from '~/lib/money'
import { useFinanceStore } from '~/stores/finance'

type TransactionDraft = Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'>

const props = defineProps<{ open: boolean; defaultKind?: TransactionKind; transaction?: Transaction | null }>()
const emit  = defineEmits<{ 'update:open': [boolean]; submit: [payload: TransactionDraft] }>()

/** Read-only view of the catalogue — actions belong to the page. */
const store = useFinanceStore()

const { t } = useI18n()
const { money } = useCurrency()
const { categoryLabel, accountLabel } = useFinanceLabels()
const isDesktop = useIsDesktop()

const KINDS: TransactionKind[] = ['expense', 'income', 'transfer']

/** Digits typed so far, always with '.' as the internal separator. */
const raw          = ref('')
const kind         = ref<TransactionKind>('expense')
const categoryId   = ref('')
const accountId    = ref('')
const toAccountId  = ref('')
const date         = ref(localDateKey())
const note         = ref('')
/** Taken on open: the page clears `transaction` while the sheet is still leaving. */
const editing      = ref(false)

const accounts = computed(() => store.accounts.filter(a => !a.archived))

const categories = computed(() =>
  kind.value === 'income' ? store.incomeCategories : store.expenseCategories,
)

const isTransfer = computed(() => kind.value === 'transfer')

/**
 * Locale decimal separator, taken from the formatter itself rather than a
 * hand-kept locale table — "0,50" in ru-RU, "0.50" in en-US.
 */
const separator = computed(() => money(50, { bare: true }).replace(/[\d\s\u00A0]/g, '') || '.')

const amountMinor = computed(() => parseAmountInput(raw.value))

/**
 * Grouped whole part plus the fraction exactly as typed, so a trailing
 * separator ("450,") stays visible while the second digit is still coming.
 */
const displayAmount = computed(() => {
  if (!raw.value) return money(0, { bare: true })
  const [whole = '', fraction] = raw.value.split('.')
  const head = money(Number(whole || '0') * 100, { bare: true })
  return fraction === undefined ? head : `${head}${separator.value}${fraction}`
})

const canSubmit = computed(() => {
  const minor = amountMinor.value
  if (minor === null || minor <= 0) return false
  if (isTransfer.value) {
    return Boolean(accountId.value) && Boolean(toAccountId.value) && accountId.value !== toAccountId.value
  }
  return Boolean(categoryId.value)
})

/** Minor units → the raw typed form the numpad works on ('45050' → '450.50'). */
function minorToRaw(minor: number): string {
  if (minor % 100 === 0) return String(minor / 100)
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`
}

/**
 * Load the sheet for the transaction being edited, or a blank entry.
 * One editor for both paths — the page decides create vs update by whether it
 * passed a `transaction`.
 */
function reset() {
  const tx = props.transaction
  editing.value = Boolean(tx)
  if (tx) {
    raw.value         = minorToRaw(tx.amountMinor)
    kind.value        = tx.kind
    categoryId.value  = tx.categoryId ?? ''
    accountId.value   = tx.accountId ?? ''
    toAccountId.value = tx.toAccountId ?? ''
    date.value        = tx.date
    note.value        = tx.note ?? ''
    return
  }
  raw.value         = ''
  kind.value        = props.defaultKind ?? 'expense'
  categoryId.value  = ''
  date.value        = localDateKey()
  note.value        = ''
  accountId.value   = accounts.value[0]?.id ?? ''
  toAccountId.value = accounts.value[1]?.id ?? ''
}

watch(() => props.open, (open) => { if (open) reset() }, { immediate: true })

// Switching kind invalidates a selection made under the previous kind.
watch(kind, () => {
  if (!categories.value.some(c => c.id === categoryId.value)) categoryId.value = ''
})

function pressDigit(digit: string) {
  const [whole = '', fraction] = raw.value.split('.')
  if (fraction !== undefined) {
    if (fraction.length >= 2) return
    raw.value = `${whole}.${fraction}${digit}`
    return
  }
  if (whole === '0') { raw.value = digit; return }
  if (whole.length >= 12) return
  raw.value = whole + digit
}

function pressSeparator() {
  if (raw.value.includes('.')) return
  raw.value = `${raw.value || '0'}.`
}

function pressBackspace() {
  raw.value = raw.value.slice(0, -1)
}

function pickCategory(id: string) {
  categoryId.value = categoryId.value === id ? '' : id
}

function submit() {
  const minor = amountMinor.value
  if (!canSubmit.value || minor === null) return

  emit('submit', {
    kind:        kind.value,
    amountMinor: minor,
    accountId:   accountId.value || null,
    toAccountId: isTransfer.value ? toAccountId.value : null,
    categoryId:  isTransfer.value ? null : categoryId.value,
    projectId:   null,
    date:        date.value || localDateKey(),
    note:        note.value.trim() || null,
  })

  emit('update:open', false)
}

/** Sign carries the direction — amounts themselves are always stored positive. */
const SIGNS: Record<TransactionKind, string> = { expense: '−', income: '+', transfer: '' }

const amountClass = computed(() => {
  if (!raw.value) return 'text-muted-foreground'
  return kind.value === 'income' ? 'text-primary' : ''
})

const CHIP_ON  = 'border-foreground bg-foreground text-background'
const CHIP_OFF = 'border-input hover:bg-secondary'
const PAD_KEY  = 'press-subtle grid h-12 place-items-center rounded-md bg-secondary font-semibold hover:bg-muted'
</script>

<template>
  <UiSheet :open="open" @update:open="emit('update:open', $event)">
    <UiSheetContent
      :side="isDesktop ? 'right' : 'bottom'"
      class="flex flex-col gap-0 p-0"
      :class="isDesktop ? '' : 'rounded-t-3xl'"
      :style="isDesktop
        ? 'width:440px;max-width:94vw;box-shadow:var(--shadow-pop)'
        : 'max-height:94dvh;box-shadow:var(--shadow-pop)'"
    >
      <UiSheetHeader class="flex-none px-5 pb-3 pt-5 text-left">
        <UiSheetTitle class="text-base font-semibold">{{ editing ? t('common.edit') : t('finance.add') }}</UiSheetTitle>
      </UiSheetHeader>

      <!-- Amount — the focal point -->
      <p
        class="flex-none px-5 pb-1 text-title font-semibold [overflow-wrap:anywhere]"
        :class="amountClass"
      >{{ SIGNS[kind] }}{{ displayAmount }}</p>

      <div class="tab-strip flex-none px-5">
        <button
          v-for="k in KINDS"
          :key="k"
          type="button"
          :aria-pressed="kind === k"
          @click="kind = k"
        >{{ t(`finance.kinds.${k}`) }}</button>
      </div>

      <!-- Scrollable middle: category / accounts / date / note -->
      <div class="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4" style="-webkit-overflow-scrolling: touch">

        <!-- A transfer moves money between accounts, it has no category -->
        <div v-if="!isTransfer" role="group" :aria-label="t('finance.category')">
          <p class="mb-2 text-xs text-muted-foreground" aria-hidden="true">
            {{ categoryId ? t('finance.category') : t('finance.pick_category') }}
          </p>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="c in categories"
              :key="c.id"
              type="button"
              class="inline-flex h-11 max-w-full items-center gap-2 rounded-md border px-3 transition-colors"
              :class="categoryId === c.id ? CHIP_ON : CHIP_OFF"
              :aria-pressed="categoryId === c.id"
              @click="pickCategory(c.id)"
            >
              <span class="flex-none" aria-hidden="true">{{ c.icon }}</span>
              <span class="truncate">{{ categoryLabel(c) }}</span>
            </button>
          </div>
        </div>

        <!-- Accounts -->
        <div v-if="accounts.length" role="group" :aria-label="isTransfer ? t('finance.account_from') : t('finance.account')">
          <p class="mb-2 text-xs text-muted-foreground" aria-hidden="true">
            {{ isTransfer ? t('finance.account_from') : t('finance.account') }}
          </p>
          <div class="scrollbar-none -mx-5 flex gap-2 overflow-x-auto px-5 py-0.5">
            <button
              v-for="a in accounts"
              :key="a.id"
              type="button"
              class="h-11 max-w-60 flex-none truncate rounded-md border px-3 transition-colors"
              :class="accountId === a.id ? CHIP_ON : CHIP_OFF"
              :aria-pressed="accountId === a.id"
              @click="accountId = a.id"
            >{{ accountLabel(a) }}</button>
          </div>
        </div>

        <div v-if="isTransfer && accounts.length" role="group" :aria-label="t('finance.account_to')">
          <p class="mb-2 text-xs text-muted-foreground" aria-hidden="true">{{ t('finance.account_to') }}</p>
          <div class="scrollbar-none -mx-5 flex gap-2 overflow-x-auto px-5 py-0.5">
            <button
              v-for="a in accounts"
              :key="a.id"
              type="button"
              class="h-11 max-w-60 flex-none truncate rounded-md border px-3 transition-colors disabled:opacity-40"
              :class="toAccountId === a.id ? CHIP_ON : CHIP_OFF"
              :aria-pressed="toAccountId === a.id"
              :disabled="a.id === accountId"
              @click="toAccountId = a.id"
            >{{ accountLabel(a) }}</button>
          </div>
        </div>

        <!-- Date / note -->
        <div class="grid grid-cols-2 gap-3">
          <label class="block min-w-0">
            <span class="mb-1 block text-xs text-muted-foreground">{{ t('finance.date') }}</span>
            <UiInput v-model="date" type="date" class="h-11 min-w-0" />
          </label>
          <label class="block min-w-0">
            <span class="mb-1 block text-xs text-muted-foreground">{{ t('finance.note') }}</span>
            <UiInput v-model="note" :placeholder="t('finance.note_placeholder')" class="h-11 min-w-0" />
          </label>
        </div>
      </div>

      <!-- Numpad + submit — thumb zone, never scrolls away -->
      <div class="flex-none border-t border-border px-5 pt-3" style="padding-bottom: max(1rem, env(safe-area-inset-bottom))">
        <div class="grid grid-cols-3 gap-2">
          <button
            v-for="d in ['1', '2', '3', '4', '5', '6', '7', '8', '9']"
            :key="d"
            type="button"
            :class="PAD_KEY"
            @click="pressDigit(d)"
          >{{ d }}</button>
          <button type="button" :class="PAD_KEY" @click="pressSeparator">{{ separator }}</button>
          <button type="button" :class="PAD_KEY" @click="pressDigit('0')">0</button>
          <button type="button" :class="PAD_KEY" :aria-label="t('common.delete')" @click="pressBackspace">
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z"/><line x1="18" y1="9" x2="12" y2="15"/><line x1="12" y1="9" x2="18" y2="15"/>
            </svg>
          </button>
        </div>

        <UiButton type="button" class="mt-3 h-11 w-full" :disabled="!canSubmit" @click="submit">
          {{ editing ? t('common.save') : t('finance.add') }}
        </UiButton>
      </div>
    </UiSheetContent>
  </UiSheet>
</template>
