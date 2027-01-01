<script setup lang="ts">
import type { Task, TaskStatus, TaskPriority } from '~/types'
import { useTasksStore }    from '~/stores/tasks'
import { useProjectsStore } from '~/stores/projects'
import { MAX_RECURRENCE_INTERVAL, isRecurrenceInterval } from '#shared/recurrence'

const props = defineProps<{ show: boolean; task?: Task | null; defaultProjectId?: string; defaultStatus?: TaskStatus }>()
const emit  = defineEmits<{ close: []; saved: [Task] }>()

const tasksStore    = useTasksStore()
const projectsStore = useProjectsStore()
const { t } = useI18n()
const projectLabel = useProjectLabel()

// Tasks from projects shared with view-only permission are read-only here:
// the server would reject every mutation with a 403, so the form degrades
// into a summary instead of offering edits that are doomed to fail.
const readOnly = computed(() => {
  if (!props.task) return false
  const p = projectsStore.byId(props.task.projectId)
  return !!p?.isShared && p?.sharePermission === 'view'
})

// The server only lets the task's creator or the project owner delete it —
// a shared editor of someone else's task would hit a 403, so hide the
// button unless this user is actually allowed to.
const canDelete = computed(() =>
  !!props.task && (!!props.task.createdByMe || !projectsStore.byId(props.task.projectId)?.isShared),
)

const NOTIFY_OPTIONS = [5, 10, 15, 30, 60, 120]
function minsLabel(m: number): string {
  return m < 60 ? t('voice.unit_min', { n: m }) : t('voice.unit_hour', { n: m / 60 })
}

const RECURRENCE_OPTIONS = ['daily', 'weekly', 'monthly', 'yearly'] as const
type RecurrenceValue = typeof RECURRENCE_OPTIONS[number]
const REPEAT_CHIPS = [...RECURRENCE_OPTIONS, 'custom'] as const

const form = reactive({
  title: '', description: '',
  projectId: '', status: 'todo' as TaskStatus, priority: 'medium' as TaskPriority,
  dueDate: '', dueTime: '', labels: '',
  notifyTimes: [] as number[],
  recurrence: null as RecurrenceValue | null,
  customInterval: false, interval: '2',
})

const activeRepeat = computed(() => (form.recurrence && form.customInterval ? 'custom' : form.recurrence))

/** What will be saved: 1 for the plain repeats, null while the typed interval is invalid. */
const recurrenceInterval = computed(() => {
  if (!form.recurrence || !form.customInterval) return 1
  const text = form.interval.trim()
  const n = /^\d+$/.test(text) ? Number(text) : null
  return isRecurrenceInterval(n) ? n : null
})

function pickRepeat(chip: typeof REPEAT_CHIPS[number]) {
  form.customInterval = chip === 'custom'
  if (chip !== 'custom') form.recurrence = chip
  else form.recurrence ??= 'daily'
}

const showNotifyAdd = ref(false)

