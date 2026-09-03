<script setup lang="ts">
import { Plus, Check, X } from '@lucide/vue'
import { useTasksStore } from '~/stores/tasks'
import type { Project, Task, TaskStatus } from '~/types'

const props = withDefaults(defineProps<{ project: Project; tasks: Task[]; canEdit?: boolean }>(), {
  canEdit: true,
})
const emit  = defineEmits<{ openTask: [task: Task]; newTask: [] }>()

const { t } = useI18n()
const { formatShort, isToday } = useDate()
const store = useTasksStore()

const moving = ref<Task | null>(null)

const TONE: Record<TaskStatus, string> = {
  backlog:     'var(--st-backlog-fg)',
  todo:        'var(--st-todo-fg)',
  in_progress: 'var(--st-prog-fg)',
  blocked:     'var(--st-block-fg)',
  done:        'var(--st-done-fg)',
  skipped:     'var(--st-skip-fg)',
}

// Walking order, not board order: what is behind you, what you stand on, what
// lies ahead. `sort` is stable, so equal ranks keep their arrival order.
const RANK: Record<TaskStatus, number> = {
  done: 0, skipped: 0, in_progress: 1, blocked: 2, todo: 3, backlog: 4,
}

const steps = computed(() => [...props.tasks].sort((a, b) =>
  RANK[a.status] - RANK[b.status]
  || (a.dueDate || 'z').localeCompare(b.dueDate || 'z')))

const currentIdx = computed(() => steps.value.findIndex(s => s.status === 'in_progress'))
const walked     = computed(() => steps.value.filter(s => s.status === 'done' || s.status === 'skipped').length)

function isPassed(task: Task) { return task.status === 'done' || task.status === 'skipped' }

function dueLabel(task: Task) {
  if (!task.dueDate) return null
  return isToday(task.dueDate) ? t('common.today') : formatShort(task.dueDate)
}
function finish(task: Task) {
  if (props.canEdit) store.updateStatus(task.id, 'done')
}
function openMove(task: Task) {
  if (props.canEdit) moving.value = task
}

function stoneStyle(task: Task, current: boolean) {
  const color = props.project.color
  const passed = isPassed(task)
  return {
    width:  current ? '40px' : '26px',
    height: current ? '40px' : '26px',
    background:  passed ? color : current ? 'var(--card)' : 'var(--secondary)',
    borderColor: passed || current ? color : 'var(--input)',
    color:       passed ? 'var(--primary-foreground)' : current ? color : 'var(--muted-foreground)',
    boxShadow:   current ? `0 0 0 6px color-mix(in oklab, ${color} 16%, transparent)` : 'none',
  }
}
</script>

