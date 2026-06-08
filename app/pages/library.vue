<script setup lang="ts">
import { Search, Plus, Star, BookOpen, FileText, Book, Quote, X } from '@lucide/vue'
import { useLibraryStore } from '~/stores/library'
import type { LibraryItem, LibraryItemType } from '~/types'

const libraryStore = useLibraryStore()
const { t, locale } = useI18n()
const localeMap: Record<string, string> = { en: 'en-US', ru: 'ru-RU' }

const searchQuery  = ref('')
const activeType   = ref<LibraryItemType | 'all'>('all')
const showAddSheet = ref(false)
const editingItem  = ref<LibraryItem | null>(null)

// ── Filtered items ─────────────────────────────────────────────────────────────
const items = computed(() => {
  let list = searchQuery.value
    ? libraryStore.search(searchQuery.value)
    : libraryStore.items

  if (activeType.value !== 'all') {
    list = list.filter((i) => i.type === activeType.value)
  }

  return list
})

// ── Type icons & labels ────────────────────────────────────────────────────────
const typeConfig = computed(() => ({
  note:      { icon: FileText, label: t('library.types.note'),      badge: 'info'    },
  journal:   { icon: BookOpen, label: t('library.types.journal'),   badge: 'purple'  },
  highlight: { icon: Book,     label: t('library.types.highlight'), badge: 'warning' },
  quote:     { icon: Quote,    label: t('library.types.quote'),     badge: 'success' },
}))

// ── Add / edit form ────────────────────────────────────────────────────────────
const form = reactive({
  type:     'note'       as LibraryItemType,
  title:    '',
  content:  '',
  source:   '',
  tags:     '',
  favorite: false,
})

function resetForm() {
  Object.assign(form, { type: 'note', title: '', content: '', source: '', tags: '', favorite: false })
  editingItem.value = null
}

function openAdd() { resetForm(); showAddSheet.value = true }
function openEdit(item: LibraryItem) {
  Object.assign(form, {
    type:     item.type,
    title:    item.title ?? '',
    content:  item.content,
    source:   item.source ?? '',
    tags:     item.tags.join(', '),
    favorite: item.favorite,
  })
  editingItem.value = item
  showAddSheet.value = true
}

function saveItem() {
  if (!form.content.trim()) return
  const data = {
    type:     form.type,
    title:    form.title.trim() || undefined,
    content:  form.content.trim(),
    source:   form.source.trim() || undefined,
    tags:     form.tags.split(',').map((t) => t.trim()).filter(Boolean),
    favorite: form.favorite,
  }
  if (editingItem.value) {
    libraryStore.update(editingItem.value.id, data)
  } else {
    libraryStore.add(data)
  }
  resetForm()
  showAddSheet.value = false
}

function formatDate(str: string) {
  return new Date(str).toLocaleDateString(localeMap[locale.value] ?? 'en-US', { month: 'short', day: 'numeric' })
}
</script>

