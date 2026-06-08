<script setup lang="ts">
import { ChevronLeft, Plus, Download } from '@lucide/vue'
import { VueDraggable } from 'vue-draggable-plus'
import { useProjectsStore } from '~/stores/projects'
import { useTasksStore }    from '~/stores/tasks'
import type { Task, TaskStatus } from '~/types'
import { TASK_STATUS_LABELS, TASK_STATUS_COLORS } from '~/types'

const route         = useRoute()
const projectsStore = useProjectsStore()
const tasksStore    = useTasksStore()
const { formatShort, isOverdue, isToday } = useDate()

const id      = computed(() => route.params.id as string)
const project = computed(() => projectsStore.byId(id.value))

const COLUMNS: TaskStatus[] = ['backlog', 'todo', 'in_progress', 'blocked', 'done']

// Per-column reactive task arrays — VueDraggable needs a writable ref per column
const columnTasks = reactive<Record<TaskStatus, Task[]>>(
  Object.fromEntries(COLUMNS.map(s => [s, []])) as Record<TaskStatus, Task[]>,
)

// Keep columnTasks in sync with the store (project tasks only)
function syncColumns() {
  for (const status of COLUMNS) {
    columnTasks[status] = tasksStore.byProject(id.value).filter(t => t.status === status)
  }
}

// Watch project tasks for external changes (store updates from modal, etc.)
watch(
  () => tasksStore.items.filter(t => t.projectId === id.value),
  () => syncColumns(),
  { immediate: true, deep: false },
)

// Called by VueDraggable when a card is dropped into a new column
function onAdd(status: TaskStatus, evt: { item: { dataset: { id: string } } }) {
  const taskId = evt.item.dataset.id
  const task   = tasksStore.byId(taskId)
  if (task && task.status !== status) {
    tasksStore.updateStatus(taskId, status)
    // Keep local column array in sync without waiting for store watcher
    syncColumns()
  }
}

// Called when reordering within the same column — no status change needed
function onUpdate(_status: TaskStatus) {
  // order-only change, no DB update needed
}

const showTaskModal  = ref(false)
const selectedTask   = ref<Task | null>(null)
const defaultStatus  = ref<TaskStatus>('todo')

function exportProject() {
  if (!project.value) return
  const payload = {
    version:    1,
    exportedAt: new Date().toISOString(),
    project: {
      name:        project.value.name,
      description: project.value.description,
      color:       project.value.color,
      icon:        project.value.icon,
      status:      project.value.status,
      type:        project.value.type,
    },
    tasks: tasksStore.byProject(id.value).map(t => ({
      title:       t.title,
      description: t.description,
      status:      t.status,
      priority:    t.priority,
      dueDate:     t.dueDate,
      dueTime:     t.dueTime,
      labels:      t.labels,
      notifyTimes: t.notifyTimes,
    })),
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  const slug = project.value.name.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '-')
  a.href     = url
  a.download = `daylik-${slug}-${new Date().toISOString().split('T')[0]}.json`
  a.click()
  URL.revokeObjectURL(url)
}

function openNew(status: TaskStatus = 'todo') {
  defaultStatus.value = status; selectedTask.value = null; showTaskModal.value = true
}
function openTask(task: Task) {
  selectedTask.value = task; showTaskModal.value = true
}

function dueDateLabel(task: Task) {
  if (!task.dueDate) return null
  if (isToday(task.dueDate)) return 'Today'
  return formatShort(task.dueDate)
}
function isTaskOverdue(task: Task) {
  return task.dueDate ? isOverdue(task.dueDate) && task.status !== 'done' : false
}
</script>

