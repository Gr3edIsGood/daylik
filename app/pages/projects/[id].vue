<script setup lang="ts">
import { ArrowUpDown, ChevronLeft, Download, MoreHorizontal, Plus, UserPlus } from '@lucide/vue'
import { useProjectsStore } from '~/stores/projects'
import { useTasksStore }    from '~/stores/tasks'
import { loadBoardSort, orderBoardTasks, saveBoardSort, type BoardSort } from '~/lib/taskOrder'
import type { Task, TaskStatus } from '~/types'

const route         = useRoute()
const projectsStore = useProjectsStore()
const tasksStore    = useTasksStore()
const { session }   = useUserSession()
const { t }         = useI18n()
const projectLabel  = useProjectLabel()
const recurrenceLabel = useRecurrenceLabel()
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

const viewOptions = computed(() => [
  { value: 'flow'  as const, label: t('board.view.flow') },
  { value: 'path'  as const, label: t('board.view.path') },
  { value: 'board' as const, label: t('board.view.board') },
])

const STATUSES: TaskStatus[] = ['backlog', 'todo', 'in_progress', 'blocked', 'done', 'skipped']
const filter = ref<TaskStatus | 'all'>('all')
const boardSort = ref<BoardSort>('original')
const userId = computed(() => (session.value?.user as { id?: string } | undefined)?.id)

watch([userId, id], ([uid, projectId]) => {
  boardSort.value = uid ? loadBoardSort(uid, projectId) : 'original'
}, { immediate: true })

function setBoardSort(next: BoardSort) {
  boardSort.value = next
  if (userId.value) saveBoardSort(userId.value, id.value, next)
}

// `short` stands in for the full name where the control shares a phone's width with the tabs.
const sortOptions = computed(() => [
  { value: 'original' as const, label: t('board.sort.original'), short: t('board.sort.originalShort') },
  { value: 'dueDate'  as const, label: t('task.due_date'),       short: t('task.due_date') },
  { value: 'priority' as const, label: t('board.sort.priority'), short: t('task.priority') },
])
const currentSort = computed(() => sortOptions.value.find(o => o.value === boardSort.value)!)
// The closing menu hands focus back by script, and browsers draw the focus ring for
// that even after a mouse or a finger. Keep the ring for the keyboard only.
const sortByPointer = ref(false)

const allTasks = computed(() => tasksStore.byProject(id.value))
const boardTasks = computed(() => orderBoardTasks(allTasks.value, boardSort.value))

const chipCounts = computed(() =>
  Object.fromEntries(STATUSES.map(s => [s, allTasks.value.filter(t => t.status === s).length])),
)

const displayedTasks = computed(() =>
  filter.value === 'all' ? boardTasks.value : byStatus(filter.value),
)

const openCount = computed(() => tasksStore.openByProject(id.value).length)
const doneCount = computed(() => tasksStore.completedByProject(id.value).length)
const total     = computed(() => openCount.value + doneCount.value)

function byStatus(s: TaskStatus) { return boardTasks.value.filter(t => t.status === s) }

