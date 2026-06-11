<script setup lang="ts">
import { Search, Plus, Star, BookOpen, FileText, Book, Quote } from '@lucide/vue'
import { useLibraryStore } from '~/stores/library'
import type { LibraryItem, LibraryItemType } from '~/types'

const libraryStore = useLibraryStore()
const { t, locale } = useI18n()
const isDesktop     = useIsDesktop()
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

// ── Type config ───────────────────────────────────────────────────────────────
const typeConfig = computed(() => ({
  note:      { icon: FileText, label: t('library.types.note'),      color: 'var(--primary)' },
  journal:   { icon: BookOpen, label: t('library.types.journal'),   color: '#a855f7' },
  highlight: { icon: Book,     label: t('library.types.highlight'), color: '#f59e0b' },
  quote:     { icon: Quote,    label: t('library.types.quote'),     color: '#22c55e' },
}))

const TYPE_KEYS = ['all', 'note', 'journal', 'highlight', 'quote'] as const

// ── Add / Edit form ───────────────────────────────────────────────────────────
const form = reactive({
  type: 'note' as LibraryItemType,
  title: '', content: '', source: '', tags: '', favorite: false,
})

function resetForm() {
  Object.assign(form, { type: 'note', title: '', content: '', source: '', tags: '', favorite: false })
  editingItem.value = null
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

function typeLabel(type: LibraryItemType | 'all') {
  if (type === 'all') return t('library.types.all')
  return typeConfig.value[type]?.label ?? type
}
</script>

<template>

  <!-- ═══════════════════════════════════════════════════════
       DESKTOP
       ═══════════════════════════════════════════════════════ -->
  <template v-if="isDesktop">
    <div class="d-screen-wrap">

      <!-- Header -->
      <div class="d-screen-header">
        <div class="d-screen-header-inner" style="max-width:1060px">
          <div style="flex:1;min-width:0">
            <div class="d-subtitle">{{ items.length }} {{ t('library.title').toLowerCase() }}</div>
            <h1 class="d-title">{{ t('library.title') }}</h1>
          </div>
          <button class="d-btn-primary" @click="openAdd">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>
            {{ t('library.add_item') }}
          </button>
        </div>
      </div>

      <!-- Body -->
      <div class="d-screen-body">
        <div style="max-width:1060px;margin:0 auto;width:100%">

          <!-- Search + type filter row -->
          <div style="display:flex;gap:12px;align-items:center;margin-bottom:22px">
            <div style="position:relative;flex:1">
              <svg style="position:absolute;left:14px;top:50%;transform:translateY(-50%);color:var(--muted-foreground)" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
              <input
                v-model="searchQuery"
                :placeholder="t('library.search')"
                style="width:100%;height:42px;padding-left:42px;padding-right:16px;border-radius:13px;border:1px solid var(--input);background:var(--card);font-size:14px;outline:none;color:var(--foreground)"
                class="focus-ring"
              />
            </div>
            <!-- Type pills -->
            <div style="display:flex;gap:6px;flex-shrink:0">
              <button
                v-for="type in TYPE_KEYS"
                :key="type"
                class="d-type-pill"
                :class="activeType === type ? 'd-type-pill--active' : ''"
                @click="activeType = type"
              >{{ typeLabel(type) }}</button>
            </div>
          </div>

          <!-- Empty state -->
          <div v-if="!items.length" style="text-align:center;padding:60px 0">
            <p style="font-size:44px;margin-bottom:12px">📚</p>
            <p style="font-weight:700;font-size:16px;margin-bottom:6px">{{ searchQuery || activeType !== 'all' ? t('library.no_results') : t('library.empty') }}</p>
            <button v-if="!searchQuery && activeType === 'all'" class="d-btn-primary" style="margin:16px auto 0" @click="openAdd">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>
              {{ t('library.add') }}
            </button>
          </div>

          <!-- Card masonry grid -->
          <div style="columns:2;column-gap:12px" class="d-masonry">
            <div
              v-for="item in items"
              :key="item.id"
              class="d-lib-card"
              @click="openEdit(item)"
            >
              <!-- Top row: type badge + star + date -->
              <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
                <span class="d-type-badge" :style="`--tc:${typeConfig[item.type]?.color}`">
                  <component :is="typeConfig[item.type]?.icon" style="width:10px;height:10px;flex-shrink:0" />
                  {{ typeConfig[item.type]?.label }}
                </span>
                <span v-if="item.source" style="font-size:11px;color:var(--muted-foreground);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100px">{{ item.source }}</span>
                <div style="flex:1" />
                <button @click.stop="libraryStore.toggleFavorite(item.id)" style="flex-shrink:0">
                  <Star
                    style="width:14px;height:14px"
                    :fill="item.favorite ? '#f59e0b' : 'none'"
                    :stroke="item.favorite ? '#f59e0b' : 'var(--muted-foreground)'"
                  />
                </button>
                <span style="font-size:11px;color:var(--muted-foreground);flex-shrink:0">{{ formatDate(item.createdAt) }}</span>
              </div>

              <p v-if="item.title" style="font-size:14px;font-weight:600;margin-bottom:5px">{{ item.title }}</p>
              <p style="font-size:13.5px;line-height:1.55;color:var(--foreground);display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden">{{ item.content }}</p>

              <div v-if="item.tags.length" style="display:flex;flex-wrap:wrap;gap:4px;margin-top:10px">
                <span
                  v-for="tag in item.tags"
                  :key="tag"
                  style="padding:2px 8px;border-radius:99px;background:var(--secondary);font-size:11px;color:var(--secondary-foreground)"
                >#{{ tag }}</span>
              </div>
            </div>
          </div>

        </div>
      </div>
    </div>
  </template>

  <!-- ═══════════════════════════════════════════════════════
       MOBILE
       ═══════════════════════════════════════════════════════ -->
  <template v-else>
    <div class="pb-nav">

      <!-- Sticky header -->
      <div
        class="sticky top-0 z-30 px-[18px]"
        style="padding-top:calc(8px + env(safe-area-inset-top));padding-bottom:14px;
               background:color-mix(in oklab,var(--background) 92%,transparent);
               backdrop-filter:blur(12px)"
      >
        <div class="flex items-center gap-3 mb-3">
          <div class="flex-1">
            <div class="text-[12.5px] font-semibold text-primary tracking-[.02em] mb-0.5">
              {{ items.length }} {{ t('library.title').toLowerCase() }}
            </div>
            <h1 class="text-[26px] font-extrabold tracking-tight leading-none" style="letter-spacing:-.02em">
              {{ t('library.title') }}
            </h1>
          </div>
          <button class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border" @click="openAdd">
            <Plus :size="18" />
          </button>
        </div>
        <!-- Search -->
        <div class="relative mb-3">
          <Search :size="15" class="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <UiInput v-model="searchQuery" :placeholder="t('library.search')" class="pl-9 h-9 rounded-[13px] bg-card" />
        </div>
        <!-- Type filter pills -->
        <div class="flex gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
          <button
            v-for="type in TYPE_KEYS"
            :key="type"
            class="shrink-0 h-7 px-3 rounded-full text-xs font-semibold transition-colors"
            :class="activeType === type
              ? 'bg-primary text-primary-foreground'
              : 'bg-secondary text-secondary-foreground hover:bg-muted'"
            @click="activeType = type"
          >{{ typeLabel(type) }}</button>
        </div>
      </div>

      <div class="px-[18px] pt-3">

        <!-- Empty state -->
        <div v-if="!items.length" class="text-center py-14">
          <BookOpen :size="36" class="text-muted-foreground mx-auto mb-3" />
          <p class="text-sm text-muted-foreground mb-4">
            {{ searchQuery || activeType !== 'all' ? t('library.no_results') : t('library.empty') }}
          </p>
          <UiButton v-if="!searchQuery && activeType === 'all'" size="sm" variant="outline" @click="openAdd">{{ t('library.add') }}</UiButton>
        </div>

        <!-- Items list -->
        <div class="flex flex-col gap-[9px]">
          <div
            v-for="(item, i) in items"
            :key="item.id"
            class="bg-card rounded-[20px] border border-border p-4 cursor-pointer active:bg-muted"
            :style="`box-shadow: var(--shadow-card); animation: pop-in .35s ${i * 0.04}s both`"
            @click="openEdit(item)"
          >
            <div class="flex items-center gap-2 mb-2">
              <span
                class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold"
                :style="`background:color-mix(in oklab,${typeConfig[item.type]?.color} 15%,transparent);color:${typeConfig[item.type]?.color}`"
              >
                <component :is="typeConfig[item.type]?.icon" :size="10" />
                {{ typeConfig[item.type]?.label }}
              </span>
              <span v-if="item.source" class="text-xs text-muted-foreground truncate max-w-[100px]">{{ item.source }}</span>
              <div class="flex-1" />
              <button @click.stop="libraryStore.toggleFavorite(item.id)">
                <Star :size="14" :fill="item.favorite ? '#f59e0b' : 'none'" :stroke="item.favorite ? '#f59e0b' : 'currentColor'" class="text-muted-foreground" />
              </button>
              <span class="text-xs text-muted-foreground">{{ formatDate(item.createdAt) }}</span>
            </div>
            <p v-if="item.title" class="text-sm font-semibold mb-1">{{ item.title }}</p>
            <p class="text-sm text-foreground line-clamp-3 leading-relaxed">{{ item.content }}</p>
            <div v-if="item.tags.length" class="flex flex-wrap gap-1 mt-2">
              <span v-for="tag in item.tags" :key="tag" class="px-2 py-0.5 rounded-full bg-secondary text-xs text-secondary-foreground">#{{ tag }}</span>
            </div>
          </div>
        </div>

        <div class="h-6" />
      </div>
    </div>
  </template>

  <!-- ═══ Add / Edit modal ════════════════════════════════════════════════════ -->
  <UiModal
    :title="editingItem ? t('library.edit_item') : t('library.add_item')"
    :show="showModal"
    @close="showModal = false; resetForm()"
  >
    <div class="space-y-4">

      <!-- Type chips -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-2 block">{{ t('library.type') }}</label>
        <div class="flex gap-1.5 flex-wrap">
          <button
            v-for="[type, cfg] in Object.entries(typeConfig)"
            :key="type"
            class="inline-flex items-center gap-1.5 h-8 rounded-full px-3 text-xs font-semibold border transition-colors"
            :class="form.type === type
              ? 'bg-primary text-primary-foreground border-primary'
              : 'bg-secondary text-secondary-foreground border-transparent hover:bg-muted'"
            @click="form.type = type as LibraryItemType"
          >
            <component :is="cfg.icon" :size="11" />
            {{ cfg.label }}
          </button>
        </div>
      </div>

      <div v-if="form.type !== 'journal'">
        <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('library.title_field') }}</label>
        <UiInput v-model="form.title" :placeholder="t('library.title_placeholder')" />
      </div>

      <div>
        <label class="text-xs font-medium text-muted-foreground mb-1 block">
          {{ form.type === 'journal' ? t('library.entry') : form.type === 'quote' ? t('library.quote_text') : t('library.content') }} *
        </label>
        <UiTextarea
          v-model="form.content"
          :placeholder="form.type === 'quote' ? t('library.quote_placeholder') : t('library.write_placeholder')"
          :rows="5"
        />
      </div>

      <div v-if="form.type === 'highlight' || form.type === 'quote'">
        <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('library.source') }}</label>
        <UiInput v-model="form.source" :placeholder="t('library.source_placeholder')" />
      </div>

      <div>
        <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('library.tags') }}</label>
        <UiInput v-model="form.tags" :placeholder="t('library.tags_placeholder')" />
      </div>

      <label class="flex items-center gap-2 cursor-pointer">
        <input v-model="form.favorite" type="checkbox" class="w-4 h-4 rounded accent-primary" />
        <span class="text-sm">{{ t('library.favorite') }}</span>
      </label>
    </div>

    <template #footer>
      <p v-if="saveError" class="text-xs text-destructive mb-2">{{ saveError }}</p>
      <div class="flex items-center gap-2">
        <UiButton
          v-if="editingItem"
          variant="ghost"
          size="sm"
          class="text-destructive hover:text-destructive hover:bg-destructive/10"
          :disabled="saving"
          @click="libraryStore.remove(editingItem.id); showModal = false; resetForm()"
        >{{ t('common.delete') }}</UiButton>
        <UiButton class="flex-1 h-10" :disabled="saving || !form.content.trim()" @click="saveItem">
          <span v-if="saving" class="spinner w-4 h-4 mr-1" />
          {{ editingItem ? t('library.save_changes') : t('common.add') }}
        </UiButton>
      </div>
    </template>
  </UiModal>

