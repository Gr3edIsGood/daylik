<script setup lang="ts">
import { Play, ArrowRight, Clock, Inbox, Check, X, Pencil } from '@lucide/vue'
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
    { status: 'in_progress' as TaskStatus, icon: Play,       label: t('board.act.take_now') },
    { status: 'todo'        as TaskStatus, icon: ArrowRight, label: t('board.act.to_next') },
    { status: 'blocked'     as TaskStatus, icon: Clock,      label: t('board.act.waiting') },
    { status: 'backlog'     as TaskStatus, icon: Inbox,      label: t('board.act.someday') },
    { status: 'done'        as TaskStatus, icon: Check,      label: t('board.act.finish') },
    { status: 'skipped'     as TaskStatus, icon: X,          label: t('board.act.let_go') },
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
    <div class="text-xs text-muted-foreground -mt-1 mb-3.5">{{ hint }}</div>

    <div class="rows pb-2">
      <button v-for="a in actions" :key="a.status" class="flex min-h-12 w-full items-center gap-3 text-left" @click="move(a.status)">
        <component :is="a.icon" :size="18" class="flex-none text-muted-foreground" />{{ a.label }}
      </button>
      <button class="flex min-h-12 w-full items-center gap-3 text-left text-muted-foreground" @click="openDetails">
        <Pencil :size="18" class="flex-none" />{{ t('board.move.details') }}
      </button>
    </div>
  </UiModal>
</template>
