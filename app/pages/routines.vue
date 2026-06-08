<script setup lang="ts">
import { Plus } from '@lucide/vue'
import { useRoutinesStore } from '~/stores/routines'
import type { Routine } from '~/types'
import { ALL_DAYS, DAY_LABELS } from '~/types'

const store  = useRoutinesStore()
const { t }  = useI18n()

const showModal = ref(false)
const selected  = ref<Routine | null>(null)

function openNew()              { selected.value = null; showModal.value = true }
function openEdit(r: Routine)   { selected.value = r; showModal.value = true }

const active = computed(() => store.items.filter(r => r.active))
const paused = computed(() => store.items.filter(r => !r.active))
</script>

<template>
  <div class="pb-nav">
    <!-- Header -->
    <div
      class="sticky top-0 z-30 px-[18px] flex items-center gap-3"
      style="padding-top: calc(8px + env(safe-area-inset-top)); padding-bottom: 16px;
             background: color-mix(in oklab, var(--background) 92%, transparent);
             backdrop-filter: blur(12px);"
    >
      <div class="flex-1">
        <div class="text-[12.5px] font-semibold text-primary tracking-[0.02em] mb-0.5">
          {{ t('routines.activeCount', { n: active.length }, `${active.length} active`) }}
        </div>
        <h1 class="text-[26px] font-extrabold tracking-tight leading-none" style="letter-spacing: -0.02em">
          {{ t('routines.title') }}
        </h1>
      </div>
      <button
        class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border"
        @click="openNew"
      >
        <Plus :size="18" />
      </button>
    </div>

    <div class="px-[18px]">
      <!-- Empty state -->
      <div v-if="!store.items.length" class="text-center py-14 animate-[fade-in_.4s_both]">
        <p class="text-5xl mb-3">🔁</p>
        <p class="font-bold text-base mb-1">{{ t('routines.empty') }}</p>
        <p class="text-sm text-muted-foreground mb-5 max-w-[260px] mx-auto leading-relaxed">{{ t('routines.empty_hint') }}</p>
        <UiButton @click="openNew"><Plus :size="16" class="mr-1" />{{ t('routines.add') }}</UiButton>
      </div>

      <!-- Active routines -->
      <div v-if="active.length" class="flex flex-col gap-[9px]">
        <RoutineRow
          v-for="r in active"
          :key="r.id"
          :routine="r"
          @click="openEdit(r)"
          @toggle="store.toggleActive(r.id)"
        />
      </div>

      <!-- Paused routines -->
      <template v-if="paused.length">
        <UiSectionHeader :count="paused.length" class="mt-[22px] mb-[11px]">
          Paused
        </UiSectionHeader>
        <div class="flex flex-col gap-[9px]">
          <RoutineRow
            v-for="r in paused"
            :key="r.id"
            :routine="r"
            @click="openEdit(r)"
            @toggle="store.toggleActive(r.id)"
          />
        </div>
      </template>
    </div>

    <div class="h-6" />

    <ModalsRoutineModal
      :show="showModal"
      :routine="selected"
      @close="showModal = false"
      @saved="showModal = false"
    />
  </div>
</template>