</template>

<style scoped>
.d-screen-wrap { display:flex;flex-direction:column;height:100%;overflow:hidden }
.d-screen-header { padding:26px 38px 0;flex-shrink:0 }
.d-screen-header-inner { margin:0 auto;width:100%;display:flex;align-items:flex-end;gap:16px }
.d-subtitle { font-size:13px;font-weight:600;color:var(--primary);letter-spacing:.02em;margin-bottom:4px }
.d-title { margin:0;font-size:30px;font-weight:800;letter-spacing:-.025em;line-height:1.05 }
.d-screen-body { flex:1;min-height:0;overflow-y:auto;padding:22px 38px 44px }
.d-btn-primary {
  display:flex;align-items:center;gap:10px;padding:12px 18px;border-radius:13px;
  background:var(--primary);color:var(--primary-foreground);
  font-size:15px;font-weight:600;white-space:nowrap;flex-shrink:0;transition:opacity .15s
}
.d-btn-primary:hover { opacity:.88 }
.d-type-pill {
  padding:7px 14px;border-radius:99px;font-size:13px;font-weight:600;
  background:var(--secondary);color:var(--secondary-foreground);
  border:1px solid var(--border);transition:background .15s,color .15s;white-space:nowrap
}
.d-type-pill--active { background:var(--primary);color:var(--primary-foreground);border-color:var(--primary) }
.d-lib-card {
  break-inside:avoid;margin-bottom:12px;
  background:var(--card);border:1px solid var(--border);
  border-radius:var(--radius-card,20px);box-shadow:var(--shadow-card);
  padding:16px 18px;cursor:pointer;transition:border-color .15s
}
.d-lib-card:hover { border-color:var(--input) }
.d-type-badge {
  display:inline-flex;align-items:center;gap:5px;
  padding:3px 9px;border-radius:99px;font-size:11px;font-weight:600;flex-shrink:0;
  background:color-mix(in oklab,var(--tc) 15%,transparent);
  color:var(--tc)
}
.focus-ring:focus { outline:2px solid var(--primary);outline-offset:1px }
</style>
