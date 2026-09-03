<script setup lang="ts">
import { Settings } from '@lucide/vue'
import { useTasksStore }    from '~/stores/tasks'
import { useRoutinesStore } from '~/stores/routines'
import { useProjectsStore } from '~/stores/projects'
import { useFinanceStore }  from '~/stores/finance'
import { currentMonthKey }  from '~/lib/money'
import type { Task } from '~/types'

const tasksStore    = useTasksStore()
const routinesStore = useRoutinesStore()
const projectsStore = useProjectsStore()
const financeStore  = useFinanceStore()
const { t, locale } = useI18n()
const isDesktop     = useIsDesktop()

// ── Date ─────────────────────────────────────────────────────────────────────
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
  tasksStore.items.filter(t => t.dueDate === todayStr.value && t.status === 'done'),
)

// ── Progress ──────────────────────────────────────────────────────────────────
// Completion only counts toward progress when the routine is still active
// today: a routine that was turned off mid-day keeps its row in the
// completed-today set, and counting it would push completed/(pct) past total.
const rDone     = computed(() => todayRoutines.value.filter(r => completedRoutineIds.value.has(r.id)).length)
const rTotal    = computed(() => todayRoutines.value.length)
const tDone     = computed(() => doneTodayTasks.value.length)
const tOpen     = computed(() => todayTasks.value.length)
const total     = computed(() => rTotal.value + tOpen.value + tDone.value)
const completed = computed(() => rDone.value + tDone.value)
const pct       = computed(() => total.value ? Math.round((completed.value / total.value) * 100) : 0)
// completedToday may outlive today's routine list (deleted/skipped routine),
// so the remaining count must never go negative.
const rLeft     = computed(() => Math.max(0, rTotal.value - rDone.value))

// Overdue (for desktop stat)
const overdueCount = computed(() =>
  tasksStore.items.filter(t => {
    if (!t.dueDate || t.status === 'done' || t.status === 'skipped') return false
    return new Date(t.dueDate + 'T00:00:00') < new Date(new Date().setHours(0, 0, 0, 0))
  }).length,
)

// ── Money (Finance module, optional) ─────────────────────────────────────────
const { navConfig } = useNavConfig()
const { money }     = useCurrency()

const monthKey = computed(() => currentMonthKey())

// Today is a work surface, not an onboarding one: the money line appears only
// once the module is on AND the month actually has entries to summarise.
const showMoney = computed(() =>
  navConfig.value.showFinance && financeStore.forPeriod(monthKey.value).length > 0,
)

const budgetLine = computed(() => {
  const { budgetMinor, budgetedSpentMinor } = financeStore.summaryFor(monthKey.value)
  if (budgetMinor <= 0) return null
  const remaining = budgetMinor - budgetedSpentMinor
  return remaining >= 0
    ? { over: false, text: t('finance.budget_left', { amount: money(remaining), budget: money(budgetMinor) }) }
    : { over: true,  text: t('finance.budget_over', { amount: money(-remaining) }) }
})

// ── Project lookup ────────────────────────────────────────────────────────────
const projById = computed(() =>
  Object.fromEntries(projectsStore.items.map(p => [p.id, p])),
)
function projectFor(task: Task)  { return projById.value[task.projectId] }
function projectEmoji(task: Task) { return projectFor(task)?.icon ?? '📥' }
function projectName(task: Task)  { return projectFor(task)?.name ?? t('projects.inbox') }
function projectColorHex(task: Task) { return projectFor(task)?.color ?? '#94a3b8' }

function fmtDue(task: Task) {
  if (!task.dueDate) return null
  const d = new Date(task.dueDate + 'T00:00:00')
  const today = new Date(); today.setHours(0, 0, 0, 0)
  if (d.getTime() === today.getTime()) return t('common.today')
  return d.toLocaleDateString(localeMap[locale.value] ?? 'en-US', { month: 'short', day: 'numeric' })
}
function isOverdue(task: Task) {
  if (!task.dueDate || task.status === 'done') return false
  return new Date(task.dueDate + 'T00:00:00') < new Date(new Date().setHours(0, 0, 0, 0))
}

function timeLabel(time?: string) {
  if (!time) return ''
  return t(`routine.times.${time}` as any) || time
}

