<script setup lang="ts">
import { Plus, MoreHorizontal, ChevronDown } from '@lucide/vue'
import { useTasksStore } from '~/stores/tasks'
import type { Project, Task, TaskStatus } from '~/types'

const props = withDefaults(defineProps<{ project: Project; tasks: Task[]; canEdit?: boolean }>(), {
  canEdit: true,
})
const emit  = defineEmits<{ openTask: [task: Task]; newTask: [] }>()

const { t } = useI18n()
const { formatShort, isOverdue, isToday } = useDate()
const store = useTasksStore()

const moving = ref<Task | null>(null)
// Shelves start closed — the point of Flow is that only "now" and "next" shout.
const shelfOpen = reactive<Record<string, boolean>>({})

function by(status: TaskStatus) {
  return props.tasks.filter(task => task.status === status)
}

const now      = computed(() => by('in_progress'))
// High priority first, then the nearest due date; undated tasks sink to the end.
const next     = computed(() => by('todo').sort((a, b) =>
  Number(b.priority === 'high') - Number(a.priority === 'high')
  || (a.dueDate || 'z').localeCompare(b.dueDate || 'z')))
const waiting  = computed(() => by('blocked'))
const someday  = computed(() => by('backlog'))
const finished = computed(() => [...by('done'), ...by('skipped')])

type Row =
  | { k: 'now-head' }
  | { k: 'next-head' }
  | { k: 'next-empty' }
  | { k: 'calm' }
  | { k: 'pick';  task: Task }
  | { k: 'card';  task: Task; big?: boolean; muted?: boolean }
  | { k: 'shelf'; id: string; title: string; count: number; hint?: string }

function pushShelf(
  out: Row[], id: string, title: string, items: Task[],
  hint?: string, muted?: boolean,
) {
  out.push({ k: 'shelf', id, title, count: items.length, hint })
  if (shelfOpen[id]) for (const task of items) out.push({ k: 'card', task, muted })
}

// The whole view is one flat list of rows: the card markup then lives exactly
// once, and this computed reads top-to-bottom like the layout it describes.
const rows = computed<Row[]>(() => {
  const out: Row[] = [{ k: 'now-head' }]

  if (now.value.length) for (const task of now.value) out.push({ k: 'card', task, big: true })
  else if (next.value.length) out.push({ k: 'pick', task: next.value[0]! })
  else out.push({ k: 'calm' })

  out.push({ k: 'next-head' })
  if (!next.value.length) {
    out.push({ k: 'next-empty' })
  } else {
    // A started task already occupies attention, so the queue shows one less.
    const cut = now.value.length ? 4 : 5
    for (const task of next.value.slice(0, cut)) out.push({ k: 'card', task })
    const rest = next.value.slice(cut)
    if (rest.length) pushShelf(out, 'more', t('board.flow.more'), rest)
  }

  if (waiting.value.length)
    pushShelf(out, 'waiting', t('board.flow.waiting'), waiting.value, waiting.value[0]!.title, true)
  if (someday.value.length)
    pushShelf(out, 'someday', t('board.flow.someday'), someday.value, t('board.flow.someday_hint'), true)
  if (finished.value.length)
    pushShelf(out, 'finished', t('board.flow.finished'), finished.value, t('board.flow.finished_hint', { n: finished.value.length }), true)

  return out
})

function rowKey(row: Row) {
  if (row.k === 'card' || row.k === 'pick') return `${row.k}:${row.task.id}`
  if (row.k === 'shelf') return `shelf:${row.id}`
  return row.k
}

function dueLabel(task: Task) {
  if (!task.dueDate) return null
  return isToday(task.dueDate) ? t('common.today') : formatShort(task.dueDate)
}
function taskOverdue(task: Task) {
  return task.dueDate ? isOverdue(task.dueDate) && task.status !== 'done' : false
}

/** Due date, time, importance and labels in one line. */
function meta(task: Task, big?: boolean) {
  return [
    [dueLabel(task), task.dueTime].filter(Boolean).join(', '),
    task.priority === 'high' ? t('today.important') : '',
    ...task.labels.slice(0, big ? 3 : 2).map(label => `#${label}`),
  ].filter(Boolean).join(' · ')
}

function toggleDone(task: Task) {
  if (!props.canEdit) return
  store.updateStatus(task.id, task.status === 'done' ? 'todo' : 'done')
}
function advanceTask(task: Task, status: TaskStatus) {
  if (!props.canEdit) return
  store.updateStatus(task.id, status)
}
</script>

