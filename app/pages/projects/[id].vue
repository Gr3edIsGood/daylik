<script setup lang="ts">
import { Plus, Download, MoreHorizontal } from '@lucide/vue'
import { useProjectsStore } from '~/stores/projects'
import { useTasksStore }    from '~/stores/tasks'
import type { Task, TaskStatus } from '~/types'

const route         = useRoute()
const projectsStore = useProjectsStore()
const tasksStore    = useTasksStore()
const { t }         = useI18n()
const { formatShort, isOverdue, isToday } = useDate()

const id      = computed(() => route.params.id as string)
const project = computed(() => projectsStore.byId(id.value))

// Status filter
const STATUSES: TaskStatus[] = ['backlog', 'todo', 'in_progress', 'blocked', 'done', 'skipped']
const filter = ref<TaskStatus | 'all'>('all')

const allTasks = computed(() => tasksStore.byProject(id.value))

const chipCounts = computed(() =>
  Object.fromEntries(STATUSES.map(s => [s, allTasks.value.filter(t => t.status === s).length])),
)

const displayedTasks = computed(() =>
  filter.value === 'all'
    ? allTasks.value
    : allTasks.value.filter(t => t.status === filter.value),
)

// Progress
const openCount = computed(() => tasksStore.openByProject(id.value).length)
const doneCount = computed(() => tasksStore.completedByProject(id.value).length)
const total     = computed(() => openCount.value + doneCount.value)
const pct       = computed(() => total.value ? Math.round((doneCount.value / total.value) * 100) : 0)

// Modal state
const showTaskModal  = ref(false)
const selectedTask   = ref<Task | null>(null)
const showEditProject = ref(false)

function exportProject() {
  if (!project.value) return
  const payload = {
    version: 1, exportedAt: new Date().toISOString(),
    project: {
      name: project.value.name, description: project.value.description,
      color: project.value.color, icon: project.value.icon,
      status: project.value.status, type: project.value.type,
    },
    tasks: tasksStore.byProject(id.value).map(t => ({
      title: t.title, description: t.description, status: t.status,
      priority: t.priority, dueDate: t.dueDate, dueTime: t.dueTime,
      labels: t.labels, notifyTimes: t.notifyTimes,
    })),
  }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  const slug = project.value.name.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, '-')
  a.href = url; a.download = `daylik-${slug}-${new Date().toISOString().split('T')[0]}.json`
  a.click(); URL.revokeObjectURL(url)
}

function openNew() {
  selectedTask.value = null; showTaskModal.value = true
}
function openTask(task: Task) {
  selectedTask.value = task; showTaskModal.value = true
}

function dueDateLabel(task: Task) {
  if (!task.dueDate) return null
  if (isToday(task.dueDate)) return t('common.today')
  return formatShort(task.dueDate)
}
function isTaskOverdue(task: Task) {
  return task.dueDate ? isOverdue(task.dueDate) && task.status !== 'done' : false
}

// Status chip styling
const STATUS_META: Record<string, { label: string; bg: string; fg: string }> = {
  backlog:     { label: t('task.statuses.backlog'),     bg: 'var(--st-backlog-bg)', fg: 'var(--st-backlog-fg)' },
  todo:        { label: t('task.statuses.todo'),        bg: 'var(--st-todo-bg)',    fg: 'var(--st-todo-fg)' },
  in_progress: { label: t('task.statuses.in_progress'), bg: 'var(--st-prog-bg)',    fg: 'var(--st-prog-fg)' },
  blocked:     { label: t('task.statuses.blocked'),     bg: 'var(--st-block-bg)',   fg: 'var(--st-block-fg)' },
  done:        { label: t('task.statuses.done'),        bg: 'var(--st-done-bg)',    fg: 'var(--st-done-fg)' },
  skipped:     { label: t('task.statuses.skipped'),     bg: 'var(--st-skip-bg)',    fg: 'var(--st-skip-fg)' },
}
</script>

