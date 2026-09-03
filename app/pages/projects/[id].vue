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
const isDesktop = useIsDesktop()

const id      = computed(() => route.params.id as string)
const project = computed(() => projectsStore.byId(id.value))

// ── Sharing ───────────────────────────────────────────────────────────────────
const isOwner     = computed(() => !project.value?.isShared)
const canEdit     = computed(() => project.value?.sharePermission !== 'view')
const showShare   = ref(false)

// ── View mode ─────────────────────────────────────────────────────────────────
// Flow / Trail / Board are three readings of the same tasks; the choice is a
// personal habit, so it outlives the page.
type ProjectView = 'flow' | 'path' | 'board'
const VIEW_KEY = 'daylik:projectView'
const view = ref<ProjectView>('flow')

onMounted(() => {
  const stored = localStorage.getItem(VIEW_KEY) as ProjectView | null
  if (stored === 'flow' || stored === 'path' || stored === 'board') view.value = stored
})

function setView(next: ProjectView) {
  view.value = next
  localStorage.setItem(VIEW_KEY, next)
}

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

const openCount = computed(() => tasksStore.openByProject(id.value).length)
const doneCount = computed(() => tasksStore.completedByProject(id.value).length)
const total     = computed(() => openCount.value + doneCount.value)
const pct       = computed(() => total.value ? Math.round((doneCount.value / total.value) * 100) : 0)

// Desktop: tasks grouped by status
function byStatus(s: TaskStatus) { return allTasks.value.filter(t => t.status === s) }

// Desktop: drag state
const drag = ref<{ id: string | null; over: string | null }>({ id: null, over: null })
function onDragStart(e: DragEvent, task: Task) {
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
  drag.value = { id: task.id, over: task.status }
}
function onDragEnd() { drag.value = { id: null, over: null } }
function onDragOver(e: DragEvent, st: string) {
  e.preventDefault()
  if (drag.value.over !== st) drag.value = { ...drag.value, over: st }
}
function onDrop(st: TaskStatus) {
  if (drag.value.id) tasksStore.updateStatus(drag.value.id, st)
  drag.value = { id: null, over: null }
}

// Modal state
const showTaskModal   = ref(false)
const selectedTask    = ref<Task | null>(null)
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

function openNew(defaultStatus?: TaskStatus) {
  selectedTask.value = null; showTaskModal.value = true
  if (defaultStatus) nextTick(() => { /* passed via defaultStatus prop */ })
}
const newTaskStatus = ref<TaskStatus | undefined>()
function openNewWithStatus(s: TaskStatus) {
  newTaskStatus.value = s; selectedTask.value = null; showTaskModal.value = true
}
function openTask(task: Task) {
  newTaskStatus.value = undefined; selectedTask.value = task; showTaskModal.value = true
}