// Desktop: drag state
const drag = ref<{ id: string | null; over: TaskStatus | null }>({ id: null, over: null })
function onDragStart(e: DragEvent, task: Task) {
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
  drag.value = { id: task.id, over: task.status }
}
function onDragEnd() { drag.value = { id: null, over: null } }
function onDragOver(e: DragEvent, st: TaskStatus) {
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

/** Due date, time and repeat of a task in one line. */
function taskMeta(task: Task) {
  return [
    [dueDateLabel(task), task.dueTime].filter(Boolean).join(', '),
    recurrenceLabel(task),
    task.priority === 'high' ? t('today.important') : '',
  ].filter(Boolean).join(' · ')
}
</script>

<template>
  <LayoutPageShell v-if="!project" :title="t('projects.not_found')">
    <UiButton @click="navigateTo('/projects')">{{ t('common.back') }}</UiButton>
  </LayoutPageShell>

  <LayoutPageShell
    v-else
    :title="projectLabel(project)"
    :subtitle="isInbox(project) ? undefined : project.description"
    :width="view === 'board' && isDesktop ? 1880 : 680"
  >
    <template #before>
      <div class="flex items-center gap-1">
        <NuxtLink to="/projects" class="back">
          <ChevronLeft :size="18" aria-hidden="true" />{{ t('projects.title') }}
        </NuxtLink>
        <button class="icon-btn" :aria-label="t('projects.export_project')" :title="t('projects.export_project')" @click="exportProject">
          <Download :size="20" />
        </button>
        <template v-if="isOwner">
          <button class="icon-btn" :aria-label="t('share.title')" :title="t('share.title')" @click="showShare = true">
            <UserPlus :size="20" />
          </button>
          <button class="icon-btn -mr-2.5" :aria-label="t('project.edit')" :title="t('project.edit')" @click="showEditProject = true">
            <MoreHorizontal :size="20" />
          </button>
        </template>
      </div>
    </template>

    <template #toolbar>
      <div class="mt-4 max-w-[680px]">
        <template v-if="total">
          <p class="text-xs text-muted-foreground">{{ t('today.all_done_hint', { done: doneCount, total }) }}</p>
          <div class="mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--track)]" aria-hidden="true">
            <div class="progress h-full rounded-full" :style="{ transform: `translateX(${(doneCount / total) * 100 - 100}%)`, background: project.color }" />
          </div>
        </template>
        <p v-if="project.isShared" class="mt-2 text-xs text-muted-foreground">
          {{ t('share.shared_by') }} {{ project.shareOwnerName }} · {{ t(`share.permission.${project.sharePermission}`) }}
        </p>
        <!-- Tabs and sort share one line, so their hairlines read as a single rule.
             With large text on a phone the sort takes a full line of its own.
             On the narrowest phones the gap between tabs shrinks as the text grows. -->
        <div class="mt-2 flex flex-wrap">
          <div class="tab-strip max-w-full flex-[999_0_auto] max-[359px]:gap-[calc(24px-0.5rem)]">
            <button v-for="opt in viewOptions" :key="opt.value" :aria-pressed="view === opt.value" @click="setView(opt.value)">{{ opt.label }}</button>
          </div>
          <div v-if="view === 'board'" class="flex flex-[1_0_auto] flex-col items-end border-b">
            <!-- Holds the width of the longest name, so a choice never moves the sort to another line -->
            <div class="invisible h-0 overflow-hidden whitespace-nowrap pr-[calc(14px+0.875rem)] text-xs" aria-hidden="true">
              <div v-for="opt in sortOptions" :key="opt.value">
                <span class="min-[480px]:hidden">{{ opt.short }}</span>
                <span class="max-[479px]:hidden">{{ opt.label }}</span>
              </div>
            </div>
            <UiSelect :model-value="boardSort" @update:model-value="setBoardSort($event as BoardSort)">
              <UiSelectTrigger
                class="sort-trigger -mr-2 h-11 w-auto gap-1.5 border-0 bg-transparent px-2 py-0 text-xs text-muted-foreground focus-visible:-outline-offset-2"
                :aria-label="`${t('board.sort.label')}: ${currentSort.label}`"
                :title="t('board.sort.label')"
                :data-pointer="sortByPointer || undefined"
                @pointerdown="sortByPointer = true"
                @keydown="sortByPointer = false"
                @blur="sortByPointer = false"
              >
                <span class="min-[480px]:hidden">{{ currentSort.short }}</span>
                <span class="max-[479px]:hidden">{{ currentSort.label }}</span>
                <template #icon><ArrowUpDown :size="14" class="flex-none" /></template>
              </UiSelectTrigger>
              <UiSelectContent
                align="end"
                class="max-w-[var(--reka-select-content-available-width)] shadow-[var(--shadow-pop)]"
                @pointerdown="sortByPointer = true"
                @keydown="sortByPointer = false"
              >
                <UiSelectItem v-for="opt in sortOptions" :key="opt.value" :value="opt.value" class="min-h-11 pr-3 min-[900px]:min-h-9">{{ opt.label }}</UiSelectItem>
              </UiSelectContent>
            </UiSelect>
          </div>
        </div>
      </div>
    </template>

    <!-- ── Board on wide screens: status columns with drag and drop ────────── -->
    <div v-if="view === 'board' && isDesktop" class="board">
      <section
        v-for="st in STATUSES"
        :key="st"
        class="column"
        :class="{ over: drag.id && drag.over === st }"
        @dragover="onDragOver($event, st)"
        @drop="onDrop(st)"
      >
        <div class="flex items-center gap-2 pl-3">
          <h2 class="section-title">{{ t(`task.statuses.${st}`) }}</h2>
          <span class="flex-1 text-muted-foreground">{{ chipCounts[st] }}</span>
          <button v-if="canEdit" class="icon-btn" :aria-label="t('today.add_task')" :title="t('today.add_task')" @click="openNewWithStatus(st)">
            <Plus :size="18" />
          </button>
        </div>
        <TransitionGroup name="list" tag="div" class="flex flex-col gap-2 overflow-y-auto p-2 pt-0">
          <!-- Not a <button>: Firefox does not start a drag from one. -->
          <div
            v-for="task in byStatus(st)"
            :key="task.id"
            role="button"
            tabindex="0"
            class="card"
            :class="{ dragged: drag.id === task.id }"
            :draggable="canEdit"
            @dragstart="onDragStart($event, task)"
            @dragend="onDragEnd"
            @click="openTask(task)"
            @keydown.enter="openTask(task)"
          >
            <span class="block [overflow-wrap:anywhere]" :class="task.status === 'done' ? 'text-muted-foreground' : ''">{{ task.title }}</span>
            <span v-if="taskMeta(task)" class="mt-1 block text-xs" :class="isTaskOverdue(task) ? 'text-destructive' : 'text-muted-foreground'">{{ taskMeta(task) }}</span>
            <span v-if="task.labels.length" class="mt-1 block text-xs text-muted-foreground">{{ task.labels.slice(0, 3).map(l => `#${l}`).join(' ') }}</span>
          </div>
        </TransitionGroup>
      </section>
    </div>

    <!-- ── Board on phones: one status at a time ───────────────────────────── -->
    <template v-else-if="view === 'board'">
      <div class="tab-strip">
        <button :aria-pressed="filter === 'all'" @click="filter = 'all'">{{ t('routines.all') }} {{ allTasks.length }}</button>
        <button v-for="s in STATUSES" :key="s" :aria-pressed="filter === s" @click="filter = s">{{ t(`task.statuses.${s}`) }} {{ chipCounts[s] }}</button>
      </div>
      <ul v-if="displayedTasks.length" class="rows">
        <li v-for="task in displayedTasks" :key="task.id" class="-ml-3 flex items-start">
          <UiCheckMark
            :done="task.status === 'done'"
            :label="task.title"
            :disabled="!canEdit"
            @toggle="tasksStore.updateStatus(task.id, task.status === 'done' ? 'todo' : 'done')"
          />
          <button type="button" class="min-w-0 flex-1 py-3 text-left" @click="openTask(task)">
            <span class="block [overflow-wrap:anywhere]" :class="task.status === 'done' ? 'text-muted-foreground' : ''">{{ task.title }}</span>
            <span class="block text-xs text-muted-foreground">
              {{ t(`task.statuses.${task.status}`) }}<span v-if="taskMeta(task)" :class="isTaskOverdue(task) ? 'text-destructive' : ''"> · {{ taskMeta(task) }}</span>
            </span>
          </button>
        </li>
      </ul>
      <EmptyState v-else :title="t('projects.no_tasks')" />
      <UiButton v-if="canEdit" variant="outline" class="mt-5" @click="openNewWithStatus(filter === 'all' ? 'todo' : filter)">
        <Plus /> {{ t('today.add_task') }}
      </UiButton>
    </template>

    <BoardFlowView
      v-else-if="view === 'flow'"
      :project="project"
      :tasks="allTasks"
      :can-edit="canEdit"
      @open-task="openTask"
      @new-task="openNewWithStatus('todo')"
    />
    <BoardPathView
      v-else
      :project="project"
      :tasks="allTasks"
      :can-edit="canEdit"
      @open-task="openTask"
      @new-task="openNewWithStatus('todo')"
    />

    <ModalsTaskModal
      :show="showTaskModal"
      :task="selectedTask"
      :default-project-id="id"
      :default-status="newTaskStatus"
      @close="showTaskModal = false; newTaskStatus = undefined"
      @saved="showTaskModal = false; newTaskStatus = undefined"
    />
    <template v-if="isOwner">
      <ModalsProjectModal
        :show="showEditProject"
        :project="project"
        @close="showEditProject = false"
        @saved="showEditProject = false"
      />
      <ModalsShareProjectModal
        :show="showShare"
        :project-id="id"
        :project-name="project.name"
        @close="showShare = false"
      />
    </template>
  </LayoutPageShell>
</template>

<style scoped>
.back {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-height: 44px;
  margin: 0 auto 0 -5px;
  color: var(--muted-foreground);
}
.sort-trigger { transition: color 150ms ease; }
.sort-trigger[data-state="open"] { color: var(--foreground); }
.sort-trigger[data-pointer] { outline: none; }
.progress { transition: transform 300ms var(--ease-out); }
.board { display: flex; align-items: flex-start; gap: 12px; overflow-x: auto; padding-bottom: 12px; }
.column {
  display: flex;
  flex: 1 0 260px;
  flex-direction: column;
  max-width: 320px;
  max-height: max(320px, calc(100dvh - 380px));
  border-radius: var(--radius-2xl);
  background: var(--secondary);
}
.column.over { background: var(--accent); }
.card {
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--background);
  cursor: pointer;
  transition: border-color 150ms ease, opacity 150ms ease, transform 200ms var(--ease-out);
}
.card.dragged { opacity: 0.4; }
@media (hover: hover) and (pointer: fine) {
  .back:hover, .sort-trigger:hover { color: var(--foreground); }
  .card:hover { border-color: var(--control); }
}
@media (prefers-reduced-motion: reduce) {
  .progress { transition: none; }
  .card { transition-property: border-color, opacity; }
}
</style>
