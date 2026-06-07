<script setup lang="ts">
import { Edit, Plus, Flame } from '@lucide/vue'
import { useRoutinesStore } from '~/stores/routines'
import type { Routine } from '~/types'
import { ALL_DAYS, DAY_LABELS } from '~/types'

const store     = useRoutinesStore()
const { t }     = useI18n()
const showModal = ref(false)
const selected  = ref<Routine | null>(null)

function openNew()         { selected.value = null; showModal.value = true }
function openEdit(r: Routine) { selected.value = r; showModal.value = true }

const categories = computed(() => {
  const cats = new Set(store.items.map((r) => r.category).filter(Boolean))
  return ['All', ...cats]
})

const filter   = ref('All')
const filtered = computed(() =>
  filter.value === 'All' ? store.items : store.items.filter((r) => r.category === filter.value),
)
</script>

<template>
  <div class="pb-nav">
    <!-- Header -->
    <div class="sticky top-0 z-30 bg-background/90 backdrop-blur border-b border-border px-4 pt-safe pb-4">
      <div class="flex items-center justify-between mb-3">
        <h1 class="text-xl font-semibold">{{ t('routines.title') }}</h1>
        <UiButton size="sm" @click="openNew">
          <Plus :size="14" /> {{ t('common.new') }}
        </UiButton>
      </div>

      <!-- Category filter -->
      <div v-if="categories.length > 2" class="flex gap-2 overflow-x-auto pb-0.5 scrollbar-none">
        <button
          v-for="cat in categories"
          :key="cat"
          class="px-3 py-1 rounded-full text-xs font-medium flex-shrink-0 transition-colors"
          :class="filter === cat ? 'bg-primary text-white' : 'bg-secondary text-secondary-foreground'"
          @click="filter = cat"
        >{{ cat }}</button>
      </div>
    </div>

    <div class="px-4 py-5">
      <!-- Empty state -->
      <div v-if="!store.items.length" class="text-center py-12">
        <p class="text-4xl mb-3">🔄</p>
        <p class="font-semibold mb-1">{{ t('routines.empty') }}</p>
        <p class="text-sm text-muted-foreground mb-4">{{ t('routines.empty_hint') }}</p>
        <UiButton @click="openNew">{{ t('routines.add') }}</UiButton>
      </div>

      <!-- Routine cards -->
      <div class="space-y-3">
        <div
          v-for="r in filtered"
          :key="r.id"
          class="rounded-xl border bg-card p-4"
          :class="!r.active ? 'opacity-60' : ''"
        >
          <div class="flex items-start justify-between gap-3 mb-3">
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-2">
                <p class="font-medium truncate">{{ r.title }}</p>
                <!-- Streak badge -->
                <div v-if="store.streakFor(r.id) >= 2" class="flex items-center gap-0.5 flex-shrink-0">
                  <Flame :size="13" class="text-orange-500" />
                  <span class="text-xs font-semibold text-orange-600">{{ store.streakFor(r.id) }}</span>
                </div>
              </div>
              <p class="text-xs text-muted-foreground mt-0.5">
                {{ r.category }}<span v-if="r.preferredTime"> · {{ r.preferredTime }}</span>
              </p>
              <p v-if="store.longestStreakFor(r.id) > 0" class="text-xs text-muted-foreground">
                {{ t('routines.best_streak', { n: store.longestStreakFor(r.id) }) }}
              </p>
            </div>

            <div class="flex items-center gap-2 flex-shrink-0">
              <UiButton size="icon-sm" variant="ghost" @click="openEdit(r)">
                <Edit :size="14" />
              </UiButton>
              <UiSwitch :checked="r.active" @update:checked="store.toggleActive(r.id)" />
            </div>
          </div>

          <!-- Day pills -->
          <div class="flex gap-1">
            <span
              v-for="day in ALL_DAYS"
              :key="day"
              class="flex-1 text-center py-1 rounded-md text-xs font-semibold transition-colors"
              :class="r.repeatDays.includes(day)
                ? 'bg-primary/10 text-primary'
                : 'bg-secondary text-muted-foreground'"
            >{{ DAY_LABELS[day] }}</span>
          </div>
        </div>
      </div>
    </div>

    <ModalsRoutineModal
      :show="showModal"
      :routine="selected"
      @close="showModal = false"
      @saved="showModal = false"
    />
  </div>
</template>
