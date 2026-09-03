<script setup lang="ts">
import { ListChecks, Footprints, Columns3 } from '@lucide/vue'

type ProjectView = 'flow' | 'path' | 'board'

const props = withDefaults(defineProps<{
  modelValue: ProjectView
  /** Hides the labels — used where header space is tight (mobile). */
  compact?: boolean
}>(), { compact: false })

const emit = defineEmits<{ 'update:modelValue': [view: ProjectView] }>()

const { t } = useI18n()

// Computed, not a module constant — labels must follow a locale switch.
const items = computed(() => [
  { id: 'flow'  as ProjectView, label: t('board.view.flow'),  icon: ListChecks },
  { id: 'path'  as ProjectView, label: t('board.view.path'),  icon: Footprints },
  { id: 'board' as ProjectView, label: t('board.view.board'), icon: Columns3 },
])
</script>

<template>
  <div class="vs-wrap">
    <button
      v-for="it in items"
      :key="it.id"
      class="vs-btn"
      :class="props.modelValue === it.id ? 'vs-btn--on' : ''"
      :style="props.compact ? 'padding: 6px 10px;' : 'padding: 7px 12px;'"
      :title="it.label"
      :aria-pressed="props.modelValue === it.id"
      @click="emit('update:modelValue', it.id)"
    >
      <component :is="it.icon" :size="15" :stroke-width="props.modelValue === it.id ? 2.4 : 2" />
      <template v-if="!props.compact">{{ it.label }}</template>
    </button>
  </div>
</template>

<style scoped>
.vs-wrap {
  display: flex; gap: 3px; padding: 3px; flex: none;
  background: var(--secondary);
  border: 1px solid var(--border);
  border-radius: 12px;
}

.vs-btn {
  display: inline-flex; align-items: center; gap: 6px;
  border-radius: 9px;
  font-size: 12.5px; font-weight: 600;
  color: var(--muted-foreground); background: transparent;
  white-space: nowrap;
  transition: background .18s, color .18s, box-shadow .18s;
}
.vs-btn:hover { color: var(--foreground); }

.vs-btn--on {
  background: var(--card);
  color: var(--foreground);
  box-shadow: var(--shadow-card);
}
</style>
