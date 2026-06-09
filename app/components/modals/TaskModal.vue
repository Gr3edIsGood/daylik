<script setup lang="ts">
import type { Task, TaskStatus, TaskPriority } from '~/types'
import { useTasksStore }    from '~/stores/tasks'
import { useProjectsStore } from '~/stores/projects'

const props = defineProps<{ show: boolean; task?: Task | null; defaultProjectId?: string; defaultStatus?: TaskStatus }>()
const emit  = defineEmits<{ close: []; saved: [Task] }>()

const tasksStore    = useTasksStore()
const projectsStore = useProjectsStore()
const { t } = useI18n()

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
    form.notifyTimes.sort((a, b) => b - a)
  }
  showNotifyAdd.value = false
}
function removeNotify(mins: number) {
  form.notifyTimes = form.notifyTimes.filter(m => m !== mins)
}
const availableOptions = computed(() => NOTIFY_OPTIONS.filter(m => !form.notifyTimes.includes(m)))

interface StatusOpt { value: TaskStatus; dot: string }
const STATUS_OPTIONS: StatusOpt[] = [
  { value: 'backlog',     dot: 'bg-muted-foreground/60' },
  { value: 'todo',        dot: 'bg-primary' },
  { value: 'in_progress', dot: 'bg-amber-400' },
  { value: 'blocked',     dot: 'bg-destructive' },
  { value: 'done',        dot: 'bg-green-500' },
  { value: 'skipped',     dot: 'bg-muted-foreground/30' },
]

interface PrioOpt { value: TaskPriority; active: string }
const PRIORITY_OPTIONS: PrioOpt[] = [
  { value: 'low',    active: 'bg-sky-500/10 border-sky-500/40 text-sky-600 dark:text-sky-400' },
  { value: 'medium', active: 'bg-amber-500/10 border-amber-400/50 text-amber-600 dark:text-amber-400' },
  { value: 'high',   active: 'bg-destructive/10 border-destructive/40 text-destructive' },
]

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
</script>

<template>
  <UiModal :title="task ? t('task.edit') : t('task.new')" :show="show" @close="emit('close')">
    <div class="space-y-4">

      <!-- Title -->
      <UiInput
        v-model="form.title"
        :placeholder="t('task.title_placeholder')"
        class="h-11 text-base font-medium"
        @keydown.enter="save"
      />

      <!-- Project — horizontal scrollable chips -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-2 block">{{ t('task.project') }}</label>
        <div class="flex gap-2 overflow-x-auto pb-0.5 scrollbar-none -mx-1 px-1">
          <button
            v-for="p in projectsStore.items"
            :key="p.id"
            class="shrink-0 inline-flex items-center gap-1.5 h-8 rounded-full px-3 text-xs font-medium border transition-colors"
            :class="form.projectId === p.id
              ? 'bg-primary text-primary-foreground border-primary'
              : 'bg-secondary text-secondary-foreground border-transparent hover:bg-muted'"
            @click="form.projectId = p.id"
          >
            <span>{{ p.icon }}</span>{{ p.name }}
          </button>
        </div>
      </div>

      <!-- Date / Time -->
      <div class="flex gap-2" style="gap:8px">
        <div class="flex-1 overflow-hidden" style="min-width:0">
          <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('task.due_date') }}</label>
          <UiInput v-model="form.dueDate" type="date" class="min-w-0" style="min-width:0;width:100%" />
        </div>
        <div class="flex-1 overflow-hidden" style="min-width:0">
          <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('task.due_time') }}</label>
          <UiInput v-model="form.dueTime" type="time" class="min-w-0" style="min-width:0;width:100%" />
        </div>
      </div>

      <!-- Priority — 3-chip toggle -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-2 block">{{ t('task.priority') }}</label>
        <div class="flex gap-2">
          <button
            v-for="p in PRIORITY_OPTIONS"
            :key="p.value"
            class="flex-1 inline-flex items-center justify-center gap-1.5 h-9 rounded-xl border text-xs font-semibold transition-colors"
            :class="form.priority === p.value
              ? p.active
              : 'bg-secondary border-transparent text-secondary-foreground hover:bg-muted'"
            @click="form.priority = p.value"
          >
            <!-- flag icon -->
            <svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="currentColor" class="shrink-0">
              <path d="M4 5h2v14H4V5zm3 0h10l-2 7 2 7H7V5z"/>
            </svg>
            {{ t(`task.priorities.${p.value}`) }}
          </button>
        </div>
      </div>

      <!-- Status — wrapping chip pills -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-2 block">{{ t('task.status') }}</label>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="s in STATUS_OPTIONS"
            :key="s.value"
            class="inline-flex items-center gap-1.5 h-8 rounded-full px-3 text-xs font-medium border transition-colors"
            :class="form.status === s.value
              ? 'bg-primary/10 border-primary/30 text-primary'
              : 'bg-secondary border-transparent text-secondary-foreground hover:bg-muted'"
            @click="form.status = s.value"
          >
            <span
              class="w-1.5 h-1.5 rounded-full shrink-0"
              :class="form.status === s.value ? 'bg-primary' : s.dot"
            />
            {{ t(`task.statuses.${s.value}`) }}
          </button>
        </div>
      </div>

      <!-- Description -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('task.description') }}</label>
        <UiTextarea v-model="form.description" :placeholder="t('task.description_placeholder')" :rows="3" />
      </div>

      <!-- Reminders -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-1.5 block">{{ t('task.reminders') }}</label>
        <div class="flex flex-wrap gap-1.5">
          <span
            v-for="m in form.notifyTimes"
            :key="m"
            class="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
          >
            {{ t('task.reminder_label', { time: minsLabel(m) }) }}
            <button class="ml-0.5 text-primary/60 hover:text-primary leading-none" @click="removeNotify(m)">✕</button>
          </span>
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
                {{ t('task.reminder_label', { time: minsLabel(m) }) }}
              </button>
            </div>
          </div>
        </div>
        <p v-if="!form.notifyTimes.length" class="text-xs text-muted-foreground mt-1">
          {{ form.dueTime ? t('task.reminders_empty') : t('task.reminders_need_time') }}
        </p>
      </div>

      <!-- Labels -->
      <div>
        <label class="text-xs font-medium text-muted-foreground mb-1 block">{{ t('task.labels') }}</label>
        <UiInput v-model="form.labels" :placeholder="t('task.labels_placeholder')" />
      </div>

    </div>

    <template #footer>
      <div class="flex items-center gap-2">
        <UiButton
          v-if="task"
          variant="ghost"
          size="sm"
          class="text-destructive hover:text-destructive hover:bg-destructive/10"
          @click="deleteTask"
        >{{ t('common.delete') }}</UiButton>
        <UiButton
          size="sm"
          class="flex-1 h-10"
          :disabled="!form.title.trim()"
          @click="save"
        >
          {{ task ? t('common.save') : t('task.add') }}
        </UiButton>
      </div>
    </template>
  </UiModal>
</template>
