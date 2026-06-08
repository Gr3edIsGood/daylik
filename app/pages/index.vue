<script setup lang="ts">
import { Settings } from '@lucide/vue'
import { useTasksStore }    from '~/stores/tasks'
import { useRoutinesStore } from '~/stores/routines'
import { useProjectsStore } from '~/stores/projects'
import type { Task } from '~/types'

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
const todayRoutines       = computed(() => routinesStore.forToday)
const completedRoutineIds = computed(() => routinesStore.completedToday)

// ── Tasks ─────────────────────────────────────────────────────────────────────
const todayTasks = computed(() =>
  [...tasksStore.dueToday].sort((a, b) => {
    const po: Record<string, number> = { high: 0, medium: 1, low: 2 }
    return (po[a.priority] - po[b.priority]) || (a.dueTime || 'z').localeCompare(b.dueTime || 'z')
  }),
)

const doneTodayTasks = computed(() =>
  tasksStore.items.filter((t) => t.dueDate === todayStr.value && t.status === 'done'),
)

// ── Progress ──────────────────────────────────────────────────────────────────
const rDone    = computed(() => completedRoutineIds.value.size)
const rTotal   = computed(() => todayRoutines.value.length)
const tDone    = computed(() => doneTodayTasks.value.length)
const tOpen    = computed(() => todayTasks.value.length)
const total    = computed(() => rTotal.value + tOpen.value + tDone.value)
const completed = computed(() => rDone.value + tDone.value)
const pct = computed(() => (total.value ? Math.round((completed.value / total.value) * 100) : 0))

// ── Project lookup ────────────────────────────────────────────────────────────
const projById = computed(() =>
  Object.fromEntries(projectsStore.items.map(p => [p.id, p])),
)

function projectFor(task: Task) { return projById.value[task.projectId] }
function projectEmoji(task: Task) { return projectFor(task)?.icon ?? '📥' }
function projectName(task: Task) { return projectFor(task)?.name ?? t('projects.inbox') }
function projectColorHex(task: Task) { return projectFor(task)?.color ?? '#94a3b8' }

function fmtDue(task: Task) {
  if (!task.dueDate) return null
  const d = new Date(task.dueDate + 'T00:00:00')
  const today = new Date(); today.setHours(0,0,0,0)
  if (d.getTime() === today.getTime()) return t('common.today')
  return d.toLocaleDateString(localeMap[locale.value] ?? 'en-US', { month: 'short', day: 'numeric' })
}
function isOverdue(task: Task) {
  if (!task.dueDate || task.status === 'done') return false
  return new Date(task.dueDate + 'T00:00:00') < new Date(new Date().setHours(0,0,0,0))
}

// ── Actions ───────────────────────────────────────────────────────────────────
function markTaskDone(task: Task) {
  tasksStore.updateStatus(task.id, task.status === 'done' ? 'todo' : 'done')
}

// ── Modals ────────────────────────────────────────────────────────────────────
const showTaskModal = ref(false)
const selectedTask  = ref<Task | null>(null)

const { showSettings, showVoice } = useAppState()

function openNewTask() { selectedTask.value = null; showTaskModal.value = true }
function openTask(task: Task) { selectedTask.value = task; showTaskModal.value = true }
</script>