<template>
  <div class="pb-nav">
    <!-- Header -->
    <div class="sticky top-0 z-30 bg-background/90 backdrop-blur border-b border-border px-4 pt-safe pb-4">
      <div class="flex items-center gap-2">
        <UiButton size="icon-sm" variant="ghost" @click="navigateTo('/projects')">
          <ChevronLeft :size="18" />
        </UiButton>
        <div v-if="project" class="flex items-center gap-2 flex-1 min-w-0">
          <span class="text-xl">{{ project.icon }}</span>
          <h1 class="text-lg font-semibold truncate">{{ project.name }}</h1>
        </div>
        <UiButton size="icon-sm" variant="ghost" title="Export project as JSON" @click="exportProject">
          <Download :size="16" />
        </UiButton>
        <UiButton size="sm" @click="openNew()">
          <Plus :size="14" /> Task
        </UiButton>
      </div>
    </div>

    <div v-if="!project" class="px-4 py-10 text-center">
      <p class="text-muted-foreground mb-4">Project not found</p>
      <UiButton @click="navigateTo('/projects')">Back to projects</UiButton>
    </div>

    <!-- Kanban board -->
    <div v-else class="flex gap-3 overflow-x-auto px-4 py-5" style="min-height: calc(100vh - 120px)">
      <div
        v-for="status in COLUMNS"
        :key="status"
        class="flex-shrink-0 w-64 flex flex-col gap-2"
      >
        <!-- Column header -->
        <div class="flex items-center justify-between px-1">
          <div class="flex items-center gap-2">
            <span class="w-2 h-2 rounded-full flex-shrink-0" :style="{ background: TASK_STATUS_COLORS[status] }" />
            <span class="text-xs font-semibold uppercase tracking-wide">{{ TASK_STATUS_LABELS[status] }}</span>
          </div>
          <span class="text-xs text-muted-foreground bg-secondary rounded-full px-1.5 py-0.5">
            {{ columnTasks[status].length }}
          </span>
        </div>

        <!-- Draggable task list -->
        <VueDraggable
          v-model="columnTasks[status]"
          group="kanban"
          item-key="id"
          :animation="200"
          ghost-class="kanban-ghost"
          drag-class="kanban-drag"
          chosen-class="kanban-chosen"
          class="flex flex-col gap-2 min-h-12 rounded-xl transition-colors"
          @add="onAdd(status, $event)"
          @update="onUpdate(status)"
        >
          <div
            v-for="task in columnTasks[status]"
            :key="task.id"
            :data-id="task.id"
            class="rounded-xl border bg-card p-3 cursor-grab active:cursor-grabbing shadow-sm select-none"
            @click="openTask(task)"
          >
            <p
              class="text-sm font-medium leading-snug mb-2"
              :class="task.status === 'done' ? 'line-through text-muted-foreground' : ''"
            >{{ task.title }}</p>
            <div class="flex items-center gap-2">
              <UiPriorityDot :priority="task.priority" />
              <span
                v-if="dueDateLabel(task)"
                class="text-xs font-medium"
                :class="isTaskOverdue(task) ? 'text-destructive' : 'text-muted-foreground'"
              >{{ dueDateLabel(task) }}</span>
            </div>
          </div>
        </VueDraggable>

        <!-- Add to column -->
        <button
          class="w-full rounded-xl border-2 border-dashed border-border py-3 text-xs text-muted-foreground hover:border-primary/50 hover:text-primary transition-colors flex items-center justify-center gap-1"
          @click="openNew(status)"
        >
          <Plus :size="12" /> Add
        </button>
      </div>
    </div>

    <ModalsTaskModal
      :show="showTaskModal"
      :task="selectedTask"
      :default-project-id="id"
      :default-status="defaultStatus"
      @close="showTaskModal = false"
      @saved="showTaskModal = false"
    />
  </div>
</template>

<style>
/* Ghost = placeholder where card will land */
.kanban-ghost {
  opacity: 0.35;
  background: hsl(var(--primary) / 0.08);
  border: 2px dashed hsl(var(--primary) / 0.4) !important;
}
/* The card being actively dragged */
.kanban-drag {
  opacity: 0.95;
  transform: rotate(1.5deg) scale(1.03);
  box-shadow: 0 8px 24px rgba(0,0,0,0.18);
  border-radius: 0.75rem;
}
/* Column highlight when dragging over it */
.kanban-chosen {
  opacity: 0.9;
}
</style>