function canToggleTask(task: Task) {
  const p = projectFor(task)
  return !(p?.isShared && p?.sharePermission === 'view')
}
function markTaskDone(task: Task) {
  if (!canToggleTask(task)) return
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
  <!-- ═══════════════════════════════════════════════════════════════
       DESKTOP LAYOUT  (≥ 900px) — DScreen chrome + 2-column body
       ═══════════════════════════════════════════════════════════════ -->
  <div v-if="isDesktop" class="d-screen-wrap">
    <!-- DScreen header -->
    <div class="d-screen-header">
      <div class="d-screen-header-inner" style="max-width: 1320px">
        <div style="flex: 1; min-width: 0;">
          <div class="d-subtitle">{{ greeting }}</div>
          <h1 class="d-title">{{ dateLabel }}</h1>
        </div>
        <button class="d-btn-primary" @click="showVoice = true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>
          </svg>
          {{ t('act.voiceAdd') }}
        </button>
      </div>
    </div>

    <!-- DScreen body -->
    <div class="d-screen-body">
      <div style="max-width: 1320px; margin: 0 auto; width: 100%;">

        <!-- Hero card: progress ring + stats -->
        <div class="d-card" style="display: flex; align-items: center; gap: 26px; padding: 24px; margin-bottom: 18px;">
          <UiProgressRing :value="pct" :size="108" :stroke="11" color="var(--primary)">
            <div style="text-align: center;">
              <div style="font-size: 27px; font-weight: 800; line-height: 1;">
                {{ pct }}<span style="font-size: 14px;">%</span>
              </div>
            </div>
          </UiProgressRing>
          <div style="flex: 1; min-width: 0;">
            <div style="font-size: 19px; font-weight: 700; margin-bottom: 3px;">
              {{ pct === 100 ? t('today.all_done') : total ? t('today.progress_label') : t('today.no_tasks') }}
            </div>
            <div style="font-size: 14.5px; color: var(--muted-foreground); margin-bottom: 16px;">
              <template v-if="total">
                {{ t('today.momentum', { done: completed, total }) }}
                <template v-if="rLeft > 0 || tOpen > 0">
                  · {{ t('today.remaining', { routines: rLeft, tasks: tOpen }) }}
                </template>
              </template>
              <template v-else>
                {{ t('today.add_to_start') }}
              </template>
            </div>
            <!-- 3 mini stats -->
            <div style="display: flex; gap: 12px;">
              <div class="d-stat">
                <div class="d-stat-value">{{ rLeft }}</div>
                <div class="d-stat-label">{{ t('stat.routinesLeft') }}</div>
              </div>
              <div class="d-stat">
                <div class="d-stat-value">{{ tOpen }}</div>
                <div class="d-stat-label">{{ t('stat.tasksDue') }}</div>
              </div>
              <div class="d-stat" :style="overdueCount ? 'color: var(--pr-high)' : ''">
                <div class="d-stat-value" :style="overdueCount ? 'color: var(--pr-high)' : ''">{{ overdueCount }}</div>
                <div class="d-stat-label">{{ t('stat.overdue') }}</div>
              </div>
            </div>
            <!-- Money line (Finance module) -->
            <NuxtLink v-if="showMoney" to="/finance" class="d-money-line">
              <LayoutNavIcon name="finance" :size="16" :stroke-width="2.2" />
              <span class="d-money-label">{{ t('finance.spent_today') }}</span>
              <span class="d-money-value">{{ money(financeStore.spentTodayMinor) }}</span>
              <span
                v-if="budgetLine"
                class="d-money-budget"
                :style="budgetLine.over ? 'color: var(--destructive)' : ''"
              >{{ budgetLine.text }}</span>
            </NuxtLink>
          </div>
        </div>

        <!-- 2-column: tasks (1.5fr) + routines (1fr) -->
        <div style="display: grid; grid-template-columns: 1.5fr 1fr; gap: 18px; align-items: start;">

          <!-- Due today -->
          <section class="d-card" style="padding: 8px 8px 12px;">
            <div style="display: flex; align-items: center; gap: 8px; padding: 14px 16px 12px;">
              <h3 class="d-sec-title">{{ t('today.due_today') }}</h3>
              <span class="d-count-pill">{{ todayTasks.length }}</span>
              <div style="flex: 1;" />
              <button class="d-icon-btn" @click="openNewTask">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 5v14M5 12h14"/>
                </svg>
              </button>
            </div>
            <div v-if="!todayTasks.length && !doneTodayTasks.length" style="padding: 26px 16px; text-align: center; color: var(--muted-foreground); font-size: 14px;">
              {{ t('today.no_tasks') }}
            </div>
            <div v-else style="display: flex; flex-direction: column; gap: 8px; padding: 0 10px 4px;">
              <div
                v-for="task in [...todayTasks, ...doneTodayTasks]"
                :key="task.id"
                class="d-task-row"
                @click="openTask(task)"
              >
                <UiCheckCircleBtn
                  :done="task.status === 'done'"
                  :color="projectColorHex(task)"
                  :size="22"
                  :disabled="!canToggleTask(task)"
                  @toggle="markTaskDone(task)"
                />
                <div style="flex: 1; min-width: 0;">
                  <div
                    style="font-size: 14.5px; font-weight: 600; line-height: 1.35; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;"
                    :style="task.status === 'done' ? 'text-decoration: line-through; color: var(--muted-foreground)' : ''"
                  >{{ task.title }}</div>
                  <div style="display: flex; align-items: center; gap: 9px; margin-top: 3px; flex-wrap: wrap;">
                    <span style="display: inline-flex; align-items: center; gap: 5px; font-size: 12px; font-weight: 600; color: var(--muted-foreground);">
                      <span>{{ projectEmoji(task) }}</span>{{ projectName(task) }}
                    </span>
                    <span
                      v-if="fmtDue(task)"
                      style="display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 600;"
                      :style="isOverdue(task) ? 'color: var(--destructive)' : 'color: var(--muted-foreground)'"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
                      {{ fmtDue(task) }}<template v-if="task.dueTime"> · {{ task.dueTime }}</template>
                    </span>
                  </div>
                </div>
                <svg v-if="task.recurrence" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--muted-foreground)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex: none; opacity: 0.7;">
                  <polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/>
                  <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
                </svg>
                <svg v-if="task.priority === 'high'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--pr-high)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex: none;">
                  <path d="M4 21V4M4 4h11l-1.5 4L15 12H4"/>
                </svg>
              </div>
            </div>
          </section>

          <!-- Routines -->
          <section class="d-card" style="padding: 8px 8px 12px;">
            <div style="display: flex; align-items: center; gap: 8px; padding: 14px 16px 12px;">
              <h3 class="d-sec-title">{{ t('today.routines') }}</h3>
              <span class="d-count-pill">{{ rDone }}/{{ rTotal }}</span>
            </div>
            <div v-if="!todayRoutines.length" style="padding: 26px 16px; text-align: center; color: var(--muted-foreground); font-size: 14px;">
              {{ t('today.no_routines_today') }}
            </div>
            <div v-else style="display: flex; flex-direction: column; gap: 8px; padding: 0 10px 4px;">
              <div
                v-for="r in todayRoutines"
                :key="r.id"
                class="d-routine-row"
                @click="routinesStore.toggleToday(r.id)"
              >
                <UiCheckCircleBtn
                  :done="completedRoutineIds.has(r.id)"
                  :size="22"
                  @toggle="routinesStore.toggleToday(r.id)"
                />
                <div style="flex: 1; min-width: 0;">
                  <div
                    style="font-size: 14.5px; font-weight: 600;"
                    :style="completedRoutineIds.has(r.id) ? 'text-decoration: line-through; color: var(--muted-foreground)' : ''"
                  >{{ r.title }}</div>
                  <div style="font-size: 12px; color: var(--muted-foreground); font-weight: 600; margin-top: 2px;">
                    {{ r.category }}<template v-if="r.preferredTime"> · {{ timeLabel(r.preferredTime) }}</template>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  </div>

  <!-- ═══════════════════════════════════════════════════════════════
       MOBILE LAYOUT  (< 900px) — sticky header + scroll content
       ═══════════════════════════════════════════════════════════════ -->
  <div v-else class="pb-nav">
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
            {{ pct === 100 ? t('today.all_done') : total ? t('today.progress_label') : t('today.no_tasks') }}
          </div>
          <div class="text-[13.5px] text-muted-foreground leading-[1.45]">
            <template v-if="total">
              {{ t('today.momentum', { done: completed, total }) }}
              <template v-if="rLeft > 0 || tOpen > 0">
                · {{ t('today.remaining', { routines: rLeft, tasks: tOpen }) }}
              </template>
            </template>
            <template v-else>
              {{ t('today.add_to_start') }}
            </template>
          </div>
        </div>
      </div>

      <!-- Money line (Finance module) -->
      <NuxtLink
        v-if="showMoney"
        to="/finance"
        class="mt-[13px] flex items-center gap-[11px] px-[15px] py-[13px] rounded-[15px] bg-card border border-border"
        style="box-shadow: var(--shadow-card)"
      >
        <span
          class="w-[30px] h-[30px] rounded-[9px] grid place-items-center flex-none"
          style="background: var(--d-accent-soft); color: var(--primary)"
        >
          <LayoutNavIcon name="finance" :size="18" :stroke-width="2.2" />
        </span>
        <div class="flex-1 min-w-0">
          <div class="text-[14.5px] font-bold">{{ t('finance.spent_today') }}</div>
          <div
            v-if="budgetLine"
            class="text-[11.5px] truncate"
            :class="budgetLine.over ? 'text-destructive' : 'text-muted-foreground'"
          >{{ budgetLine.text }}</div>
        </div>
        <span class="text-[15px] font-extrabold flex-none">{{ money(financeStore.spentTodayMinor) }}</span>
      </NuxtLink>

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
            <div class="text-[14.5px] font-bold">{{ t('today.quick_voice') }}</div>
            <div class="text-[11.5px] opacity-80">{{ t('today.quick_voice_hint') }}</div>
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
            <div class="text-[14.5px] font-bold">{{ t('today.quick_add') }}</div>
            <div class="text-[11.5px] text-muted-foreground">{{ t('act.newTask') }}</div>
          </div>
        </button>
      </div>

      <!-- Routines section -->
      <UiSectionHeader :count="`${rDone}/${rTotal}`" class="mt-[22px] mb-[11px]">
        {{ t('today.routines') }}
      </UiSectionHeader>
      <div v-if="!todayRoutines.length" class="text-[13.5px] text-muted-foreground pb-2">
        {{ t('today.no_routines_today') }}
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
              {{ r.category }}<span v-if="r.preferredTime"> · {{ timeLabel(r.preferredTime) }}</span>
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
            :disabled="!canToggleTask(task)"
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
          <svg v-if="task.recurrence" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--muted-foreground)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="flex-none opacity-70">
            <polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/>
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
          </svg>
          <svg v-if="task.priority === 'high'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--pr-high)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="flex-none">
            <path d="M4 21V4M4 4h11l-1.5 4L15 12H4"/>
          </svg>
        </div>
      </div>

      <div class="h-6" />
    </div>
  </div>

  <!-- Task modal -->
  <ModalsTaskModal
    :show="showTaskModal"
    :task="selectedTask"
    @close="showTaskModal = false"
    @saved="showTaskModal = false"
  />
