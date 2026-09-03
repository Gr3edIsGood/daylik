<script setup lang="ts">
import { Plus, Clock, Flag, MoreHorizontal, ChevronDown, Sparkles, Check } from '@lucide/vue'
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
  | { k: 'shelf'; id: string; title: string; count: number; tone: string; hint?: string }

function pushShelf(
  out: Row[], id: string, title: string, items: Task[], tone: string,
  hint?: string, muted?: boolean,
) {
  out.push({ k: 'shelf', id, title, count: items.length, tone, hint })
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
    if (rest.length) pushShelf(out, 'more', t('board.flow.more'), rest, 'var(--st-todo-fg)')
  }

  if (waiting.value.length)
    pushShelf(out, 'waiting', t('board.flow.waiting'), waiting.value, 'var(--st-block-fg)', waiting.value[0]!.title, true)
  if (someday.value.length)
    pushShelf(out, 'someday', t('board.flow.someday'), someday.value, 'var(--st-backlog-fg)', t('board.flow.someday_hint'), true)
  if (finished.value.length)
    pushShelf(out, 'finished', t('board.flow.finished'), finished.value, 'var(--st-done-fg)', t('board.flow.finished_hint', { n: finished.value.length }), true)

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
  <div class="fl-wrap">
    <template v-for="row in rows" :key="rowKey(row)">
      <!-- ── "Right now" heading ────────────────────────────────────────── -->
      <div v-if="row.k === 'now-head'" class="fl-head">
        <span
          class="w-2 h-2 rounded-full flex-none"
          :style="{ background: props.project.color, boxShadow: `0 0 0 4px color-mix(in oklab, ${props.project.color} 20%, transparent)` }"
        />
        <span class="text-sm font-bold">{{ t('board.flow.now') }}</span>
      </div>

      <!-- ── Nothing started, but the queue is not empty ─────────────────── -->
      <div v-else-if="row.k === 'pick'" class="fl-panel">
        <div class="text-[13.5px] text-muted-foreground mb-2.5">{{ t('board.flow.pick_hint') }}</div>
        <div class="text-[18px] font-bold tracking-tight leading-snug">{{ row.task.title }}</div>
        <div v-if="props.canEdit" class="flex flex-wrap gap-2.5 mt-4">
          <UiButton size="sm" @click="advanceTask(row.task, 'in_progress')">
            <Sparkles :size="15" /> {{ t('board.act.take_now') }}
          </UiButton>
          <UiButton size="sm" variant="ghost" @click="advanceTask(row.task, 'done')">
            <Check :size="15" /> {{ t('board.act.finish') }}
          </UiButton>
        </div>
      </div>

      <!-- ── Nothing anywhere ───────────────────────────────────────────── -->
      <div v-else-if="row.k === 'calm'" class="fl-panel text-center">
        <div class="text-4xl mb-2">{{ props.project.icon }}</div>
        <div class="text-[15.5px] font-bold mb-1.5">{{ t('board.flow.calm_title') }}</div>
        <div class="text-[13.5px] text-muted-foreground leading-relaxed mb-3.5">{{ t('board.flow.calm_body') }}</div>
        <UiButton v-if="props.canEdit" size="sm" variant="secondary" @click="emit('newTask')">
          <Plus :size="15" /> {{ t('today.add_task') }}
        </UiButton>
      </div>

      <!-- ── "Then" heading ─────────────────────────────────────────────── -->
      <div v-else-if="row.k === 'next-head'" class="fl-head fl-head--gap">
        <span class="text-sm font-bold">{{ t('board.flow.next') }}</span>
        <span class="text-[13px] font-semibold text-muted-foreground">{{ next.length }}</span>
        <div class="flex-1" />
        <button v-if="props.canEdit" class="fl-add" @click="emit('newTask')">
          <Plus :size="15" :stroke-width="2.4" /> {{ t('common.add') }}
        </button>
      </div>

      <div v-else-if="row.k === 'next-empty'" class="text-[13.5px] text-muted-foreground px-1 pb-0.5">
        {{ t('board.flow.next_empty') }}
      </div>

      <!-- ── Collapsible shelf header ───────────────────────────────────── -->
      <button
        v-else-if="row.k === 'shelf'"
        class="fl-shelf"
        :aria-expanded="!!shelfOpen[row.id]"
        @click="shelfOpen[row.id] = !shelfOpen[row.id]"
      >
        <span class="w-[7px] h-[7px] rounded-full flex-none" :style="{ background: row.tone }" />
        <span class="text-sm font-bold">{{ row.title }}</span>
        <span class="text-[13px] font-semibold text-muted-foreground">{{ row.count }}</span>
        <span
          v-if="row.hint && !shelfOpen[row.id]"
          class="text-[12.5px] text-muted-foreground font-medium truncate min-w-0"
        >· {{ row.hint }}</span>
        <div class="flex-1" />
        <ChevronDown
          :size="17"
          class="flex-none text-muted-foreground transition-transform duration-200"
          :class="shelfOpen[row.id] ? 'rotate-180' : ''"
        />
      </button>

      <!-- ── Task card ──────────────────────────────────────────────────── -->
      <div
        v-else
        class="fl-card"
        :class="[row.big ? 'fl-card--big' : '', row.muted ? 'fl-card--muted' : '']"
        :style="row.big
          ? { outline: `1.5px solid color-mix(in oklab, ${props.project.color} 45%, transparent)` }
          : undefined"
        @click="emit('openTask', row.task)"
      >
        <UiCheckCircleBtn
          :done="row.task.status === 'done'"
          :size="row.big ? 30 : 24"
          :color="props.project.color"
          :disabled="!props.canEdit"
          @toggle="toggleDone(row.task)"
        />

        <div class="flex-1 min-w-0">
          <div
            class="leading-snug"
            :class="[
              row.big ? 'text-[19px] font-bold tracking-tight' : 'text-[15px] font-semibold',
              row.task.status === 'done' ? 'line-through text-muted-foreground' : '',
              row.task.status === 'skipped' ? 'text-muted-foreground' : '',
            ]"
          >{{ row.task.title }}</div>

          <div v-if="row.big && row.task.description" class="text-sm text-muted-foreground mt-1.5 leading-relaxed">
            {{ row.task.description }}
          </div>

          <div class="flex items-center flex-wrap gap-2.5 mt-2 text-[12.5px] font-semibold text-muted-foreground">
            <span
              v-if="dueLabel(row.task)"
              class="inline-flex items-center gap-1"
              :class="taskOverdue(row.task) ? 'text-destructive' : ''"
            >
              <Clock :size="13" :stroke-width="2.2" />
              {{ dueLabel(row.task) }}<template v-if="row.task.dueTime"> · {{ row.task.dueTime }}</template>
            </span>
            <Flag v-if="row.task.priority === 'high'" :size="13" :stroke-width="2.4" style="color: var(--pr-high)" />
            <span v-for="l in (row.task.labels || []).slice(0, row.big ? 3 : 2)" :key="l">#{{ l }}</span>
          </div>
        </div>

        <button v-if="props.canEdit" class="fl-more" :title="t('board.move.title')" @click.stop="moving = row.task">
          <MoreHorizontal :size="18" />
        </button>
      </div>
    </template>

    <div class="h-7" />

    <BoardMoveSheet
      :can-edit="props.canEdit"
      :task="moving"
      @close="moving = null"
      @open-task="emit('openTask', $event)"
    />
  </div>
