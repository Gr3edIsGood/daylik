<script setup lang="ts">
import type { Task, TaskStatus, TaskPriority } from '~/types'
import { useTasksStore }    from '~/stores/tasks'
import { useProjectsStore } from '~/stores/projects'

const props = defineProps<{ show: boolean; task?: Task | null; defaultProjectId?: string; defaultStatus?: TaskStatus }>()
const emit  = defineEmits<{ close: []; saved: [Task] }>()

const tasksStore    = useTasksStore()
const projectsStore = useProjectsStore()
const { t } = useI18n()

const form = reactive({
  title: '', description: '',
  projectId: '', status: 'todo' as TaskStatus, priority: 'medium' as TaskPriority,
  dueDate: '', dueTime: '', labels: '',
})

watch(() => props.show, (v) => {
  if (!v) return
  if (props.task) {
    Object.assign(form, {
      title: props.task.title, description: props.task.description || '',
      projectId: props.task.projectId, status: props.task.status, priority: props.task.priority,
      dueDate: props.task.dueDate || '', dueTime: props.task.dueTime || '',
      labels: props.task.labels.join(', '),
    })
  } else {
    Object.assign(form, {
      title: '', description: '',
      projectId: props.defaultProjectId || projectsStore.inboxId || '',
      status: props.defaultStatus ?? 'todo', priority: 'medium',
      dueDate: '', dueTime: '', labels: '',
    })
  }
}, { immediate: true })

async function save() {
  if (!form.title.trim()) return
  const labels = form.labels.split(',').map((l) => l.trim()).filter(Boolean)
  let saved: Task
  if (props.task) {
    await tasksStore.update(props.task.id, {
      title: form.title.trim(), description: form.description.trim() || undefined,
      projectId: form.projectId, status: form.status, priority: form.priority,
      dueDate: form.dueDate || undefined, dueTime: form.dueTime || undefined, labels,
    })
    saved = tasksStore.byId(props.task.id)!
  } else {
    saved = await tasksStore.add({
      title: form.title.trim(), description: form.description.trim() || undefined,
      projectId: form.projectId || projectsStore.inboxId || '',
      status: form.status, priority: form.priority,
      dueDate: form.dueDate || undefined, dueTime: form.dueTime || undefined, labels,
    })
  }
  emit('saved', saved)
  emit('close')
}

async function deleteTask() {
  if (props.task) { await tasksStore.remove(props.task.id); emit('close') }
}

const selectCls = 'h-10 w-full rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
</script>

<template>
  <UiModal :title="task ? t('task.edit') : t('task.new')" :show="show" @close="emit('close')">
    <div class="space-y-3">
      <div>
        <label class="text-xs font-medium text-muted-foreground">{{ t('task.title_label') }}</label>
        <UiInput v-model="form.title" :placeholder="t('task.title_placeholder')" class="mt-1" @keydown.enter="save" />
      </div>

      <div>
        <label class="text-xs font-medium text-muted-foreground">{{ t('task.description') }}</label>
        <UiTextarea v-model="form.description" :placeholder="t('task.description_placeholder')" :rows="2" class="mt-1" />
      </div>

      <div>
        <label class="text-xs font-medium text-muted-foreground">{{ t('task.project') }}</label>
        <select v-model="form.projectId" :class="selectCls + ' mt-1'">
          <option v-for="p in projectsStore.items" :key="p.id" :value="p.id">
            {{ p.icon }} {{ p.name }}
          </option>
        </select>
      </div>

      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="text-xs font-medium text-muted-foreground">{{ t('task.status') }}</label>
          <select v-model="form.status" :class="selectCls + ' mt-1'">
            <option value="backlog">{{ t('task.statuses.backlog') }}</option>
            <option value="todo">{{ t('task.statuses.todo') }}</option>
            <option value="in_progress">{{ t('task.statuses.in_progress') }}</option>
            <option value="blocked">{{ t('task.statuses.blocked') }}</option>
            <option value="done">{{ t('task.statuses.done') }}</option>
            <option value="skipped">{{ t('task.statuses.skipped') }}</option>
          </select>
        </div>
        <div>
          <label class="text-xs font-medium text-muted-foreground">{{ t('task.priority') }}</label>
          <select v-model="form.priority" :class="selectCls + ' mt-1'">
            <option value="low">{{ t('task.priorities.low') }}</option>
            <option value="medium">{{ t('task.priorities.medium') }}</option>
            <option value="high">{{ t('task.priorities.high') }}</option>
          </select>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2">
        <div>
          <label class="text-xs font-medium text-muted-foreground">{{ t('task.due_date') }}</label>
          <UiInput v-model="form.dueDate" type="date" class="mt-1" />
        </div>
        <div>
          <label class="text-xs font-medium text-muted-foreground">{{ t('task.due_time') }}</label>
          <UiInput v-model="form.dueTime" type="time" class="mt-1" />
        </div>
      </div>

      <div>
        <label class="text-xs font-medium text-muted-foreground">{{ t('task.labels') }}</label>
        <UiInput v-model="form.labels" :placeholder="t('task.labels_placeholder')" class="mt-1" />
      </div>
    </div>

    <template #footer>
      <div class="flex items-center gap-2">
        <UiButton v-if="task" variant="destructive" size="sm" @click="deleteTask">{{ t('common.delete') }}</UiButton>
        <div class="flex-1" />
        <UiButton variant="ghost" size="sm" @click="emit('close')">{{ t('common.cancel') }}</UiButton>
        <UiButton size="sm" :disabled="!form.title.trim()" @click="save">
          {{ task ? t('common.save') : t('task.add') }}
        </UiButton>
      </div>
    </template>
  </UiModal>
</template>