watch(() => props.show, (v) => {
  if (!v) return
  showNotifyAdd.value = false
  if (props.task) {
    const interval = props.task.recurrenceInterval ?? 1
    Object.assign(form, {
      title: props.task.title, description: props.task.description || '',
      projectId: props.task.projectId, status: props.task.status, priority: props.task.priority,
      dueDate: props.task.dueDate || '', dueTime: props.task.dueTime || '',
      labels: props.task.labels.join(', '),
      notifyTimes: [...(props.task.notifyTimes ?? [])],
      recurrence: (props.task.recurrence ?? null) as RecurrenceValue | null,
      customInterval: interval > 1, interval: String(interval > 1 ? interval : 2),
    })
  } else {
    Object.assign(form, {
      title: '', description: '',
      projectId: props.defaultProjectId || projectsStore.inboxId || '',
      status: props.defaultStatus ?? 'todo', priority: 'medium',
      dueDate: '', dueTime: '', labels: '',
      notifyTimes: [],
      recurrence: null, customInterval: false, interval: '2',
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
  { value: 'todo',        dot: 'bg-foreground' },
  { value: 'in_progress', dot: 'bg-primary' },
  { value: 'blocked',     dot: 'bg-destructive' },
  { value: 'done',        dot: 'bg-primary/50' },
  { value: 'skipped',     dot: 'bg-muted-foreground/30' },
]

interface PrioOpt { value: TaskPriority; active: string }
const PRIORITY_OPTIONS: PrioOpt[] = [
  { value: 'low',    active: 'bg-foreground text-background border-foreground' },
  { value: 'medium', active: 'bg-foreground text-background border-foreground' },
  { value: 'high',   active: 'bg-destructive/10 border-destructive/40 text-destructive' },
]

async function save() {
  if (readOnly.value) return
  if (!form.title.trim() || recurrenceInterval.value === null) return
  const labels = form.labels.split(',').map((l) => l.trim()).filter(Boolean)
  let saved: Task
  if (props.task) {
    const outcome = await tasksStore.update(props.task.id, {
      title: form.title.trim(), description: form.description.trim() || undefined,
      projectId: form.projectId, status: form.status, priority: form.priority,
      dueDate: form.dueDate || undefined, dueTime: form.dueTime || undefined, labels,
      notifyTimes: form.notifyTimes, recurrence: form.recurrence, recurrenceInterval: recurrenceInterval.value,
    })
    // Superseded by a newer update of the same task in this tab: the write did
    // not land, so the modal stays open instead of reporting a saved task.
    if (outcome !== true) return
    saved = tasksStore.byId(props.task.id)!
  } else {
    saved = await tasksStore.add({
      title: form.title.trim(), description: form.description.trim() || undefined,
      projectId: form.projectId || projectsStore.inboxId || '',
      status: form.status, priority: form.priority,
      dueDate: form.dueDate || undefined, dueTime: form.dueTime || undefined, labels,
      notifyTimes: form.notifyTimes, recurrence: form.recurrence, recurrenceInterval: recurrenceInterval.value,
    })
  }
  emit('saved', saved)
  emit('close')
}

function deleteTask() {
  if (props.task) { tasksStore.remove(props.task.id); emit('close') }
}
</script>

<template>
  <UiModal :title="task ? t('task.edit') : t('task.new')" :show="show" @close="emit('close')">
    <!-- View-only shared project: show the task as a summary, no editing -->
    <div v-if="readOnly" class="space-y-4">
      <div class="space-y-3">
        <p class="text-base font-semibold">{{ form.title }}</p>
        <p v-if="form.description" class="text-base text-muted-foreground leading-relaxed">{{ form.description }}</p>
        <div class="flex flex-wrap gap-1.5">
          <span class="inline-flex items-center gap-1.5 h-7 rounded-full px-3 text-xs bg-secondary">
            <span class="w-1.5 h-1.5 rounded-full shrink-0" style="background: var(--primary)" />
            {{ t(`task.statuses.${form.status}`) }}
          </span>
          <span v-if="form.priority !== 'medium'" class="inline-flex items-center h-7 rounded-full px-3 text-xs bg-secondary">
            {{ t(`task.priorities.${form.priority}`) }}
          </span>
          <span v-if="form.dueDate" class="inline-flex items-center h-7 rounded-full px-3 text-xs bg-secondary">
            {{ form.dueDate }}<template v-if="form.dueTime"> · {{ form.dueTime }}</template>
          </span>
          <span v-if="form.labels" class="inline-flex items-center h-7 rounded-full px-3 text-xs bg-secondary">
            {{ form.labels.split(',').filter(Boolean).map((l) => l.trim()).join(', ') }}
          </span>
        </div>
      </div>
    </div>
    <div v-else class="space-y-4">

      <!-- Title -->
      <UiInput
        v-model="form.title"
        :placeholder="t('task.title_placeholder')"
        class="h-11 text-base"
        @keydown.enter="save"
      />

      <!-- Project — horizontal scrollable chips -->
      <div>
        <label class="text-xs text-muted-foreground mb-2 block">{{ t('task.project') }}</label>
        <div class="flex gap-2 overflow-x-auto pb-0.5 scrollbar-none -mx-1 px-1">
          <button
            v-for="p in projectsStore.items"
            :key="p.id"
            class="shrink-0 inline-flex items-center gap-1.5 h-8 rounded-full px-3 text-xs border transition-colors"
            :class="form.projectId === p.id
              ? 'bg-foreground text-background border-foreground'
              : 'bg-secondary text-secondary-foreground border-transparent hover:bg-muted'"
            @click="form.projectId = p.id"
          >
            <span aria-hidden="true">{{ p.icon }}</span>{{ projectLabel(p) }}
          </button>
        </div>
      </div>

      <!-- Date / Time -->
      <div class="flex gap-2" style="gap:8px">
        <div class="flex-1 overflow-hidden" style="min-width:0">
          <label class="text-xs text-muted-foreground mb-1 block">{{ t('task.due_date') }}</label>
          <UiInput v-model="form.dueDate" type="date" class="min-w-0" style="min-width:0;width:100%" />
        </div>
        <div class="flex-1 overflow-hidden" style="min-width:0">
          <label class="text-xs text-muted-foreground mb-1 block">{{ t('task.due_time') }}</label>
          <UiInput v-model="form.dueTime" type="time" class="min-w-0" style="min-width:0;width:100%" />
        </div>
      </div>

      <!-- Recurrence -->
      <div>
        <label class="text-xs text-muted-foreground mb-2 block">{{ t('task.repeats') }}</label>
        <div class="flex gap-1.5 flex-wrap">
          <button
            class="inline-flex items-center h-8 rounded-full px-3 text-xs border transition-colors"
            :class="form.recurrence === null
              ? 'bg-foreground text-background border-foreground'
              : 'bg-secondary border-transparent text-secondary-foreground hover:bg-muted'"
            @click="form.recurrence = null"
          >{{ t('task.recurrence.none') }}</button>
          <button
            v-for="r in REPEAT_CHIPS"
            :key="r"
            class="inline-flex items-center gap-1 h-8 rounded-full px-3 text-xs border transition-colors"
            :class="activeRepeat === r
              ? 'bg-foreground text-background border-foreground'
              : 'bg-secondary border-transparent text-secondary-foreground hover:bg-muted'"
            @click="pickRepeat(r)"
          >
            <svg v-if="activeRepeat === r" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" class="shrink-0"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
            {{ t(`task.recurrence.${r}`) }}
          </button>
        </div>
        <template v-if="activeRepeat === 'custom'">
          <div class="mt-2 flex items-center gap-2">
            <span class="shrink-0 text-base">{{ t('task.recurrence_every_prefix') }}</span>
            <UiInput
              v-model="form.interval"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              maxlength="3"
              class="w-16 shrink-0 text-center"
              :aria-label="t('task.recurrence_interval')"
              :aria-invalid="recurrenceInterval === null"
              aria-describedby="task-interval-error"
            />
            <select
              v-model="form.recurrence"
              class="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              :aria-label="t('task.recurrence_unit')"
            >
              <option v-for="r in RECURRENCE_OPTIONS" :key="r" :value="r">{{ t(`task.recurrence_units.${r}`, recurrenceInterval ?? 5) }}</option>
            </select>
          </div>
          <p v-if="recurrenceInterval === null" id="task-interval-error" role="alert" class="mt-1 text-xs text-destructive">
            {{ t('task.recurrence_interval_error', { max: MAX_RECURRENCE_INTERVAL }) }}
          </p>
        </template>
      </div>

      <!-- Priority — 3-chip toggle -->
      <div>
        <label class="text-xs text-muted-foreground mb-2 block">{{ t('task.priority') }}</label>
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
        <label class="text-xs text-muted-foreground mb-2 block">{{ t('task.status') }}</label>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="s in STATUS_OPTIONS"
            :key="s.value"
            class="inline-flex items-center gap-1.5 h-8 rounded-full px-3 text-xs border transition-colors"
            :class="form.status === s.value
              ? 'bg-foreground text-background border-foreground'
              : 'bg-secondary border-transparent text-secondary-foreground hover:bg-muted'"
            @click="form.status = s.value"
          >
            <span
              class="w-1.5 h-1.5 rounded-full shrink-0"
              :class="form.status === s.value ? 'bg-background' : s.dot"
            />
            {{ t(`task.statuses.${s.value}`) }}
          </button>
        </div>
      </div>

      <!-- Description -->
      <div>
        <label class="text-xs text-muted-foreground mb-1 block">{{ t('task.description') }}</label>
        <UiTextarea v-model="form.description" :placeholder="t('task.description_placeholder')" :rows="3" />
      </div>

      <!-- Reminders -->
      <div>
        <label class="text-xs text-muted-foreground mb-1.5 block">{{ t('task.reminders') }}</label>
        <div class="flex flex-wrap gap-1.5">
          <span
            v-for="m in form.notifyTimes"
            :key="m"
            class="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs text-primary"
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
              class="absolute left-0 top-full z-10 mt-1 rounded-xl border bg-popover shadow-[var(--shadow-pop)] py-1 min-w-[120px]"
            >
              <button
                v-for="m in availableOptions"
                :key="m"
                class="w-full px-3 py-1.5 text-left text-base hover:bg-muted transition-colors"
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
        <label class="text-xs text-muted-foreground mb-1 block">{{ t('task.labels') }}</label>
        <UiInput v-model="form.labels" :placeholder="t('task.labels_placeholder')" />
      </div>

    </div>

    <template #footer>
      <div v-if="!readOnly" class="flex items-center gap-2">
        <UiButton
          v-if="task && canDelete"
          variant="ghost"
          size="sm"
          class="text-destructive hover:text-destructive hover:bg-destructive/10"
          @click="deleteTask"
        >{{ t('common.delete') }}</UiButton>
        <UiButton
          size="sm"
          class="flex-1 h-10"
          :disabled="!form.title.trim() || recurrenceInterval === null"
          @click="save"
        >
          {{ task ? t('common.save') : t('task.add') }}
        </UiButton>
      </div>
      <UiButton v-else variant="outline" size="sm" class="flex-1 h-10" @click="emit('close')">
        {{ t('common.close') }}
      </UiButton>
    </template>
  </UiModal>
</template>