<template>
  <div>
    <TransitionGroup name="list" tag="div">
    <template v-for="row in rows" :key="rowKey(row)">
      <h2 v-if="row.k === 'now-head'" class="section-title">{{ t('board.flow.now') }}</h2>

      <!-- ── Nothing started, but the queue is not empty ─────────────────── -->
      <div v-else-if="row.k === 'pick'" class="lead">
        <p class="text-muted-foreground">{{ t('board.flow.pick_hint') }}</p>
        <p class="mt-1 text-title font-semibold [overflow-wrap:anywhere]">{{ row.task.title }}</p>
        <div v-if="props.canEdit" class="mt-4 flex flex-wrap items-center gap-2.5">
          <UiButton class="h-11" @click="advanceTask(row.task, 'in_progress')">{{ t('board.act.take_now') }}</UiButton>
          <UiButton class="h-11" variant="ghost" @click="advanceTask(row.task, 'done')">{{ t('board.act.finish') }}</UiButton>
        </div>
      </div>

      <!-- ── Nothing anywhere ───────────────────────────────────────────── -->
      <EmptyState v-else-if="row.k === 'calm'" :title="t('board.flow.calm_title')" :hint="t('board.flow.calm_body')" />

      <!-- ── "Then" heading ─────────────────────────────────────────────── -->
      <div v-else-if="row.k === 'next-head'" class="flex min-h-11 items-center gap-2 pt-5">
        <h2 class="section-title">{{ t('board.flow.next') }}</h2>
        <span class="flex-1 text-muted-foreground">{{ next.length }}</span>
        <button v-if="props.canEdit" class="icon-btn -mr-2.5" :aria-label="t('today.add_task')" :title="t('today.add_task')" @click="emit('newTask')">
          <Plus :size="20" />
        </button>
      </div>

      <p v-else-if="row.k === 'next-empty'" class="text-muted-foreground">{{ t('board.flow.next_empty') }}</p>

      <!-- ── Collapsible shelf header ───────────────────────────────────── -->
      <button
        v-else-if="row.k === 'shelf'"
        class="mt-2 flex min-h-12 w-full items-center gap-2 text-left"
        :aria-expanded="!!shelfOpen[row.id]"
        @click="shelfOpen[row.id] = !shelfOpen[row.id]"
      >
        <span class="section-title flex-none">{{ row.title }}</span>
        <span class="flex-none text-muted-foreground">{{ row.count }}</span>
        <span class="min-w-0 flex-1 truncate text-xs text-muted-foreground">{{ shelfOpen[row.id] ? '' : row.hint }}</span>
        <ChevronDown
          :size="18"
          class="flex-none text-muted-foreground transition-transform duration-200"
          :class="shelfOpen[row.id] ? 'rotate-180' : ''"
        />
      </button>

      <!-- ── Task ───────────────────────────────────────────────────────── -->
      <div v-else class="task" :class="{ lead: row.big }">
        <UiCheckMark
          :done="row.task.status === 'done'"
          :label="row.task.title"
          :disabled="!props.canEdit"
          @toggle="toggleDone(row.task)"
        />
        <button type="button" class="min-w-0 flex-1 py-3 text-left" @click="emit('openTask', row.task)">
          <span
            class="block [overflow-wrap:anywhere]"
            :class="[row.big ? 'text-title font-semibold' : '', row.muted ? 'text-muted-foreground' : '']"
          >{{ row.task.title }}</span>
          <span v-if="row.big && row.task.description" class="mt-1.5 block text-muted-foreground">{{ row.task.description }}</span>
          <span v-if="meta(row.task, row.big)" class="mt-0.5 block text-xs" :class="taskOverdue(row.task) ? 'text-destructive' : 'text-muted-foreground'">
            {{ meta(row.task, row.big) }}
          </span>
        </button>
        <button v-if="props.canEdit" class="icon-btn -mr-2.5" :aria-label="t('board.move.title')" :title="t('board.move.title')" @click="moving = row.task">
          <MoreHorizontal :size="20" />
        </button>
      </div>
    </template>
    </TransitionGroup>

    <BoardMoveSheet
      :can-edit="props.canEdit"
      :task="moving"
      @close="moving = null"
      @open-task="emit('openTask', $event)"
    />
  </div>
</template>

<style scoped>
.task { display: flex; align-items: flex-start; margin-left: -12px; }
.task + .task { border-top: 1px solid var(--border); }
.lead { padding-top: 4px; }
/* The mark lines up with the first line of the larger title. */
.task.lead > :first-child { height: 56px; }
</style>