</template>

<style scoped>
/* ── Desktop DScreen layout ─────────────────────────────────────────── */
.d-screen-wrap {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}
.d-screen-header {
  padding: 26px 38px 0;
  flex-shrink: 0;
}
.d-screen-header-inner {
  margin: 0 auto;
  width: 100%;
  display: flex;
  align-items: flex-end;
  gap: 16px;
}
.d-subtitle {
  font-size: 13px;
  font-weight: 600;
  color: var(--primary);
  letter-spacing: 0.02em;
  margin-bottom: 4px;
}
.d-title {
  margin: 0;
  font-size: 30px;
  font-weight: 800;
  letter-spacing: -0.025em;
  line-height: 1.05;
}
.d-screen-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 22px 38px 44px;
}
.d-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: var(--radius-card, 20px);
  box-shadow: var(--shadow-card);
}
.d-btn-primary {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 18px;
  border-radius: 13px;
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  transition: opacity .15s;
}
.d-btn-primary:hover { opacity: 0.88; }
.d-stat {
  flex: 1;
  padding: 14px 16px;
  border-radius: 14px;
  background: var(--secondary);
  border: 1px solid var(--border);
}
.d-stat-value {
  font-size: 26px;
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1;
  color: var(--foreground);
}
.d-stat-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--muted-foreground);
  margin-top: 6px;
}
.d-sec-title {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--foreground);
}
.d-count-pill {
  font-size: 12px;
  font-weight: 700;
  color: var(--muted-foreground);
  background: var(--secondary);
  border-radius: 99px;
  padding: 2px 9px;
  border: 1px solid var(--border);
}
.d-icon-btn {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  display: grid;
  place-items: center;
  color: var(--muted-foreground);
  background: transparent;
  transition: background .15s, color .15s;
}
.d-icon-btn:hover {
  background: var(--secondary);
  color: var(--foreground);
}
.d-task-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 13px 14px;
  background: var(--card);
  border-radius: 15px;
  border: 1px solid var(--border);
  cursor: pointer;
  transition: border-color .15s;
}
.d-task-row:hover { border-color: var(--input); }
.d-routine-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 11px 13px;
  background: var(--secondary);
  border-radius: 13px;
  border: 1px solid var(--border);
  cursor: pointer;
  transition: border-color .15s;
}
.d-routine-row:hover { border-color: var(--input); }
.d-money-line {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-top: 12px;
  padding: 10px 14px;
  background: var(--secondary);
  border: 1px solid var(--border);
  border-radius: 13px;
  color: var(--muted-foreground);
  transition: border-color .15s;
}
.d-money-line:hover { border-color: var(--input); }
.d-money-label {
  font-size: 13px;
  font-weight: 600;
}
.d-money-value {
  font-size: 15px;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: var(--foreground);
}
.d-money-budget {
  margin-left: auto;
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
