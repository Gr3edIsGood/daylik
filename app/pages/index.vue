<script setup lang="ts">
import { Check, Flame, AlertTriangle, Plus, ChevronRight, Calendar } from '@lucide/vue'
import { useTasksStore }    from '~/stores/tasks'
import { useRoutinesStore } from '~/stores/routines'
import { useProjectsStore } from '~/stores/projects'
import type { Task } from '~/types'
import { PRIORITY_COLORS } from '~/types'

const tasksStore    = useTasksStore()
const routinesStore = useRoutinesStore()
const projectsStore = useProjectsStore()
const { t, locale } = useI18n()

// ── Date ──────────────────────────────────────────────────────────────────────
const todayStr = computed(() => new Date().toISOString().split('T')[0])

const localeMap: Record<string, string> = { en: 'en-US', ru: 'ru-RU' }

const greeting = computed(() => {
  const h = new Date().getHours()
  if (h < 12) return t('today.greeting_morning')
  if (h < 17) return t('today.greeting_afternoon')
  return t('today.greeting_evening')
})

const dateLabel = computed(() =>
  new Date().toLocaleDateString(localeMap[locale.value] ?? 'en-US', { weekday: 'long', month: 'long', day: 'numeric' }),
)

// ── Routines ──────────────────────────────────────────────────────────────────
const todayRoutines      = computed(() => routinesStore.forToday)
const completedRoutineIds = computed(() => routinesStore.completedToday)

// ── Tasks ─────────────────────────────────────────────────────────────────────
const todayTasks = computed(() => tasksStore.dueToday)
const doneTodayTasks = computed(() =>
  tasksStore.items.filter((t) => t.dueDate === todayStr.value && t.status === 'done'),
)

// Top 3 by priority
const topTasks = computed(() => {
  const priorityOrder: Record<string, number> = { high: 0, medium: 1, low: 2 }
  return [...todayTasks.value]
    .sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority])
    .slice(0, 3)
})

// Slipping: open tasks not updated in 5+ days
const slippingTasks = computed(() => {
  const cutoff = Date.now() - 5 * 24 * 60 * 60 * 1000
  return tasksStore.items.filter(
    (t) =>
      !['done', 'skipped'].includes(t.status) &&
      new Date(t.updatedAt).getTime() < cutoff,
  )
})

// ── Progress ──────────────────────────────────────────────────────────────────
const overallProgress = computed(() => {
  const rDone  = completedRoutineIds.value.size
  const rTotal = todayRoutines.value.length
  const tDone  = doneTodayTasks.value.length
  const tTotal = todayTasks.value.length + tDone
  const total  = rTotal + tTotal
  if (!total) return 0
  return (rDone + tDone) / total
})

// ── Helpers ───────────────────────────────────────────────────────────────────
function projectName(id: string) { return projectsStore.byId(id)?.name ?? 'Inbox' }
function projectColor(id: string) { return projectsStore.byId(id)?.color ?? '#64748B' }

function daysSince(dateStr: string) {
  return Math.floor((Date.now() - new Date(dateStr).getTime()) / (1000 * 60 * 60 * 24))
}

function markTaskDone(task: Task) {
  tasksStore.updateStatus(task.id, task.status === 'done' ? 'todo' : 'done')
}

// ── Task modal ────────────────────────────────────────────────────────────────
const showTaskModal  = ref(false)
const selectedTask   = ref<Task | null>(null)

function openNewTask() { selectedTask.value = null; showTaskModal.value = true }
function openTask(task: Task) { selectedTask.value = task; showTaskModal.value = true }
</script>