function dueDateLabel(task: Task) {
  if (!task.dueDate) return null
  if (isToday(task.dueDate)) return t('common.today')
  return formatShort(task.dueDate)
}
function isTaskOverdue(task: Task) {
  return task.dueDate ? isOverdue(task.dueDate) && task.status !== 'done' : false
}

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
  <!-- ═══════════════════════════════════════════════════════════
       DESKTOP — Kanban board
       ═══════════════════════════════════════════════════════════ -->
  <template v-if="isDesktop">
    <div class="db-wrap">
      <!-- Board header -->
      <div class="db-header">
        <button class="db-back-btn" @click="navigateTo('/projects')">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>
          {{ t('projects.title') }}
        </button>

        <div v-if="project" style="display: flex; align-items: center; gap: 16px;">
          <!-- Project badge -->
          <div
            style="width: 52px; height: 52px; border-radius: 15px; display: grid; place-items: center; font-size: 24px; flex: none;"
            :style="{ background: `color-mix(in oklab, ${project.color} 16%, var(--card))`, border: `1px solid color-mix(in oklab, ${project.color} 28%, transparent)` }"
          >{{ project.icon }}</div>

          <!-- Name + desc -->
          <div style="flex: 1; min-width: 0;">
            <div style="display: flex; align-items: center; gap: 10px;">
              <h1 style="margin: 0; font-size: 25px; font-weight: 800; letter-spacing: -.02em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0;">{{ project.name }}</h1>
              <svg v-if="project.status === 'paused'" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--muted-foreground)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex: none;">
                <rect x="7" y="5" width="3.5" height="14" rx="1"/><rect x="13.5" y="5" width="3.5" height="14" rx="1"/>
              </svg>
            </div>
            <div v-if="project.description" style="font-size: 13.5px; color: var(--muted-foreground); margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">{{ project.description }}</div>
          </div>

          <!-- Progress mini -->
          <div style="width: 220px; flex: none;">
            <div style="display: flex; justify-content: space-between; font-size: 12.5px; font-weight: 600; margin-bottom: 7px;">
              <span style="color: var(--muted-foreground);">{{ doneCount }} / {{ total }} {{ t('task.statuses.done').toLowerCase() }}</span>
              <span :style="{ color: project.color }">{{ pct }}%</span>
            </div>
            <div style="height: 6px; border-radius: 99px; overflow: hidden; background: var(--ring-track);">
              <div style="height: 100%; border-radius: 99px; transition: width .6s cubic-bezier(.2,.8,.2,1);"
                :style="{ width: pct + '%', background: project.color }" />
            </div>
          </div>

          <!-- Shared-by badge -->
          <div v-if="project.isShared" class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-secondary border border-border text-xs font-semibold text-muted-foreground flex-none">
            <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
            {{ project.shareOwnerName }}
            <span class="px-1.5 py-0.5 rounded-md text-[10px]"
              :class="project.sharePermission === 'edit' ? 'bg-primary/10 text-primary' : 'bg-secondary text-muted-foreground'">
              {{ t(`share.permission.${project.sharePermission}`) }}
            </span>
          </div>

          <BoardViewSwitch :model-value="view" @update:model-value="setView" />

          <!-- Edit + export + share -->
          <button class="db-icon-btn" @click="exportProject" :title="t('projects.export_project')">
            <Download :size="17" />
          </button>
          <button v-if="isOwner" class="db-icon-btn" :title="t('share.title')" @click="showShare = true">
            <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
          </button>
          <button v-if="isOwner" class="db-icon-btn" @click="showEditProject = true">
            <MoreHorizontal :size="17" />
          </button>
        </div>
      </div>

      <!-- Kanban board -->
      <div v-if="view === 'board'" class="db-board scrollbar-none">
        <div
          v-for="st in STATUSES"
          :key="st"
          class="db-col"
          :class="drag.id && drag.over === st ? 'db-col--over' : ''"
          :style="drag.id && drag.over === st
            ? 'background: var(--accent); border-color: var(--primary);'
            : ''"
          @dragover="onDragOver($event, st)"
          @drop="onDrop(st as TaskStatus)"
        >
          <!-- Column header -->
          <div style="display: flex; align-items: center; gap: 8px; padding: 13px 14px 10px;">
            <span
              style="width: 9px; height: 9px; border-radius: 99px; flex: none;"
              :style="{ background: STATUS_META[st].fg }"
            />
            <span style="font-size: 13.5px; font-weight: 700; white-space: nowrap;">{{ STATUS_META[st].label }}</span>
            <span style="font-size: 12px; font-weight: 700; color: var(--muted-foreground);">{{ byStatus(st as TaskStatus).length }}</span>
            <div style="flex: 1;" />
            <button v-if="canEdit" class="db-col-add-btn" @click="openNewWithStatus(st as TaskStatus)">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>
            </button>
          </div>

          <!-- Cards -->
          <div style="flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 9px; padding: 2px 10px 12px; overflow-y: auto;">
            <div
              v-for="task in byStatus(st as TaskStatus)"
              :key="task.id"
              class="db-card"
              :style="drag.id === task.id ? 'opacity: 0.4;' : ''"
              :draggable="canEdit"
              @dragstart="onDragStart($event, task)"
              @dragend="onDragEnd"
              @click="openTask(task)"
            >
              <div style="font-size: 14px; font-weight: 600; line-height: 1.35;"
                :style="task.status === 'done' ? 'text-decoration: line-through; color: var(--muted-foreground);' : 'color: var(--foreground);'"
              >{{ task.title }}</div>

              <!-- Labels -->
              <div v-if="task.labels && task.labels.length" style="display: flex; flex-wrap: wrap; gap: 5px; margin-top: 9px;">
                <span
                  v-for="l in task.labels.slice(0, 3)" :key="l"
                  style="font-size: 11px; font-weight: 600; color: var(--muted-foreground); background: var(--secondary); border: 1px solid var(--border); border-radius: 6px; padding: 2px 7px;"
                >#{{ l }}</span>
              </div>

              <!-- Due + priority -->
              <div v-if="dueDateLabel(task) || task.priority === 'high'" style="display: flex; align-items: center; gap: 10px; margin-top: 10px;">
                <span
                  v-if="dueDateLabel(task)"
                  style="display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 600;"
                  :style="isTaskOverdue(task) ? 'color: var(--pr-high)' : 'color: var(--muted-foreground)'"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
                  {{ dueDateLabel(task) }}<template v-if="task.dueTime"> · {{ task.dueTime }}</template>
                </span>
                <div style="flex: 1;" />
                <!-- recurrence indicator -->
                <svg v-if="task.recurrence" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--muted-foreground)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" :title="task.recurrence">
                  <polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/>
                  <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
                </svg>
                <svg v-if="task.priority === 'high'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--pr-high)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M4 21V4M4 4h11l-1.5 4L15 12H4"/>
                </svg>
              </div>
            </div>

            <!-- Add task in column (hidden for view-only shared projects) -->
            <button v-if="canEdit" class="db-col-new-btn" @click="openNewWithStatus(st as TaskStatus)">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>
              {{ t('today.add_task') }}
            </button>
          </div>
        </div>
      </div>

      <div v-else class="db-alt scrollbar-none">
        <!-- Flow / Trail — the same tasks, read as a day instead of columns -->
        <BoardFlowView
          v-if="project && view === 'flow'"
          :project="project"
          :tasks="allTasks"
          :can-edit="canEdit"
          @open-task="openTask"
          @new-task="openNewWithStatus('todo')"
        />
        <BoardPathView
          v-else-if="project"
          :project="project"
          :tasks="allTasks"
          :can-edit="canEdit"
          @open-task="openTask"
          @new-task="openNewWithStatus('todo')"
        />
      </div>
    </div>

    <ModalsTaskModal
      :show="showTaskModal"
      :task="selectedTask"
      :default-project-id="id"
      :default-status="newTaskStatus"
      @close="showTaskModal = false; newTaskStatus = undefined"
      @saved="showTaskModal = false; newTaskStatus = undefined"
    />
    <ModalsProjectModal
      v-if="isOwner"
      :show="showEditProject"
      :project="project ?? null"
      @close="showEditProject = false"
      @saved="showEditProject = false"
    />
    <ModalsShareProjectModal
      v-if="project && isOwner"
      :show="showShare"
      :project-id="id"
      :project-name="project.name"
      @close="showShare = false"
    />
  </template>

  <!-- ═══════════════════════════════════════════════════════════
       MOBILE
       ═══════════════════════════════════════════════════════════ -->
  <template v-else>
    <div class="pb-nav">
      <!-- Header -->
      <div
        class="sticky top-0 z-30 px-[18px]"
        style="padding-top: calc(8px + env(safe-area-inset-top)); padding-bottom: 14px;
               background: color-mix(in oklab, var(--background) 92%, transparent);
               backdrop-filter: blur(12px);"
      >
        <div class="flex items-center gap-2 mb-4">
          <button
            class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border"
            @click="navigateTo('/projects')"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>
          </button>
          <BoardViewSwitch compact :model-value="view" @update:model-value="setView" />
          <div class="flex-1" />
          <button
            class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border"
            :title="t('projects.export_project')"
            @click="exportProject"
          >
            <Download :size="16" />
          </button>
          <button
            v-if="isOwner"
            class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border"
            :title="t('share.title')"
            @click="showShare = true"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
          </button>
          <button
            v-if="isOwner"
            class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border"
            @click="showEditProject = true"
          >
            <MoreHorizontal :size="16" />
          </button>
        </div>

        <div v-if="project" class="flex items-center gap-[14px] mb-3">
          <div
            class="w-[54px] h-[54px] rounded-[16px] grid place-items-center text-[26px] flex-none"
            :style="{ background: `color-mix(in oklab, ${project.color} 16%, var(--card))`, border: `1px solid color-mix(in oklab, ${project.color} 28%, transparent)` }"
          >{{ project.icon }}</div>
          <div class="flex-1 min-w-0">
            <h1 class="text-[23px] font-extrabold tracking-tight leading-tight">{{ project.name }}</h1>
            <div v-if="project.description" class="text-xs text-muted-foreground mt-0.5">{{ project.description }}</div>
          </div>
        </div>

        <div class="flex items-center gap-3 mb-1">
          <div class="flex-1 h-[6px] rounded-full overflow-hidden" style="background: var(--ring-track)">
            <div class="h-full rounded-full"
              :style="{ width: pct + '%', background: project?.color || 'var(--primary)', transition: 'width .6s cubic-bezier(.2,.8,.2,1)' }" />
          </div>
          <span class="text-[13px] font-bold flex-none" :style="{ color: project?.color || 'var(--primary)' }">{{ pct }}%</span>
        </div>
        <div class="text-[12.5px] text-muted-foreground font-semibold">
          {{ doneCount }} / {{ total }} {{ t('task.statuses.done').toLowerCase() }}
        </div>
      </div>

      <div v-if="!project" class="px-4 py-10 text-center">
        <p class="text-muted-foreground mb-4">{{ t('projects.not_found') }}</p>
        <UiButton @click="navigateTo('/projects')">{{ t('common.back') }}</UiButton>
      </div>

      <div v-else class="px-[18px]">
        <div v-if="view === 'board'" class="flex gap-2 overflow-x-auto scrollbar-none py-[10px] -mx-[18px] px-[18px]">
          <button
            class="flex-none inline-flex items-center gap-[7px] px-[13px] py-2 rounded-full text-[13px] font-semibold border transition-all whitespace-nowrap"
            :class="filter === 'all' ? 'bg-foreground text-background border-foreground' : 'bg-card text-muted-foreground border-border'"
            @click="filter = 'all'"
          >
            {{ t('routines.all') }}
            <span class="text-[11.5px] font-bold opacity-70">{{ allTasks.length }}</span>
          </button>
          <button
            v-for="s in STATUSES" :key="s"
            class="flex-none inline-flex items-center gap-[7px] px-[13px] py-2 rounded-full text-[13px] font-semibold border transition-all whitespace-nowrap"
            :class="filter === s ? 'bg-foreground text-background border-foreground' : 'bg-card text-muted-foreground border-border'"
            @click="filter = s"
          >
            {{ STATUS_META[s].label }}
            <span class="text-[11.5px] font-bold opacity-70">{{ chipCounts[s] }}</span>
          </button>
        </div>

        <!-- Shared-by badge (mobile) -->
        <div v-if="project.isShared" class="flex items-center gap-2 px-3 py-2 rounded-xl bg-secondary border border-border mb-3 text-xs text-muted-foreground font-medium">
          <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>
          {{ t('share.shared_by') }} {{ project.shareOwnerName }}
          <span class="ml-auto px-2 py-0.5 rounded-md text-[10px]"
            :class="project.sharePermission === 'edit' ? 'bg-primary/10 text-primary' : 'bg-secondary text-muted-foreground'">
            {{ t(`share.permission.${project.sharePermission}`) }}
          </span>
        </div>

        <button
          v-if="canEdit && view === 'board'"
          class="w-full flex items-center justify-center gap-2 py-3 rounded-[13px] mb-3 text-[14.5px] font-semibold transition-colors"
          style="background: var(--d-accent-soft); color: var(--primary)"
          @click="openNew()"
        >
          <Plus :size="18" /> {{ t('today.add_task') }}
        </button>

        <div v-if="view === 'board' && !displayedTasks.length" class="text-center py-12 animate-[fade-in_.4s_both]">
          <p class="text-4xl mb-3">{{ project.icon }}</p>
          <p class="font-bold mb-1">{{ t('projects.empty_projects') }}</p>
          <p class="text-sm text-muted-foreground mb-4">{{ t('projects.empty_hint_project') }}</p>
          <UiButton v-if="canEdit" @click="openNew()"><Plus :size="14" class="mr-1" />{{ t('today.add_task') }}</UiButton>
        </div>

        <div v-if="view === 'board'" class="flex flex-col gap-2 pb-4">
          <div
            v-for="task in displayedTasks" :key="task.id"
            class="flex items-center gap-3 px-[14px] py-[13px] bg-card rounded-[15px] border border-border cursor-pointer transition-all"
            @click="openTask(task)"
          >
            <UiCheckCircleBtn
              :done="task.status === 'done'"
              :color="project?.color || 'var(--primary)'"
              :disabled="!canEdit"
              @toggle="canEdit && tasksStore.updateStatus(task.id, task.status === 'done' ? 'todo' : 'done')"
            />
            <div class="flex-1 min-w-0">
              <div
                class="text-[15px] font-semibold leading-snug truncate"
                :class="task.status === 'done' ? 'line-through text-muted-foreground' : ''"
              >{{ task.title }}</div>
              <div class="flex items-center gap-[9px] mt-1 flex-wrap">
                <span
                  v-if="task.status !== 'done' && task.status !== 'todo'"
                  class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap"
                  :style="{ background: STATUS_META[task.status].bg, color: STATUS_META[task.status].fg }"
                >
                  <span class="w-1.5 h-1.5 rounded-full" :style="{ background: STATUS_META[task.status].fg }" />
                  {{ STATUS_META[task.status].label }}
                </span>
                <span
                  v-if="dueDateLabel(task)"
                  class="inline-flex items-center gap-1 text-xs font-semibold"
                  :class="isTaskOverdue(task) ? 'text-destructive' : 'text-muted-foreground'"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
                  {{ dueDateLabel(task) }}
                </span>
              </div>
            </div>
            <svg v-if="task.recurrence" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--muted-foreground)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="flex-none opacity-70">
              <polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/>
              <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
            </svg>
            <svg v-if="task.priority === 'high'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--pr-high)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="flex-none">
              <path d="M4 21V4M4 4h11l-1.5 4L15 12H4"/>
            </svg>
          </div>
        </div>

        <BoardFlowView
          v-if="view === 'flow'"
          class="pb-4"
          :project="project"
          :tasks="allTasks"
          :can-edit="canEdit"
          @open-task="openTask"
          @new-task="openNewWithStatus('todo')"
        />
        <BoardPathView
          v-else-if="view === 'path'"
          class="pb-4"
          :project="project"
          :tasks="allTasks"
          :can-edit="canEdit"
          @open-task="openTask"
          @new-task="openNewWithStatus('todo')"
        />
      </div>

      <ModalsTaskModal
        :show="showTaskModal"
        :task="selectedTask"
        :default-project-id="id"
        :default-status="newTaskStatus"
        @close="showTaskModal = false; newTaskStatus = undefined"
        @saved="showTaskModal = false; newTaskStatus = undefined"
      />
      <ModalsProjectModal
        v-if="isOwner"
        :show="showEditProject"
        :project="project ?? null"
        @close="showEditProject = false"
        @saved="showEditProject = false"
      />
      <ModalsShareProjectModal
        v-if="project && isOwner"
        :show="showShare"
        :project-id="id"
        :project-name="project.name"
        @close="showShare = false"
      />
    </div>
  </template>
