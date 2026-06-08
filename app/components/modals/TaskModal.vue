<script setup lang="ts">
import type { Task, TaskStatus, TaskPriority } from '~/types'
import { useTasksStore }    from '~/stores/tasks'
import { useProjectsStore } from '~/stores/projects'

const props = defineProps<{ show: boolean; task?: Task | null; defaultProjectId?: string; defaultStatus?: TaskStatus }>()
const emit  = defineEmits<{ close: []; saved: [Task] }>()

const tasksStore    = useTasksStore()
const projectsStore = useProjectsStore()
const { t } = useI18n()

// minutes → human label
const NOTIFY_OPTIONS = [5, 10, 15, 30, 60, 120]
function minsLabel(m: number): string {
  if (m < 60) return `${m} min`
  return `${m / 60} hr`
}

const form = reactive({
  title: '', description: '',
  projectId: '', status: 'todo' as TaskStatus, priority: 'medium' as TaskPriority,
  dueDate: '', dueTime: '', labels: '',
  notifyTimes: [] as number[],
})

const showNotifyAdd = ref(false)

watch(() => props.show, (v) => {
  if (!v) return
  showNotifyAdd.value = false
  if (props.task) {
    Object.assign(form, {
      title: props.task.title, description: props.task.description || '',
      projectId: props.task.projectId, status: props.task.status, priority: props.task.priority,
      dueDate: props.task.dueDate || '', dueTime: props.task.dueTime || '',
      labels: props.task.labels.join(', '),
      notifyTimes: [...(props.task.notifyTimes ?? [])],
    })
  } else {
    Object.assign(form, {
      title: '', description: '',
      projectId: props.defaultProjectId || projectsStore.inboxId || '',
      status: props.defaultStatus ?? 'todo', priority: 'medium',
      dueDate: '', dueTime: '', labels: '',
      notifyTimes: [],
    })
  }
}, { immediate: true })

function addNotify(mins: number) {
  if (!form.notifyTimes.includes(mins)) {
    form.notifyTimes.push(mins)
    form.notifyTimes.sort((a, b) => b - a)  // descending: 60, 30, 15
  }
  showNotifyAdd.value = false
}

function removeNotify(mins: number) {
  form.notifyTimes = form.notifyTimes.filter(m => m !== mins)
}

// Options not yet added
const availableOptions = computed(() =>
  NOTIFY_OPTIONS.filter(m => !form.notifyTimes.includes(m)),
)

async function save() {
  if (!form.title.trim()) return
  const labels = form.labels.split(',').map((l) => l.trim()).filter(Boolean)
  let saved: Task
  if (props.task) {
    await tasksStore.update(props.task.id, {
      title: form.title.trim(), description: form.description.trim() || undefined,
      projectId: form.projectId, status: form.status, priority: form.priority,
      dueDate: form.dueDate || undefined, dueTime: form.dueTime || undefined, labels,
      notifyTimes: form.notifyTimes,
    })
    saved = tasksStore.byId(props.task.id)!
  } else {
    saved = await tasksStore.add({
      title: form.title.trim(), description: form.description.trim() || undefined,
      projectId: form.projectId || projectsStore.inboxId || '',
      status: form.status, priority: form.priority,
      dueDate: form.dueDate || undefined, dueTime: form.dueTime || undefined, labels,
      notifyTimes: form.notifyTimes,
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

      <!-- Reminders — always visible; add button requires a due time -->
      <div>
        <label class="text-xs font-medium text-muted-foreground">{{ t('task.reminders') }}</label>
        <div class="mt-1.5 flex flex-wrap gap-1.5">
          <span
            v-for="m in form.notifyTimes"
            :key="m"
            class="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
          >
            {{ minsLabel(m) }} before
            <button class="ml-0.5 text-primary/60 hover:text-primary leading-none" @click="removeNotify(m)">✕</button>
          </span>

          <!-- Add button — always visible, disabled when no due time -->
          <div class="relative">
            <button
              v-if="availableOptions.length"
              class="inline-flex items-center gap-1 rounded-full border border-dashed px-2.5 py-1 text-xs transition-colors"
              :class="form.dueTime
                ? 'border-muted-foreground/40 text-muted-foreground hover:border-primary hover:text-primary'
                : 'border-muted-foreground/20 text-muted-foreground/40 cursor-not-allowed'"
              :title="!form.dueTime ? t('task.reminders_need_time') : undefined"
              @click="form.dueTime ? (showNotifyAdd = !showNotifyAdd) : undefined"
            >
              + {{ t('task.add_reminder') }}
            </button>
            <div
              v-if="showNotifyAdd"
              class="absolute left-0 top-full z-10 mt-1 rounded-xl border bg-card shadow-lg py-1 min-w-[120px]"
            >
              <button
                v-for="m in availableOptions"
                :key="m"
                class="w-full px-3 py-1.5 text-left text-sm hover:bg-muted transition-colors"
                @click="addNotify(m)"
              >
                {{ minsLabel(m) }} before
              </button>
            </div>
          </div>
        </div>
        <p v-if="!form.notifyTimes.length" class="text-xs text-muted-foreground mt-1">
          {{ form.dueTime ? t('task.reminders_empty') : t('task.reminders_need_time') }}
        </p>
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
