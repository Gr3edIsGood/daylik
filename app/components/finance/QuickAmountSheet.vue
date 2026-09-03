<script setup lang="ts">
/**
 * Quick money entry — the primary path into the finance module.
 *
 * Optimized for "type amount → tap category → done": the numpad and the
 * category grid sit next to each other and the submit button lights up the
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
  reset()
}

const CHIP_ON  = 'bg-primary text-primary-foreground border-primary'
const CHIP_OFF = 'bg-secondary text-secondary-foreground border-transparent hover:bg-muted'
</script>

<template>
  <UiSheet :open="open" @update:open="emit('update:open', $event)">
    <UiSheetContent
      :side="isDesktop ? 'right' : 'bottom'"
      class="flex flex-col gap-0 p-0"
      :style="isDesktop
        ? 'width:440px;max-width:94vw'
        : 'max-height:94dvh;border-top-left-radius:20px;border-top-right-radius:20px'"
    >
      <UiSheetHeader class="flex-shrink-0 px-5 pt-5 pb-3">
        <UiSheetTitle class="text-base font-bold tracking-tight">{{ transaction ? t('common.edit') : t('finance.add') }}</UiSheetTitle>
      </UiSheetHeader>

      <!-- Amount — the focal point -->
      <div class="flex-shrink-0 px-5 pb-3">
        <div
          class="flex items-baseline justify-center gap-1 tabular-nums"
          :class="raw ? '' : 'text-muted-foreground/40'"
        >
          <span v-if="kind === 'expense'" class="text-2xl font-semibold">−</span>
          <span v-else-if="kind === 'income'" class="text-2xl font-semibold text-green-600 dark:text-green-400">+</span>
          <span
            class="text-[40px] leading-none font-bold tracking-tight"
            :class="kind === 'income' && raw ? 'text-green-600 dark:text-green-400' : ''"
          >{{ displayAmount }}</span>
        </div>
      </div>

      <!-- Kind — segmented -->
      <div class="flex-shrink-0 px-5 pb-3">
        <div class="flex gap-1 rounded-full bg-secondary p-1">
          <button
            v-for="k in KINDS"
            :key="k"
            class="flex-1 h-8 rounded-full text-xs font-semibold transition-colors"
            :class="kind === k ? 'bg-card text-foreground shadow-[var(--shadow-card)]' : 'text-muted-foreground hover:text-foreground'"
            @click="kind = k"
          >{{ t(`finance.kinds.${k}`) }}</button>
        </div>
      </div>

      <!-- Scrollable middle: category / accounts / date / note -->
      <div class="flex-1 min-h-0 overflow-y-auto px-5 pb-3 space-y-4" style="-webkit-overflow-scrolling: touch">

        <!-- Category grid — a transfer moves money between accounts, it has no category -->
        <div v-if="!isTransfer">
          <label class="text-xs font-medium text-muted-foreground mb-2 block">
            {{ categoryId ? t('finance.category') : t('finance.pick_category') }}
          </label>
          <div class="grid grid-cols-4 gap-2">
            <button
              v-for="c in categories"
              :key="c.id"
              class="flex flex-col items-center justify-center gap-1 rounded-xl border py-2 transition-colors"
              :class="categoryId === c.id ? 'border-primary bg-primary/10' : 'border-transparent bg-secondary hover:bg-muted'"
              @click="pickCategory(c.id)"
            >
              <span
                class="flex items-center justify-center w-8 h-8 rounded-full text-base"
                :style="{ background: `${c.color}22` }"
              >{{ c.icon }}</span>
              <span class="text-[10px] font-medium leading-tight text-center line-clamp-2">{{ categoryLabel(c) }}</span>
            </button>
          </div>
        </div>

        <!-- Accounts -->
        <div v-if="accounts.length">
          <label class="text-xs font-medium text-muted-foreground mb-2 block">
            {{ isTransfer ? t('finance.account_from') : t('finance.account') }}
          </label>
          <div class="flex gap-2 overflow-x-auto pb-0.5 scrollbar-none -mx-1 px-1">
            <button
              v-for="a in accounts"
              :key="a.id"
              class="shrink-0 inline-flex items-center h-8 rounded-full px-3 text-xs font-medium border transition-colors"
              :class="accountId === a.id ? CHIP_ON : CHIP_OFF"
              @click="accountId = a.id"
            >{{ accountLabel(a) }}</button>
          </div>
        </div>

        <div v-if="isTransfer && accounts.length">
          <label class="text-xs font-medium text-muted-foreground mb-2 block">{{ t('finance.account_to') }}</label>
          <div class="flex gap-2 overflow-x-auto pb-0.5 scrollbar-none -mx-1 px-1">
            <button
              v-for="a in accounts"
              :key="a.id"
              class="shrink-0 inline-flex items-center h-8 rounded-full px-3 text-xs font-medium border transition-colors disabled:opacity-40"
              :class="toAccountId === a.id ? CHIP_ON : CHIP_OFF"
              :disabled="a.id === accountId"
              @click="toAccountId = a.id"
            >{{ accountLabel(a) }}</button>
          </div>
        </div>

        <!-- Date / note -->
        <div class="flex gap-2" style="gap:8px">
          <div class="w-[45%] overflow-hidden" style="min-width:0">
            <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('finance.date') }}</label>
            <UiInput v-model="date" type="date" class="h-9 min-w-0" style="min-width:0;width:100%" />
          </div>
          <div class="flex-1 overflow-hidden" style="min-width:0">
            <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('finance.note') }}</label>
            <UiInput v-model="note" :placeholder="t('finance.note_placeholder')" class="h-9 min-w-0" style="min-width:0;width:100%" />
          </div>
        </div>
      </div>

      <!-- Numpad + submit — thumb zone, never scrolls away -->
      <div class="flex-shrink-0 border-t border-border px-5 pt-3 pb-4">
        <div class="grid grid-cols-3 gap-2">
          <button
            v-for="d in ['1', '2', '3', '4', '5', '6', '7', '8', '9']"
            :key="d"
            class="h-12 rounded-xl bg-secondary text-lg font-semibold tabular-nums transition-colors hover:bg-muted active:scale-95"
            @click="pressDigit(d)"
          >{{ d }}</button>
          <button
            class="h-12 rounded-xl bg-secondary text-lg font-semibold transition-colors hover:bg-muted active:scale-95"
            @click="pressSeparator"
          >{{ separator }}</button>
          <button
            class="h-12 rounded-xl bg-secondary text-lg font-semibold tabular-nums transition-colors hover:bg-muted active:scale-95"
            @click="pressDigit('0')"
          >0</button>
          <button
            class="h-12 rounded-xl bg-secondary flex items-center justify-center transition-colors hover:bg-muted active:scale-95"
            :aria-label="t('common.delete')"
            @click="pressBackspace"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z"/><line x1="18" y1="9" x2="12" y2="15"/><line x1="12" y1="9" x2="18" y2="15"/>
            </svg>
          </button>
        </div>

        <UiButton class="w-full h-11 mt-3 font-semibold" :disabled="!canSubmit" @click="submit">
          {{ transaction ? t('common.save') : t('finance.add') }}
        </UiButton>
      </div>
    </UiSheetContent>
  </UiSheet>
</template>
