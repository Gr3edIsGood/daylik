<script setup lang="ts">
/**
 * Create / edit a finance category.
 *
 * Controlled component: it never touches the store. The parent applies `save`
 * and `remove`, so the modal closes instantly and failures surface on the page.
 */
import type { CategoryKind, FinanceCategory } from '~/types'
import { PROJECT_COLORS } from '~/types'
import { parseAmountInput } from '~/lib/money'

const props = defineProps<{ open: boolean; category?: FinanceCategory | null }>()
const emit  = defineEmits<{
  'update:open': [boolean]
  save: [data: { name: string; icon: string; color: string; kind: CategoryKind; monthlyLimitMinor: number | null }]
  remove: [id: string]
}>()

const { t } = useI18n()
const { money } = useCurrency()
const { categoryLabel } = useFinanceLabels()

const KINDS: CategoryKind[] = ['expense', 'income']

/** Emoji shortlist covering the seeded set plus the usual suspects. */
const CATEGORY_ICONS = [
  '🛒', '☕', '🚌', '🏠', '💊', '🎬', '🛍️', '🔁',
  '💸', '💼', '💻', '💰', '🍽️', '🎁', '✈️', '⛽',
  '📚', '🏋️', '🐾', '👕', '📱', '🎓', '🧾', '🪙',
]

const form = reactive({
  name: '',
  icon: CATEGORY_ICONS[0]!,
  color: PROJECT_COLORS[0]!,
  kind: 'expense' as CategoryKind,
  /** Raw text: an in-progress "1 20" must not be coerced to a number. */
  limit: '',
})

const confirmRemove = ref(false)

/** null = no budget (field left empty); undefined = typed but unparseable. */
const limitMinor = computed<number | null | undefined>(() => {
  if (!form.limit.trim()) return null
  return parseAmountInput(form.limit) ?? undefined
})

const canSave = computed(() => Boolean(form.name.trim()) && limitMinor.value !== undefined)

watch(() => props.open, (open) => {
  if (!open) return
  confirmRemove.value = false
  if (props.category) {
    Object.assign(form, {
      name:  props.category.name,
      icon:  props.category.icon,
      color: props.category.color,
      kind:  props.category.kind,
      limit: props.category.monthlyLimitMinor != null
        ? money(props.category.monthlyLimitMinor, { bare: true })
        : '',
    })
  } else {
    Object.assign(form, {
      name: '', icon: CATEGORY_ICONS[0]!, color: PROJECT_COLORS[0]!, kind: 'expense', limit: '',
    })
  }
}, { immediate: true })

function close() {
  emit('update:open', false)
}

function save() {
  if (!canSave.value) return
  emit('save', {
    name:  form.name.trim(),
    icon:  form.icon,
    color: form.color,
    kind:  form.kind,
    monthlyLimitMinor: limitMinor.value ?? null,
  })
  close()
}

function remove() {
  if (!props.category) return
  emit('remove', props.category.id)
  close()
}
</script>

<template>
  <UiModal
    :title="category ? t('finance.edit_category') : t('finance.new_category')"
    :show="open"
    @close="close"
  >
    <div class="space-y-4">

      <!-- Name — a seeded row shows its localized label above the raw editable value -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('finance.category_name') }}</label>
        <p v-if="category?.slug" class="text-xs text-muted-foreground/70 mb-1">{{ categoryLabel(category) }}</p>
        <UiInput
          v-model="form.name"
          :placeholder="t('finance.category_name')"
          class="h-11 text-base font-medium"
          @keydown.enter="save"
        />
      </div>

      <!-- Kind -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-2 block">{{ t('finance.category') }}</label>
        <div class="flex gap-1 rounded-full bg-secondary p-1">
          <button
            v-for="k in KINDS"
            :key="k"
            class="flex-1 h-8 rounded-full text-xs font-semibold transition-colors"
            :class="form.kind === k ? 'bg-card text-foreground shadow-[var(--shadow-card)]' : 'text-muted-foreground hover:text-foreground'"
            @click="form.kind = k"
          >{{ t(`finance.kinds.${k}`) }}</button>
        </div>
      </div>

      <!-- Icon -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-2 block">{{ t('finance.category_icon') }}</label>
        <div class="grid grid-cols-8 gap-1">
          <button
            v-for="ic in CATEGORY_ICONS"
            :key="ic"
            class="h-9 rounded-lg text-lg flex items-center justify-center transition-colors"
            :class="form.icon === ic ? 'bg-primary/15 ring-1 ring-primary' : 'hover:bg-muted'"
            @click="form.icon = ic"
          >{{ ic }}</button>
        </div>
      </div>

      <!-- Color -->
      <div class="flex flex-wrap gap-2">
        <button
          v-for="c in PROJECT_COLORS"
          :key="c"
          class="w-8 h-8 rounded-full transition-transform"
          :class="form.color === c ? 'scale-110 ring-2 ring-offset-2 ring-foreground/20' : ''"
          :style="{ background: c }"
          @click="form.color = c"
        />
      </div>

      <!-- Monthly budget -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('finance.monthly_limit') }}</label>
        <UiInput
          v-model="form.limit"
          inputmode="decimal"
          :placeholder="t('finance.monthly_limit')"
          class="h-11 tabular-nums"
          @keydown.enter="save"
        />
        <p class="text-xs mt-1" :class="limitMinor === undefined ? 'text-destructive' : 'text-muted-foreground'">
          {{ t('finance.monthly_limit_hint') }}
        </p>
      </div>

    </div>

    <template #footer>
      <div v-if="confirmRemove" class="space-y-2">
        <p class="text-xs text-muted-foreground">{{ t('finance.delete_category_confirm') }}</p>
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
          v-if="category"
          variant="ghost"
          size="sm"
          class="text-destructive hover:text-destructive hover:bg-destructive/10"
          @click="confirmRemove = true"
        >{{ t('common.delete') }}</UiButton>
        <UiButton size="sm" class="flex-1 h-10" :disabled="!canSave" @click="save">
          {{ category ? t('common.save') : t('common.add') }}
        </UiButton>
      </div>
    </template>
  </UiModal>
</template>
