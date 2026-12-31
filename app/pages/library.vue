<script setup lang="ts">
import { Search, Plus, Star, BookOpen, FileText, Book, Quote } from '@lucide/vue'
import { useLibraryStore } from '~/stores/library'
import { useUndo }         from '~/composables/useUndo'
import type { LibraryItem, LibraryItemType } from '~/types'

const libraryStore = useLibraryStore()
const undo         = useUndo()
const { t, locale } = useI18n()
const localeMap: Record<string, string> = { en: 'en-US', ru: 'ru-RU' }

const searchQuery  = ref('')
const activeType   = ref<LibraryItemType | 'all'>('all')
const showModal    = ref(false)
const editingItem  = ref<LibraryItem | null>(null)

// ── Filtered ──────────────────────────────────────────────────────────────────
const items = computed(() => {
  let list = searchQuery.value ? libraryStore.search(searchQuery.value) : libraryStore.items
  if (activeType.value !== 'all') list = list.filter(i => i.type === activeType.value)
  return list
})

// ── Types ─────────────────────────────────────────────────────────────────────
const TYPE_ICONS = { note: FileText, journal: BookOpen, highlight: Book, quote: Quote }
const TYPES      = Object.keys(TYPE_ICONS) as LibraryItemType[]
const FILTERS    = ['all', ...TYPES] as const

// ── Add / Edit form ───────────────────────────────────────────────────────────
const form = reactive({
  type: 'note' as LibraryItemType,
  title: '', content: '', source: '', tags: '', favorite: false,
})

function resetForm() {
  Object.assign(form, { type: 'note', title: '', content: '', source: '', tags: '', favorite: false })
  editingItem.value = null
}

// Only close the form on success: on a failed delete the store has already
// put the item back and the toast says what went wrong.
async function removeItem() {
  if (!editingItem.value) return
  const result = await undo.track(
    'library',
    () => libraryStore.remove(editingItem.value!.id),
    undoId => libraryStore.restore(undoId),
  )
  if (result) { showModal.value = false; resetForm() }
}

function openAdd()  { resetForm(); showModal.value = true }
function openEdit(item: LibraryItem) {
  Object.assign(form, {
    type: item.type, title: item.title ?? '', content: item.content,
    source: item.source ?? '', tags: item.tags.join(', '), favorite: item.favorite,
  })
  editingItem.value = item
  showModal.value = true
}

const saving   = ref(false)
const saveError = ref('')

async function saveItem() {
  if (!form.content.trim()) return
  saving.value   = true
  saveError.value = ''
  const data = {
    type:     form.type,
    title:    form.title.trim()  || undefined,
    content:  form.content.trim(),
    source:   form.source.trim() || undefined,
    tags:     form.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
    favorite: form.favorite,
  }
  try {
    if (editingItem.value) await libraryStore.update(editingItem.value.id, data)
    else await libraryStore.add(data)
    resetForm()
    showModal.value = false
  } catch (e: any) {
    saveError.value = e?.data?.message || e?.message || t('common.try_again')
  } finally {
    saving.value = false
  }
}

function formatDate(str: string) {
  return new Date(str).toLocaleDateString(localeMap[locale.value] ?? 'en-US', { month: 'short', day: 'numeric' })
}

function metaLine(item: LibraryItem) {
  return [
    t(`library.types.${item.type}`),
    item.source,
    formatDate(item.createdAt),
    item.tags.map((tag) => `#${tag}`).join(' '),
  ].filter(Boolean).join(' · ')
}
</script>