<template>
  <div class="pb-nav">
    <!-- Header -->
    <div
      class="sticky top-0 z-30 px-[18px]"
      style="padding-top: calc(8px + env(safe-area-inset-top)); padding-bottom: 14px;
             background: color-mix(in oklab, var(--background) 92%, transparent);
             backdrop-filter: blur(12px);"
    >
      <!-- Back + actions row -->
      <div class="flex items-center gap-2 mb-4">
        <button
          class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border"
          @click="navigateTo('/projects')"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M15 5l-7 7 7 7"/>
          </svg>
        </button>
        <div class="flex-1" />
        <button
          class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border"
          :title="t('projects.export_project')"
          @click="exportProject"
        >
          <Download :size="16" />
        </button>
        <button
          class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border"
          @click="showEditProject = true"
        >
          <MoreHorizontal :size="16" />
        </button>
      </div>

      <!-- Project hero -->
      <div v-if="project" class="flex items-center gap-[14px] mb-3">
        <div
          class="w-[54px] h-[54px] rounded-[16px] grid place-items-center text-[26px] flex-none"
          :style="{
            background: `color-mix(in oklab, ${project.color} 16%, var(--card))`,
            border: `1px solid color-mix(in oklab, ${project.color} 28%, transparent)`
          }"
        >{{ project.icon }}</div>
        <div class="flex-1 min-w-0">
          <h1 class="text-[23px] font-extrabold tracking-tight leading-tight">{{ project.name }}</h1>
          <div v-if="project.description" class="text-xs text-muted-foreground mt-0.5">{{ project.description }}</div>
        </div>
      </div>

      <!-- Progress -->
      <div class="flex items-center gap-3 mb-1">
        <div class="flex-1 h-[6px] rounded-full overflow-hidden" style="background: var(--ring-track)">
          <div
            class="h-full rounded-full"
            :style="{
              width: pct + '%',
              background: project?.color || 'var(--primary)',
              transition: 'width .6s cubic-bezier(.2,.8,.2,1)'
            }"
          />
        </div>
        <span class="text-[13px] font-bold flex-none" :style="{ color: project?.color || 'var(--primary)' }">{{ pct }}%</span>
      </div>
      <div class="text-[12.5px] text-muted-foreground font-semibold">
        {{ doneCount }} / {{ total }} {{ t('task.statuses.done').toLowerCase() }}
      </div>
    </div>

    <div v-if="!project" class="px-4 py-10 text-center">
      <p class="text-muted-foreground mb-4">Project not found</p>
      <UiButton @click="navigateTo('/projects')">{{ t('common.back') }}</UiButton>
    </div>

    <div v-else class="px-[18px]">
      <!-- Status filter chips (horizontal scroll) -->
      <div class="flex gap-2 overflow-x-auto scrollbar-none py-[10px] -mx-[18px] px-[18px]">
        <button
          class="flex-none inline-flex items-center gap-[7px] px-[13px] py-2 rounded-full text-[13px] font-semibold border transition-all whitespace-nowrap"
          :class="filter === 'all'
            ? 'bg-foreground text-background border-foreground'
            : 'bg-card text-muted-foreground border-border'"
          @click="filter = 'all'"
        >
          {{ t('routines.all') }}
          <span class="text-[11.5px] font-bold opacity-70">{{ allTasks.length }}</span>
        </button>
        <button
          v-for="s in STATUSES"
          :key="s"
          class="flex-none inline-flex items-center gap-[7px] px-[13px] py-2 rounded-full text-[13px] font-semibold border transition-all whitespace-nowrap"
          :class="filter === s
            ? 'bg-foreground text-background border-foreground'
            : 'bg-card text-muted-foreground border-border'"
          @click="filter = s"
        >
          {{ STATUS_META[s].label }}
          <span class="text-[11.5px] font-bold opacity-70">{{ chipCounts[s] }}</span>
        </button>
      </div>

      <!-- Add task button -->
      <button
        class="w-full flex items-center justify-center gap-2 py-3 rounded-[13px] mb-3 text-[14.5px] font-semibold transition-colors"
        style="background: var(--d-accent-soft); color: var(--primary)"
        @click="openNew"
      >
        <Plus :size="18" /> {{ t('today.add_task') }}
      </button>

      <!-- Task list -->
      <div v-if="!displayedTasks.length" class="text-center py-12 animate-[fade-in_.4s_both]">
        <p class="text-4xl mb-3">{{ project.icon }}</p>
        <p class="font-bold mb-1">{{ t('projects.empty_projects') }}</p>
        <p class="text-sm text-muted-foreground mb-4">{{ t('projects.empty_hint_project') }}</p>
        <UiButton @click="openNew"><Plus :size="14" class="mr-1" />{{ t('today.add_task') }}</UiButton>
      </div>

      <div class="flex flex-col gap-2 pb-4">
        <div
          v-for="task in displayedTasks"
          :key="task.id"
          class="flex items-center gap-3 px-[14px] py-[13px] bg-card rounded-[15px] border border-border cursor-pointer transition-all"
          @click="openTask(task)"
        >
          <UiCheckCircleBtn
            :done="task.status === 'done'"
            :color="project?.color || 'var(--primary)'"
            @toggle="tasksStore.updateStatus(task.id, task.status === 'done' ? 'todo' : 'done')"
          />
          <div class="flex-1 min-w-0">
            <div
              class="text-[15px] font-semibold leading-snug truncate"
              :class="task.status === 'done' ? 'line-through text-muted-foreground' : ''"
            >{{ task.title }}</div>
            <div class="flex items-center gap-[9px] mt-1 flex-wrap">
              <!-- Status chip (not done/todo) -->
              <span
                v-if="task.status !== 'done' && task.status !== 'todo'"
                class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap"
                :style="{ background: STATUS_META[task.status].bg, color: STATUS_META[task.status].fg }"
              >
                <span class="w-1.5 h-1.5 rounded-full" :style="{ background: STATUS_META[task.status].fg }" />
                {{ STATUS_META[task.status].label }}
              </span>
              <!-- Due date -->
              <span
                v-if="dueDateLabel(task)"
                class="inline-flex items-center gap-1 text-xs font-semibold"
                :class="isTaskOverdue(task) ? 'text-destructive' : 'text-muted-foreground'"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>
                </svg>
                {{ dueDateLabel(task) }}
              </span>
            </div>
          </div>
          <!-- Priority flag -->
          <svg v-if="task.priority === 'high'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--pr-high)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="flex-none">
            <path d="M4 21V4M4 4h11l-1.5 4L15 12H4"/>
          </svg>
        </div>
      </div>
    </div>

    <!-- Modals -->
    <ModalsTaskModal
      :show="showTaskModal"
      :task="selectedTask"
      :default-project-id="id"
      @close="showTaskModal = false"
      @saved="showTaskModal = false"
    />
    <ModalsProjectModal
      :show="showEditProject"
      :project="project ?? null"
      @close="showEditProject = false"
      @saved="showEditProject = false"
    />
  </div>
</template>