</template>

<style scoped>
/* ── Desktop board ──────────────────────────────────────────────────────── */
.db-wrap { display: flex; flex-direction: column; height: 100%; overflow: hidden; }

.db-header {
  padding: 22px 32px 16px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.db-back-btn {
  display: inline-flex; align-items: center; gap: 6px;
  font-size: 13px; font-weight: 600; color: var(--muted-foreground);
  margin-bottom: 14px; transition: color .15s;
}
.db-back-btn:hover { color: var(--foreground); }

.db-icon-btn {
  width: 36px; height: 36px; border-radius: 10px;
  display: grid; place-items: center;
  color: var(--muted-foreground); background: transparent;
  border: 1px solid var(--border); transition: background .15s, color .15s;
}
.db-icon-btn:hover { background: var(--secondary); color: var(--foreground); }

/* Kanban scroll area */
.db-board {
  flex: 1; min-height: 0;
  overflow-x: auto; overflow-y: hidden;
  display: flex; gap: 14px;
  padding: 18px 32px 26px;
  align-items: stretch;
}

/* Flow / Trail scroll area — a single centred column instead of columns */
.db-alt {
  flex: 1; min-height: 0;
  overflow-y: auto;
  padding: 18px 32px 26px;
}

.db-col {
  width: 286px; flex: none;
  display: flex; flex-direction: column; min-height: 0;
  border-radius: 16px; background: var(--secondary);
  border: 1.5px solid var(--border);
  transition: background .15s, border-color .15s;
}
.db-col--over { background: var(--accent); border-color: var(--primary); }

.db-col-add-btn {
  width: 26px; height: 26px; border-radius: 8px;
  display: grid; place-items: center;
  color: var(--muted-foreground); background: transparent;
  transition: background .15s, color .15s;
}
.db-col-add-btn:hover { background: var(--card); color: var(--foreground); }

/* Task card */
.db-card {
  background: var(--card); border: 1px solid var(--border);
  border-radius: 13px; padding: 11px 12px;
  cursor: pointer; box-shadow: var(--shadow-card);
  transition: opacity .15s, border-color .15s;
}
.db-card:hover { border-color: var(--input); }

/* Add task ghost button */
.db-col-new-btn {
  display: flex; align-items: center; justify-content: center; gap: 7px;
  padding: 9px 10px; border-radius: 10px;
  font-size: 13px; font-weight: 600; color: var(--muted-foreground);
  border: 1px dashed var(--input); flex-shrink: 0;
  transition: color .15s, border-color .15s;
}
.db-col-new-btn:hover { color: var(--primary); border-color: var(--primary); }
</style>