<template>
  <div v-if="!steps.length" class="pt-wrap text-center py-10">
    <!-- ── The trail has not started yet ────────────────────────────────── -->
    <div class="text-4xl mb-3">{{ props.project.icon }}</div>
    <div class="text-base font-bold mb-1.5">{{ t('board.path.empty_title') }}</div>
    <div class="text-[13.5px] text-muted-foreground leading-relaxed mb-4">{{ t('board.path.empty_body') }}</div>
    <UiButton v-if="props.canEdit" @click="emit('newTask')">
      <Plus :size="15" /> {{ t('today.add_task') }}
    </UiButton>
  </div>

  <div v-else class="pt-wrap">
    <div class="text-center text-[13px] font-semibold text-muted-foreground mb-1.5">
      {{ t('board.path.walked', { n: walked, total: steps.length }) }}
    </div>

    <div class="pt-trail">
      <div class="pt-spine" />

      <div
        v-for="(task, i) in steps"
        :key="task.id"
        class="pt-step"
        :class="i % 2 === 0 ? '' : 'pt-step--right'"
      >
        <!-- label side -->
        <div class="pt-side" :class="i % 2 === 0 ? 'justify-end' : 'justify-start'">
          <div
            class="pt-label"
            :class="[
              i === currentIdx ? 'pt-label--current' : '',
              i % 2 === 0 ? 'text-right' : 'text-left',
            ]"
            :style="i === currentIdx
              ? { borderColor: `color-mix(in oklab, ${props.project.color} 45%, transparent)` }
              : undefined"
            @click="emit('openTask', task)"
          >
            <div
              class="leading-snug"
              :class="[
                i === currentIdx ? 'text-base font-bold' : 'text-sm font-semibold',
                isPassed(task) ? 'text-muted-foreground' : '',
                task.status === 'done' ? 'line-through' : '',
              ]"
            >{{ task.title }}</div>

            <div
              class="text-[11.5px] font-semibold mt-1"
              :style="{ color: isPassed(task) ? 'var(--muted-foreground)' : TONE[task.status] }"
            >
              {{ i === currentIdx ? t('board.path.you_are_here') : t(`board.hs.${task.status}`)
              }}<template v-if="dueLabel(task)"> · {{ dueLabel(task) }}</template>
            </div>

            <div
              v-if="i === currentIdx && props.canEdit"
              class="flex gap-2 mt-3"
              :class="i % 2 === 0 ? 'justify-end' : 'justify-start'"
            >
              <UiButton size="sm" @click.stop="finish(task)">
                <Check :size="15" /> {{ t('board.act.finish') }}
              </UiButton>
              <UiButton size="sm" variant="ghost" @click.stop="openMove(task)">
                {{ t('board.path.move_step') }}
              </UiButton>
            </div>
          </div>
        </div>

        <!-- stone -->
        <button
          class="pt-stone"
          :style="stoneStyle(task, i === currentIdx)"
          :title="task.title"
          :disabled="!props.canEdit"
          @click="openMove(task)"
        >
          <Check v-if="task.status === 'done'" :size="14" :stroke-width="3" />
          <X v-else-if="task.status === 'skipped'" :size="14" :stroke-width="3" />
          <span v-else-if="i === currentIdx" class="text-[17px] leading-none">{{ props.project.icon }}</span>
          <span v-else class="text-[11px] font-bold">{{ i + 1 }}</span>
        </button>

        <div class="pt-side" />
      </div>

      <!-- end of trail -->
      <div class="flex justify-center pt-2.5">
        <button v-if="props.canEdit" class="pt-add" @click="emit('newTask')">
          <Plus :size="15" :stroke-width="2.4" /> {{ t('board.path.add_step') }}
        </button>
      </div>
    </div>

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
.pt-wrap { width: 100%; max-width: 620px; margin: 0 auto; }

.pt-trail { position: relative; padding: 10px 0 4px; }

.pt-spine {
  position: absolute; left: 50%; top: 0; bottom: 0; width: 2px;
  transform: translateX(-1px);
  background: repeating-linear-gradient(to bottom, var(--input) 0 6px, transparent 6px 12px);
}

.pt-step {
  display: flex; align-items: center; gap: 12px;
  position: relative; padding: 9px 0;
}
.pt-step--right { flex-direction: row-reverse; }

.pt-side { width: calc(50% - 30px); display: flex; }

.pt-label {
  cursor: pointer; max-width: 100%;
  padding: 8px 10px; border-radius: 14px;
  border: 1px solid transparent;
  transition: background .15s;
}
.pt-label:hover { background: var(--secondary); }

.pt-label--current {
  padding: 13px 15px;
  background: var(--card);
  box-shadow: var(--shadow-card);
}
.pt-label--current:hover { background: var(--card); }

.pt-stone {
  border-radius: 999px; flex: none;
  display: grid; place-items: center;
  border-width: 2px; border-style: solid;
  transition: width .2s, height .2s, background .2s, box-shadow .2s;
}

.pt-add {
  display: inline-flex; align-items: center; gap: 7px;
  padding: 9px 14px; border-radius: 999px;
  border: 1px dashed var(--input);
  background: var(--background);
  font-size: 13px; font-weight: 600; color: var(--muted-foreground);
  transition: color .15s, border-color .15s;
}
.pt-add:hover { color: var(--primary); border-color: var(--primary); }
</style>
