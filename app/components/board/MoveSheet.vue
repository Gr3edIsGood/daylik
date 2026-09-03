<script setup lang="ts">
import { Sparkles, ArrowRight, Clock, Inbox, Check, X, Pencil } from '@lucide/vue'
import { useTasksStore } from '~/stores/tasks'
import type { Task, TaskStatus } from '~/types'

const props = withDefaults(defineProps<{ task: Task | null; canEdit?: boolean }>(), {
  canEdit: true,
})
const emit  = defineEmits<{ close: []; openTask: [task: Task] }>()

const { t }  = useI18n()
const tasks  = useTasksStore()

// Keep the last opened task around so the closing transition still has content
// to render after the parent has already cleared its selection.
const shown = ref<Task | null>(null)
watch(() => props.task, (task) => { if (task) shown.value = task }, { immediate: true })

const actions = computed(() => {
  const all = [
    { status: 'in_progress' as TaskStatus, icon: Sparkles,   label: t('board.act.take_now'), tone: 'var(--st-prog-fg)' },
    { status: 'todo'        as TaskStatus, icon: ArrowRight, label: t('board.act.to_next'),  tone: 'var(--st-todo-fg)' },
    { status: 'blocked'     as TaskStatus, icon: Clock,      label: t('board.act.waiting'),  tone: 'var(--st-block-fg)' },
    { status: 'backlog'     as TaskStatus, icon: Inbox,      label: t('board.act.someday'),  tone: 'var(--st-backlog-fg)' },
    { status: 'done'        as TaskStatus, icon: Check,      label: t('board.act.finish'),   tone: 'var(--st-done-fg)' },
    { status: 'skipped'     as TaskStatus, icon: X,          label: t('board.act.let_go'),   tone: 'var(--st-skip-fg)' },
  ]
  return all.filter(a => a.status !== shown.value?.status)
})

const hint = computed(() => shown.value
  ? t('board.move.hint', { where: t(`board.hs.${shown.value.status}`) })
  : '')

async function move(status: TaskStatus) {
  if (!props.canEdit) return
  const task = shown.value
  if (!task) return
  emit('close')
  // Recurrence spawning lives in the store — never write `status` directly.
  await tasks.updateStatus(task.id, status)
}

function openDetails() {
  const task = shown.value
  if (!task) return
  emit('close')
  // Both sheets are UiModal, and UiModal releases the body-scroll lock when it
  // closes. Opening the task editor in the same tick would let that release run
  // last and unlock the page underneath it — so let the close settle first.
  nextTick(() => emit('openTask', task))
}
</script>

<template>
  <UiModal :show="!!props.task && props.canEdit" :title="shown?.title ?? t('board.move.title')" @close="emit('close')">
    <div class="text-[13px] text-muted-foreground -mt-1 mb-3.5">{{ hint }}</div>

    <div class="flex flex-col gap-2 pb-2">
      <button
        v-for="a in actions"
        :key="a.status"
        class="ms-row"
        @click="move(a.status)"
      >
        <span
          class="w-7 h-7 rounded-[9px] flex-none grid place-items-center"
          :style="{ color: a.tone, background: `color-mix(in oklab, ${a.tone} 14%, var(--card))` }"
        >
          <component :is="a.icon" :size="16" :stroke-width="2.4" />
        </span>
        <span class="text-[15px] font-semibold flex-1 text-left">{{ a.label }}</span>
      </button>

      <button class="ms-row ms-row--plain" @click="openDetails">
        <span class="w-7 h-7 flex-none grid place-items-center">
          <Pencil :size="16" />
        </span>
        <span class="text-[15px] font-semibold text-left">{{ t('board.move.details') }}</span>
      </button>
    </div>
  </UiModal>
</template>

<style scoped>
.ms-row {
  display: flex; align-items: center; gap: 12px;
  padding: 13px 14px; border-radius: 13px;
  background: var(--secondary);
  border: 1px solid var(--border);
  transition: border-color .15s;
}
.ms-row:hover { border-color: var(--input); }

.ms-row--plain {
  background: transparent; border-color: transparent;
  color: var(--muted-foreground);
}
.ms-row--plain:hover { background: var(--secondary); border-color: transparent; }
</style>