<template>
  <div class="pb-nav">
    <!-- Header -->
    <div
      class="sticky top-0 z-30 px-[18px] flex items-center gap-3"
      style="padding-top: calc(8px + env(safe-area-inset-top)); padding-bottom: 16px;
             background: color-mix(in oklab, var(--background) 92%, transparent);
             backdrop-filter: blur(12px);"
    >
      <div class="flex-1 min-w-0">
        <div class="text-[12.5px] font-semibold text-primary tracking-[0.02em] mb-0.5">{{ greeting }}</div>
        <h1 class="text-[26px] font-extrabold tracking-tight leading-none truncate" style="letter-spacing: -0.02em">
          {{ dateLabel }}
        </h1>
      </div>
      <button
        class="w-[38px] h-[38px] rounded-[11px] grid place-items-center text-muted-foreground transition-colors hover:bg-secondary"
        style="border: 1px solid var(--border)"
        @click="showSettings = true"
      >
        <Settings :size="18" />
      </button>
    </div>

    <div class="px-[18px]">
      <!-- Progress hero card -->
      <div
        class="flex items-center gap-[18px] p-5 rounded-[20px] bg-card border border-border"
        style="box-shadow: var(--shadow-card); animation: pop-in .4s both;"
      >
        <UiProgressRing :value="pct" :size="86" :stroke="9" color="var(--primary)">
          <div class="text-center">
            <div class="text-[22px] font-extrabold leading-none">
              {{ pct }}<span class="text-xs font-medium">%</span>
            </div>
          </div>
        </UiProgressRing>
        <div class="flex-1">
          <div class="text-[16px] font-bold mb-0.5">
            {{ pct === 100 ? '✅ All done!' : total ? t('today.progress_label') : t('today.no_tasks') }}
          </div>
          <div class="text-[13.5px] text-muted-foreground leading-[1.45]">
            <template v-if="total">
              {{ completed }}/{{ total }} · {{ rTotal }} {{ t('today.routines').toLowerCase() }}, {{ tOpen + tDone }} tasks
            </template>
            <template v-else>
              {{ t('today.add_task') }}
            </template>
          </div>
        </div>
      </div>

      <!-- Quick actions -->
      <div class="grid grid-cols-2 gap-[11px] mt-[13px]">
        <button
          class="flex items-center gap-[11px] px-[15px] py-[13px] rounded-[15px] text-left bg-primary text-primary-foreground"
          style="box-shadow: var(--shadow-card)"
          @click="showVoice = true"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="9" y="3" width="6" height="11" rx="3"/>
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>
          </svg>
          <div>
            <div class="text-[14.5px] font-bold">{{ t('voice.title') }}</div>
            <div class="text-[11.5px] opacity-80">{{ t('voice.tap_to_speak') }}</div>
          </div>
        </button>

        <button
          class="flex items-center gap-[11px] px-[15px] py-[13px] rounded-[15px] text-left bg-card border border-border"
          @click="openNewTask"
        >
          <span
            class="w-[30px] h-[30px] rounded-[9px] grid place-items-center flex-none"
            style="background: var(--d-accent-soft); color: var(--primary)"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 5v14M5 12h14"/>
            </svg>
          </span>
          <div>
            <div class="text-[14.5px] font-bold">{{ t('today.add_task') }}</div>
            <div class="text-[11.5px] text-muted-foreground">{{ t('today.due_today') }}</div>
          </div>
        </button>
      </div>

      <!-- Routines section -->
      <UiSectionHeader :count="`${rDone}/${rTotal}`" class="mt-[22px] mb-[11px]">
        {{ t('today.routines') }}
      </UiSectionHeader>

      <div v-if="!todayRoutines.length" class="text-[13.5px] text-muted-foreground pb-2">
        {{ t('today.no_routines_today', 'No routines for today') }}
      </div>
      <div v-else class="flex flex-col gap-2">
        <div
          v-for="r in todayRoutines"
          :key="r.id"
          class="flex items-center gap-3 px-[14px] py-3 bg-card rounded-[14px] border border-border cursor-pointer"
          @click="routinesStore.toggleToday(r.id)"
        >
          <UiCheckCircleBtn
            :done="completedRoutineIds.has(r.id)"
            :size="22"
            @toggle="routinesStore.toggleToday(r.id)"
          />
          <div class="flex-1 min-w-0">
            <div
              class="text-[14.5px] font-semibold"
              :class="completedRoutineIds.has(r.id) ? 'line-through text-muted-foreground' : ''"
            >{{ r.title }}</div>
            <div class="text-xs text-muted-foreground font-semibold mt-0.5">
              {{ r.category }}<span v-if="r.preferredTime"> · {{ r.preferredTime }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Tasks due today section -->
      <UiSectionHeader :count="tOpen + tDone" class="mt-[22px] mb-[11px]" :action-label="t('common.add')" @action="openNewTask">
        {{ t('today.due_today') }}
      </UiSectionHeader>

      <div v-if="!todayTasks.length && !doneTodayTasks.length" class="text-center py-10">
        <div class="text-4xl mb-3">📅</div>
        <p class="text-[13.5px] text-muted-foreground mb-4">{{ t('today.no_tasks') }}</p>
        <UiButton size="sm" variant="outline" @click="openNewTask">{{ t('today.add_task') }}</UiButton>
      </div>

      <div class="flex flex-col gap-2">
        <div
          v-for="task in [...todayTasks, ...doneTodayTasks]"
          :key="task.id"
          class="flex items-center gap-3 px-[14px] py-[13px] bg-card rounded-[15px] border border-border cursor-pointer transition-all"
          @click="openTask(task)"
        >
          <UiCheckCircleBtn
            :done="task.status === 'done'"
            :color="projectColorHex(task)"
            @toggle="markTaskDone(task)"
          />
          <div class="flex-1 min-w-0">
            <div
              class="text-[15px] font-semibold leading-snug truncate"
              :class="task.status === 'done' ? 'line-through text-muted-foreground' : ''"
            >{{ task.title }}</div>
            <div class="flex items-center gap-[9px] mt-1 flex-wrap">
              <span class="inline-flex items-center gap-[5px] text-xs text-muted-foreground font-semibold">
                <span class="text-xs">{{ projectEmoji(task) }}</span>
                {{ projectName(task) }}
              </span>
              <span
                v-if="fmtDue(task)"
                class="inline-flex items-center gap-1 text-xs font-semibold"
                :class="isOverdue(task) ? 'text-destructive' : 'text-muted-foreground'"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>
                </svg>
                {{ fmtDue(task) }}<template v-if="task.dueTime"> · {{ task.dueTime }}</template>
              </span>
            </div>
          </div>
          <!-- Priority flag for high priority -->
          <svg v-if="task.priority === 'high'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--pr-high)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="flex-none">
            <path d="M4 21V4M4 4h11l-1.5 4L15 12H4"/>
          </svg>
        </div>
      </div>

      <div class="h-6" />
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