<template>
  <div class="pb-nav">
    <!-- Header -->
    <div class="sticky top-0 z-30 bg-background/90 backdrop-blur border-b border-border px-4 pt-safe pb-3">
      <div class="flex items-center justify-between mb-3">
        <h1 class="text-xl font-semibold">{{ t('library.title') }}</h1>
        <UiButton size="icon-sm" variant="ghost" @click="openAdd">
          <Plus :size="18" />
        </UiButton>
      </div>
      <div class="relative mb-3">
        <Search :size="15" class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <UiInput v-model="searchQuery" :placeholder="t('library.search')" class="pl-9 h-9" />
      </div>
      <!-- Type filter pills -->
      <div class="flex gap-2 overflow-x-auto pb-0.5 scrollbar-none">
        <button
          class="px-3 py-1 rounded-full text-xs font-medium flex-shrink-0 transition-colors"
          :class="activeType === 'all' ? 'bg-primary text-white' : 'bg-secondary text-secondary-foreground'"
          @click="activeType = 'all'"
        >{{ t('library.types.all') }}</button>
        <button
          v-for="[type, cfg] in Object.entries(typeConfig)"
          :key="type"
          class="px-3 py-1 rounded-full text-xs font-medium flex-shrink-0 transition-colors"
          :class="activeType === type ? 'bg-primary text-white' : 'bg-secondary text-secondary-foreground'"
          @click="activeType = type as LibraryItemType"
        >{{ cfg.label }}</button>
      </div>
    </div>

    <div class="px-4 py-5">
      <!-- Empty state -->
      <div v-if="!items.length" class="text-center py-14">
        <BookOpen :size="36" class="text-muted-foreground mx-auto mb-3" />
        <p class="text-sm text-muted-foreground mb-4">
          {{ searchQuery ? t('library.no_results') : t('library.empty') }}
        </p>
        <UiButton size="sm" variant="outline" @click="openAdd">{{ t('library.add') }}</UiButton>
      </div>

      <!-- Items list -->
      <div class="space-y-3">
        <div
          v-for="item in items"
          :key="item.id"
          class="rounded-xl border bg-card p-4 cursor-pointer active:bg-muted"
          @click="openEdit(item)"
        >
          <div class="flex items-start justify-between gap-2 mb-2">
            <div class="flex items-center gap-2">
              <UiBadge :variant="typeConfig[item.type]?.badge as any">
                <component :is="typeConfig[item.type]?.icon" :size="10" class="mr-1" />
                {{ typeConfig[item.type]?.label }}
              </UiBadge>
              <span v-if="item.source" class="text-xs text-muted-foreground truncate max-w-[120px]">
                {{ item.source }}
              </span>
            </div>
            <div class="flex items-center gap-1.5 flex-shrink-0">
              <button @click.stop="libraryStore.toggleFavorite(item.id)">
                <Star
                  :size="14"
                  :fill="item.favorite ? '#f59e0b' : 'none'"
                  :stroke="item.favorite ? '#f59e0b' : 'currentColor'"
                  class="text-muted-foreground"
                />
              </button>
              <span class="text-xs text-muted-foreground">{{ formatDate(item.createdAt) }}</span>
            </div>
          </div>

          <p v-if="item.title" class="text-sm font-semibold mb-1">{{ item.title }}</p>
          <p class="text-sm text-foreground line-clamp-3 leading-relaxed">{{ item.content }}</p>

          <div v-if="item.tags.length" class="flex flex-wrap gap-1 mt-2">
            <span
              v-for="tag in item.tags"
              :key="tag"
              class="px-2 py-0.5 rounded-full bg-secondary text-xs text-secondary-foreground"
            >#{{ tag }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Add/Edit sheet -->
    <UiSheet :open="showAddSheet" @update:open="v => { showAddSheet = v; if (!v) resetForm() }">
      <UiSheetContent side="bottom" class="max-h-[85vh] overflow-y-auto">
        <UiSheetHeader>
          <UiSheetTitle>{{ editingItem ? t('library.edit_item') : t('library.add_item') }}</UiSheetTitle>
        </UiSheetHeader>
        <div class="space-y-3 mt-4">
          <div>
            <label class="text-xs font-medium text-muted-foreground">{{ t('library.type') }}</label>
            <div class="flex gap-2 mt-1">
              <button
                v-for="[type, cfg] in Object.entries(typeConfig)"
                :key="type"
                class="flex-1 px-2 py-1.5 rounded-lg border text-xs font-medium transition-colors"
                :class="form.type === type ? 'bg-primary text-white border-primary' : 'bg-card border-border text-foreground'"
                @click="form.type = type as LibraryItemType"
              >{{ cfg.label }}</button>
            </div>
          </div>

          <div v-if="form.type !== 'journal'">
            <label class="text-xs font-medium text-muted-foreground">{{ t('library.title_field') }}</label>
            <UiInput v-model="form.title" :placeholder="t('library.title_placeholder')" class="mt-1" />
          </div>

          <div>
            <label class="text-xs font-medium text-muted-foreground">
              {{ form.type === 'journal' ? t('library.entry') : form.type === 'quote' ? t('library.quote_text') : t('library.content') }} *
            </label>
            <UiTextarea v-model="form.content" :placeholder="form.type === 'quote' ? t('library.quote_placeholder') : t('library.write_placeholder')" :rows="5" class="mt-1" />
          </div>

          <div v-if="form.type === 'highlight' || form.type === 'quote'">
            <label class="text-xs font-medium text-muted-foreground">{{ t('library.source') }}</label>
            <UiInput v-model="form.source" :placeholder="t('library.source_placeholder')" class="mt-1" />
          </div>

          <div>
            <label class="text-xs font-medium text-muted-foreground">{{ t('library.tags') }}</label>
            <UiInput v-model="form.tags" :placeholder="t('library.tags_placeholder')" class="mt-1" />
          </div>

          <label class="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" v-model="form.favorite" class="rounded" />
            <span class="text-sm">{{ t('library.favorite') }}</span>
          </label>
        </div>
        <UiSheetFooter class="mt-4 flex gap-2">
          <UiButton variant="outline" class="flex-1" @click="showAddSheet = false; resetForm()">{{ t('common.cancel') }}</UiButton>
          <UiButton class="flex-1" :disabled="!form.content.trim()" @click="saveItem">
            {{ editingItem ? t('library.save_changes') : t('common.add') }}
          </UiButton>
        </UiSheetFooter>
      </UiSheetContent>
    </UiSheet>
  </div>
</template>