<template>
  <LayoutPageShell :title="t('library.title')" :width="680">
    <template #actions>
      <button type="button" class="icon-btn" :aria-label="t('library.add_item')" :title="t('library.add_item')" @click="openAdd">
        <Plus :size="22" />
      </button>
    </template>

    <template #toolbar>
      <div class="relative mt-5">
        <Search :size="18" class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <UiInput v-model="searchQuery" :placeholder="t('library.search')" :aria-label="t('library.search')" class="h-11 rounded-md pl-10 text-base" />
      </div>
      <div class="tab-strip mt-3">
        <button
          v-for="type in FILTERS"
          :key="type"
          type="button"
          :aria-pressed="activeType === type"
          @click="activeType = type"
        >{{ t(`library.types.${type}`) }}</button>
      </div>
    </template>

    <EmptyState v-if="!items.length" :title="searchQuery || activeType !== 'all' ? t('library.no_results') : t('library.empty')">
      <UiButton v-if="!searchQuery && activeType === 'all'" class="h-11" @click="openAdd">{{ t('library.add') }}</UiButton>
    </EmptyState>

    <ul v-else class="rows">
      <li v-for="item in items" :key="item.id" class="flex items-start gap-2">
        <button type="button" class="min-w-0 flex-1 py-3 text-left [overflow-wrap:anywhere]" @click="openEdit(item)">
          <span v-if="item.title" class="block font-semibold">{{ item.title }}</span>
          <span class="line-clamp-3">{{ item.content }}</span>
          <span class="mt-1 block text-xs text-muted-foreground">{{ metaLine(item) }}</span>
        </button>
        <button
          type="button"
          class="icon-btn mt-1"
          :class="{ 'text-foreground': item.favorite }"
          :aria-label="t('library.favorite')"
          :aria-pressed="item.favorite"
          @click="libraryStore.toggleFavorite(item.id)"
        >
          <Star :size="20" :fill="item.favorite ? 'currentColor' : 'none'" />
        </button>
      </li>
    </ul>

    <!-- Add / edit -->
    <UiModal
      :title="editingItem ? t('library.edit_item') : t('library.add_item')"
      :show="showModal"
      @close="showModal = false; resetForm()"
    >
      <div class="space-y-4">
        <div role="group" :aria-label="t('library.type')">
          <p class="mb-2 text-xs text-muted-foreground">{{ t('library.type') }}</p>
          <div class="flex flex-wrap gap-2">
            <button
              v-for="type in TYPES"
              :key="type"
              type="button"
              class="inline-flex min-h-11 items-center gap-2 rounded-md border px-3 transition-colors"
              :class="form.type === type ? 'bg-foreground text-background border-foreground' : 'border-input'"
              :aria-pressed="form.type === type"
              @click="form.type = type"
            >
              <component :is="TYPE_ICONS[type]" :size="16" />
              {{ t(`library.types.${type}`) }}
            </button>
          </div>
        </div>

        <label v-if="form.type !== 'journal'" class="block">
          <span class="mb-1 block text-xs text-muted-foreground">{{ t('library.title_field') }}</span>
          <UiInput v-model="form.title" :placeholder="t('library.title_placeholder')" class="h-11 text-base" />
        </label>

        <label class="block">
          <span class="mb-1 block text-xs text-muted-foreground">
            {{ form.type === 'journal' ? t('library.entry') : form.type === 'quote' ? t('library.quote_text') : t('library.content') }} *
          </span>
          <UiTextarea
            v-model="form.content"
            :placeholder="form.type === 'quote' ? t('library.quote_placeholder') : t('library.write_placeholder')"
            :rows="5"
            class="text-base"
          />
        </label>

        <label v-if="form.type === 'highlight' || form.type === 'quote'" class="block">
          <span class="mb-1 block text-xs text-muted-foreground">{{ t('library.source') }}</span>
          <UiInput v-model="form.source" :placeholder="t('library.source_placeholder')" class="h-11 text-base" />
        </label>

        <label class="block">
          <span class="mb-1 block text-xs text-muted-foreground">{{ t('library.tags') }}</span>
          <UiInput v-model="form.tags" :placeholder="t('library.tags_placeholder')" class="h-11 text-base" />
        </label>

        <label class="flex min-h-11 cursor-pointer items-center gap-3">
          <input v-model="form.favorite" type="checkbox" class="size-5 accent-primary">
          <span>{{ t('library.favorite') }}</span>
        </label>
      </div>

      <template #footer>
        <p v-if="saveError" role="alert" class="mb-2 text-xs text-destructive [overflow-wrap:anywhere]">{{ saveError }}</p>
        <div class="flex items-center gap-2">
          <UiButton
            v-if="editingItem"
            variant="ghost"
            class="h-11 text-base text-destructive hover:bg-destructive/10 hover:text-destructive"
            :disabled="saving"
            @click="removeItem"
          >{{ t('common.delete') }}</UiButton>
          <UiButton class="h-11 flex-1 text-base" :disabled="saving || !form.content.trim()" @click="saveItem">
            <span v-if="saving" class="spinner h-4 w-4" />
            {{ editingItem ? t('library.save_changes') : t('common.add') }}
          </UiButton>
        </div>
      </template>
    </UiModal>
  </LayoutPageShell>
</template>