<template>
  <div class="pb-nav">
    <!-- Header -->
    <div class="sticky top-0 z-30 bg-background/90 backdrop-blur border-b border-border px-4 pt-safe pb-4">
      <div class="flex items-start justify-between">
        <div>
          <p class="text-xs text-muted-foreground">{{ greeting }}</p>
          <h1 class="text-xl font-semibold">{{ dateLabel }}</h1>
        </div>
        <div class="text-right mt-1">
          <div class="text-2xl font-bold text-primary leading-none">
            {{ Math.round(overallProgress * 100) }}<span class="text-base font-medium">%</span>
          </div>
          <p class="text-[10px] text-muted-foreground mt-0.5">{{ t('today.progress_label') }}</p>
        </div>
      </div>
      <UiProgress :model-value="overallProgress * 100" class="mt-3 h-1.5" />
    </div>

    <div class="px-4 py-5 space-y-6">

      <!-- Slipping tasks alert -->
      <div
        v-if="slippingTasks.length"
        class="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-2"
      >
        <div class="flex items-center gap-2">
          <AlertTriangle :size="15" class="text-amber-600 flex-shrink-0" />
          <span class="text-sm font-semibold text-amber-800">
            {{ t('today.slipping', slippingTasks.length) }}
          </span>
        </div>
        <div
          v-for="st in slippingTasks.slice(0, 3)"
          :key="st.id"
          class="flex items-center gap-2 cursor-pointer"
          @click="openTask(st)"
        >
          <span class="w-1.5 h-1.5 rounded-full flex-shrink-0" :style="{ background: PRIORITY_COLORS[st.priority] }" />
          <span class="text-sm text-amber-700 truncate flex-1">{{ st.title }}</span>
          <span class="text-xs text-amber-500 flex-shrink-0">{{ t('today.days_ago', { n: daysSince(st.updatedAt) }) }}</span>
        </div>
        <div v-if="slippingTasks.length > 3" class="text-xs text-amber-600">
          +{{ slippingTasks.length - 3 }} more
        </div>
      </div>

      <!-- Routines -->
      <section>
        <div class="flex items-center justify-between mb-3">
          <h2 class="font-semibold text-sm uppercase tracking-wide text-muted-foreground">{{ t('today.routines') }}</h2>
          <div class="flex items-center gap-3">
            <span class="text-xs text-muted-foreground">
              {{ completedRoutineIds.size }}/{{ todayRoutines.length }}
            </span>
            <NuxtLink to="/routines" class="text-xs text-primary font-medium">{{ t('common.manage') }}</NuxtLink>
          </div>
        </div>

        <div v-if="!todayRoutines.length" class="text-center py-6">
          <p class="text-sm text-muted-foreground mb-3">{{ t('today.no_routines_today') }}</p>
          <NuxtLink to="/routines">
            <UiButton size="sm" variant="outline">{{ t('routines.add') }}</UiButton>
          </NuxtLink>
        </div>

        <div class="space-y-2">
          <div
            v-for="r in todayRoutines"
            :key="r.id"
            class="flex items-center gap-3 px-3 py-2.5 rounded-xl border bg-card cursor-pointer transition-colors active:bg-muted"
            :class="completedRoutineIds.has(r.id) ? 'opacity-50' : ''"
            @click="routinesStore.toggleToday(r.id)"
          >
            <!-- Checkbox -->
            <div
              class="flex-shrink-0 w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors"
              :class="completedRoutineIds.has(r.id)
                ? 'bg-primary border-primary'
                : 'border-border'"
            >
              <Check v-if="completedRoutineIds.has(r.id)" :size="11" class="text-white" :stroke-width="3" />
            </div>

            <span
              class="flex-1 text-sm"
              :class="completedRoutineIds.has(r.id) ? 'line-through text-muted-foreground' : ''"
            >{{ r.title }}</span>

            <span v-if="r.preferredTime" class="text-xs text-muted-foreground">{{ r.preferredTime }}</span>

            <!-- Streak badge -->
            <div
              v-if="routinesStore.streakFor(r.id) >= 2"
              class="flex items-center gap-0.5"
            >
              <Flame :size="13" class="text-orange-500" />
              <span class="text-xs font-semibold text-orange-600">{{ routinesStore.streakFor(r.id) }}</span>
            </div>
          </div>
        </div>
      </section>

      <!-- Tasks due today -->
      <section>
        <div class="flex items-center justify-between mb-3">
          <h2 class="font-semibold text-sm uppercase tracking-wide text-muted-foreground">{{ t('today.due_today') }}</h2>
          <button class="text-xs text-primary font-medium" @click="openNewTask">+ {{ t('common.add') }}</button>
        </div>

        <div v-if="!todayTasks.length && !doneTodayTasks.length" class="text-center py-6">
          <Calendar :size="28" class="text-muted-foreground mx-auto mb-2" />
          <p class="text-sm text-muted-foreground mb-3">{{ t('today.no_tasks') }}</p>
          <UiButton size="sm" variant="outline" @click="openNewTask">{{ t('today.add_task') }}</UiButton>
        </div>

        <div class="space-y-2">
          <div
            v-for="task in [...todayTasks, ...doneTodayTasks]"
            :key="task.id"
            class="flex items-start gap-3 px-3 py-2.5 rounded-xl border bg-card transition-colors"
            :class="task.status === 'done' ? 'opacity-50' : ''"
          >
            <!-- Done toggle -->
            <div
              class="flex-shrink-0 mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center cursor-pointer transition-colors"
              :style="task.status === 'done' ? { background: '#22c55e', borderColor: '#22c55e' } : { borderColor: '#e2e8f0' }"
              @click="markTaskDone(task)"
            >
              <Check v-if="task.status === 'done'" :size="11" class="text-white" :stroke-width="3" />
            </div>

            <div class="flex-1 min-w-0 cursor-pointer" @click="openTask(task)">
              <p
                class="text-sm leading-snug"
                :class="task.status === 'done' ? 'line-through text-muted-foreground' : ''"
              >{{ task.title }}</p>
              <div class="flex items-center gap-2 mt-1">
                <span
                  class="w-2 h-2 rounded-full flex-shrink-0"
                  :style="{ background: PRIORITY_COLORS[task.priority] }"
                />
                <span class="text-xs text-muted-foreground" :style="{ color: projectColor(task.projectId) }">
                  {{ projectName(task.projectId) }}
                </span>
                <span v-if="task.dueTime" class="text-xs text-muted-foreground">{{ task.dueTime }}</span>
              </div>
            </div>

            <ChevronRight :size="14" class="text-muted-foreground mt-1 flex-shrink-0" />
          </div>
        </div>
      </section>

    </div>

    <!-- Task modal -->
    <ModalsTaskModal
      :show="showTaskModal"
      :task="selectedTask"
      @close="showTaskModal = false"
      @saved="showTaskModal = false"
    />
  </div>
</template>