</template>

<style scoped>
.fl-wrap {
  width: 100%; max-width: 720px; margin: 0 auto;
  display: flex; flex-direction: column; gap: 8px;
}

.fl-head { display: flex; align-items: center; gap: 9px; padding: 6px 4px 2px; }
.fl-head--gap { padding-top: 18px; }

.fl-panel {
  padding: 20px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
}

.fl-add {
  display: inline-flex; align-items: center; gap: 5px;
  font-size: 13px; font-weight: 600; color: var(--primary);
}

.fl-shelf {
  display: flex; align-items: center; gap: 9px;
  width: 100%; padding: 10px 4px; margin-top: 6px;
  text-align: left;
}

.fl-card {
  display: flex; align-items: flex-start; gap: 13px;
  padding: 14px 16px; border-radius: 15px; cursor: pointer;
  background: var(--card);
  border: 1px solid var(--border);
  transition: border-color .15s, opacity .2s;
}
.fl-card:hover { border-color: var(--input); }

.fl-card--big {
  padding: 18px; border-radius: 18px;
  border-color: transparent;
  box-shadow: var(--shadow-card);
}
.fl-card--big:hover { border-color: transparent; }

.fl-card--muted { opacity: .72; }
.fl-card--muted:hover { opacity: 1; }

.fl-more {
  width: 30px; height: 30px; border-radius: 9px; flex: none;
  display: grid; place-items: center;
  color: var(--muted-foreground);
  transition: background .15s, color .15s;
}
.fl-more:hover { background: var(--secondary); color: var(--foreground); }
</style>
