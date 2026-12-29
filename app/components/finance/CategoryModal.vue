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
    <div class="space-y-5">

      <!-- Name — a seeded row shows its localized label above the raw editable value -->
      <label class="block">
        <span class="mb-1 block text-xs text-muted-foreground">{{ t('finance.category_name') }}</span>
        <span v-if="category?.slug" class="mb-1 block text-xs text-muted-foreground">{{ categoryLabel(category) }}</span>
        <UiInput
          v-model="form.name"
          :placeholder="t('finance.category_name')"
          class="h-11"
          @keydown.enter="save"
        />
      </label>

      <div role="group" :aria-label="t('finance.category')">
        <p class="mb-2 text-xs text-muted-foreground" aria-hidden="true">{{ t('finance.category') }}</p>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="k in KINDS"
            :key="k"
            type="button"
            class="h-11 rounded-md border px-3 transition-colors"
            :class="form.kind === k ? 'border-foreground bg-foreground text-background' : 'border-input hover:bg-secondary'"
            :aria-pressed="form.kind === k"
            @click="form.kind = k"
          >{{ t(`finance.kinds.${k}`) }}</button>
        </div>
      </div>

      <div role="group" :aria-label="t('finance.category_icon')">
        <p class="mb-2 text-xs text-muted-foreground" aria-hidden="true">{{ t('finance.category_icon') }}</p>
        <div class="grid grid-cols-6 gap-1 min-[900px]:grid-cols-8">
          <button
            v-for="ic in CATEGORY_ICONS"
            :key="ic"
            type="button"
            class="grid h-11 place-items-center rounded-md border transition-colors"
            :class="form.icon === ic ? 'border-foreground bg-secondary' : 'border-transparent hover:bg-secondary'"
            :aria-pressed="form.icon === ic"
            @click="form.icon = ic"
          >{{ ic }}</button>
        </div>
      </div>

      <div role="group" :aria-label="t('finance.category_color')">
        <p class="mb-1 text-xs text-muted-foreground" aria-hidden="true">{{ t('finance.category_color') }}</p>
        <!-- 44px targets around 32px swatches; the negative margin re-aligns the first one -->
        <div class="-mx-1.5 flex flex-wrap">
          <button
            v-for="(c, i) in PROJECT_COLORS"
            :key="c"
            type="button"
            class="grid size-11 place-items-center rounded-full"
            :aria-label="`${t('finance.category_color')} ${i + 1}`"
            :aria-pressed="form.color === c"
            @click="form.color = c"
          >
            <span
              class="size-8 rounded-full"
              :class="form.color === c ? 'outline-2 outline-offset-2 outline-foreground' : ''"
              :style="{ background: c }"
            />
          </button>
        </div>
      </div>

      <label class="block">
        <span class="mb-1 block text-xs text-muted-foreground">{{ t('finance.monthly_limit') }}</span>
        <UiInput
          v-model="form.limit"
          inputmode="decimal"
          :placeholder="t('finance.monthly_limit')"
          class="h-11"
          @keydown.enter="save"
        />
        <span class="mt-1 block text-xs" :class="limitMinor === undefined ? 'text-destructive' : 'text-muted-foreground'">
          {{ t('finance.monthly_limit_hint') }}
        </span>
      </label>

    </div>

    <template #footer>
      <div v-if="confirmRemove" class="space-y-3">
        <p>{{ t('finance.delete_category_confirm') }}</p>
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
          v-if="category"
          type="button"
          variant="ghost"
          class="h-11 text-destructive hover:bg-destructive/10 hover:text-destructive"
          @click="confirmRemove = true"
        >{{ t('common.delete') }}</UiButton>
        <UiButton type="button" class="h-11 flex-1" :disabled="!canSave" @click="save">
          {{ category ? t('common.save') : t('common.add') }}
        </UiButton>
      </div>
    </template>
  </UiModal>
</template>
