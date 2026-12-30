<script setup lang="ts">
import { Plus } from '@lucide/vue'
import { useRoutinesStore } from '~/stores/routines'
import type { Routine } from '~/types'

const store = useRoutinesStore()
const { t } = useI18n()

const showModal = ref(false)
const selected  = ref<Routine | null>(null)

function openNew()            { selected.value = null; showModal.value = true }
function openEdit(r: Routine) { selected.value = r; showModal.value = true }

const active = computed(() => store.items.filter(r => r.active))
const paused = computed(() => store.items.filter(r => !r.active))
</script>

<template>
  <LayoutPageShell
    :title="t('routines.title')"
    :subtitle="active.length ? t('routines.activeCount', { n: active.length }, active.length) : undefined"
  >
    <template v-if="store.items.length" #actions>
      <button class="icon-btn" :aria-label="t('act.newRoutine')" :title="t('act.newRoutine')" @click="openNew">
        <Plus :size="22" />
      </button>
    </template>

    <EmptyState v-if="!store.items.length" :title="t('routines.empty')" :hint="t('routines.empty_hint')">
      <UiButton @click="openNew">{{ t('routines.add') }}</UiButton>
    </EmptyState>

    <TransitionGroup v-if="active.length" name="list" tag="ul" class="rows">
      <RoutineRow v-for="r in active" :key="r.id" :routine="r" @edit="openEdit(r)" @toggle="store.toggleActive(r.id)" />
    </TransitionGroup>

    <section v-if="paused.length" class="pt-7">
      <h2 class="section-title pb-1">{{ t('routines.paused') }}</h2>
      <TransitionGroup name="list" tag="ul" class="rows">
        <RoutineRow v-for="r in paused" :key="r.id" :routine="r" @edit="openEdit(r)" @toggle="store.toggleActive(r.id)" />
      </TransitionGroup>
    </section>

    <ModalsRoutineModal :show="showModal" :routine="selected" @close="showModal = false" @saved="showModal = false" />
  </LayoutPageShell>
</template>
