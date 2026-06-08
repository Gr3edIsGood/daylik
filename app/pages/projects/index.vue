<script setup lang="ts">
import { Plus, MoreHorizontal, Upload } from '@lucide/vue'
import { useProjectsStore } from '~/stores/projects'
import { useTasksStore }    from '~/stores/tasks'
import type { Project }     from '~/types'
import { PROJECT_COLORS, PROJECT_ICONS } from '~/types'

const projectsStore = useProjectsStore()
const tasksStore    = useTasksStore()
const { t }         = useI18n()

const showModal       = ref(false)
const selectedProject = ref<Project | null>(null)
const importError     = ref('')
const importing       = ref(false)

// Status filter: active / paused / completed / all
const filter = ref<'active' | 'paused' | 'completed' | 'all'>('active')

const filterOptions = computed(() => [
  { value: 'active',    label: t('project.statuses.active') },
  { value: 'paused',    label: t('project.statuses.paused') },
  { value: 'completed', label: t('project.statuses.completed') },
  { value: 'all',       label: t('routines.all') },
])

function openCreate()              { selectedProject.value = null; showModal.value = true }
function openEdit(p: Project, e: Event) { e.stopPropagation(); selectedProject.value = p; showModal.value = true }

function triggerImport() {
  const input = document.createElement('input')
  input.type   = 'file'
  input.accept = '.json,application/json'
  input.onchange = async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0]
    if (!file) return
    importError.value = ''
    importing.value   = true
    try {
      const text    = await file.text()
      const payload = JSON.parse(text)
      if (payload.version !== 1 || !payload.project || !Array.isArray(payload.tasks)) {
        throw new Error('Invalid Daylik export file')
      }
      const proj = payload.project
      const exists = projectsStore.items.find(p => p.name.toLowerCase() === proj.name.toLowerCase())
      const name   = exists ? `${proj.name} (imported)` : proj.name
      const created = await projectsStore.add({
        name, description: proj.description,
        color: proj.color || PROJECT_COLORS[0], icon: proj.icon || PROJECT_ICONS[0],
        status: proj.status || 'active', type: proj.type || 'project',
      })
      for (const task of payload.tasks) {
        await tasksStore.add({
          projectId: created.id, title: task.title, description: task.description,
          status: task.status || 'todo', priority: task.priority || 'medium',
          dueDate: task.dueDate, dueTime: task.dueTime,
          labels: task.labels || [], notifyTimes: task.notifyTimes || [],
        })
      }
      await navigateTo(`/projects/${created.id}`)
    }
    catch (err: any) { importError.value = err.message || 'Import failed' }
    finally { importing.value = false }
  }
  input.click()
}

const openCount  = (id: string) => tasksStore.openByProject(id).length
const doneCount  = (id: string) => tasksStore.completedByProject(id).length
const progress   = (id: string) => {
  const tot = openCount(id) + doneCount(id)
  return tot ? doneCount(id) / tot : 0
}

const displayedProjects = computed(() => {
  const nonInbox = projectsStore.items.filter(p => p.id !== 'inbox' && (p.type ?? 'project') === 'project')
  if (filter.value === 'all') return nonInbox
  return nonInbox.filter(p => p.status === filter.value)
})

const inboxProject = computed(() => projectsStore.items.find((p) => p.id === 'inbox'))

// Color from a hex string
function colorHex(color?: string): string {
  if (!color) return '#6b7280'
  if (color.startsWith('#') || color.startsWith('oklch') || color.startsWith('rgb')) return color
  // named project colors from PROJECT_COLORS
  return color
}
</script>

<template>
  <div class="pb-nav">
    <!-- Header -->
    <div
      class="sticky top-0 z-30 px-[18px]"
      style="padding-top: calc(8px + env(safe-area-inset-top)); padding-bottom: 16px;
             background: color-mix(in oklab, var(--background) 92%, transparent);
             backdrop-filter: blur(12px);"
    >
      <div class="flex items-center gap-3 mb-4">
        <div class="flex-1">
          <div class="text-[12.5px] font-semibold text-primary tracking-[0.02em] mb-0.5">
            {{ displayedProjects.length }} {{ t('projects.open').toLowerCase() }}
          </div>
          <h1 class="text-[26px] font-extrabold tracking-tight leading-none" style="letter-spacing: -0.02em">
            {{ t('projects.title') }}
          </h1>
        </div>
        <div class="flex items-center gap-2">
          <button
            class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border transition-colors hover:bg-secondary"
            :disabled="importing"
            :title="t('projects.import_project')"
            @click="triggerImport"
          >
            <div v-if="importing" class="spinner w-4 h-4" />
            <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>
            </svg>
          </button>
          <UiButton size="sm" @click="openCreate">
            <Plus :size="14" /> {{ t('common.new') }}
          </UiButton>
        </div>
      </div>

      <!-- Status filter chips (segmented) -->
      <div class="flex gap-1 p-1 rounded-[13px] bg-secondary border border-border">
        <button
          v-for="opt in filterOptions"
          :key="opt.value"
          class="flex-1 px-2 py-[7px] rounded-[9px] text-[12.5px] font-semibold transition-all"
          :class="filter === opt.value
            ? 'bg-card text-foreground shadow-sm'
            : 'text-muted-foreground'"
          :style="filter === opt.value ? 'box-shadow: var(--shadow-card)' : ''"
          @click="filter = (opt.value as any)"
        >
          {{ opt.label }}
        </button>
      </div>

      <p v-if="importError" class="text-xs text-destructive mt-2">{{ importError }}</p>
    </div>

    <div class="px-[18px] py-3">
      <!-- Inbox card -->
      <div
        v-if="inboxProject"
        class="flex items-center gap-3 px-3 py-[11px] rounded-[15px] border border-border bg-card mb-3 cursor-pointer"
        style="box-shadow: var(--shadow-card)"
        @click="navigateTo('/projects/inbox')"
      >
        <div class="w-[46px] h-[46px] rounded-[14px] flex items-center justify-center text-xl flex-none bg-secondary border border-border">
          📥
        </div>
        <div class="flex-1 min-w-0">
          <p class="font-bold text-[16.5px]">{{ t('projects.inbox') }}</p>
          <p class="text-[12.5px] text-muted-foreground">{{ openCount('inbox') }} {{ t('projects.open') }}</p>
        </div>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-muted-foreground">
          <path d="M9 5l7 7-7 7"/>
        </svg>
      </div>

      <!-- Empty state -->
      <div v-if="!displayedProjects.length" class="text-center py-14 animate-[fade-in_.4s_both]">
        <p class="text-5xl mb-3">🗂️</p>
        <p class="font-bold text-base mb-1">{{ t('projects.empty_projects') }}</p>
        <p class="text-sm text-muted-foreground mb-5 max-w-[260px] mx-auto leading-relaxed">{{ t('projects.empty_hint_project') }}</p>
        <UiButton @click="openCreate"><Plus :size="16" class="mr-1" />{{ t('projects.create_project') }}</UiButton>
      </div>

      <!-- Project cards -->
      <div class="flex flex-col gap-[11px]">
        <button
          v-for="(p, i) in displayedProjects"
          :key="p.id"
          class="text-left p-4 rounded-[20px] bg-card border border-border w-full"
          :style="`box-shadow: var(--shadow-card); animation: pop-in .35s ${i * 0.04}s both`"
          @click="navigateTo(`/projects/${p.id}`)"
        >
          <div class="flex items-center gap-[13px] mb-[14px]">
            <!-- Project badge: emoji on color -->
            <div
              class="w-[46px] h-[46px] rounded-[14px] grid place-items-center text-xl flex-none"
              :style="{
                background: `color-mix(in oklab, ${p.color} 16%, var(--card))`,
                border: `1px solid color-mix(in oklab, ${p.color} 28%, transparent)`
              }"
            >{{ p.icon }}</div>

            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-2">
                <span class="text-[16.5px] font-bold truncate">{{ p.name }}</span>
                <svg v-if="p.status === 'paused'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-muted-foreground flex-none">
                  <rect x="7" y="5" width="3.5" height="14" rx="1"/><rect x="13.5" y="5" width="3.5" height="14" rx="1"/>
                </svg>
              </div>
              <div class="text-[12.5px] text-muted-foreground mt-0.5 truncate">{{ p.description || '—' }}</div>
            </div>

            <div class="flex items-center gap-1">
              <button
                v-if="p.id !== 'inbox'"
                class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border bg-secondary"
                @click="openEdit(p, $event)"
              >
                <MoreHorizontal :size="16" />
              </button>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-muted-foreground">
                <path d="M9 5l7 7-7 7"/>
              </svg>
            </div>
          </div>

          <!-- Progress bar -->
          <div class="flex justify-between text-[12.5px] font-semibold mb-[7px]">
            <span class="text-muted-foreground">
              <strong class="text-foreground">{{ openCount(p.id) }}</strong> {{ t('projects.open') }} ·
              <strong class="text-foreground">{{ doneCount(p.id) }}</strong> {{ t('projects.done') }}
            </span>
            <span :style="{ color: p.color }">{{ Math.round(progress(p.id) * 100) }}%</span>
          </div>
          <div class="h-[6px] rounded-full overflow-hidden" style="background: var(--ring-track)">
            <div
              class="h-full rounded-full"
              :style="{
                width: `${Math.round(progress(p.id) * 100)}%`,
                background: p.color,
                transition: 'width .6s cubic-bezier(.2,.8,.2,1)'
              }"
            />
          </div>
        </button>
      </div>
    </div>

    <ModalsProjectModal
      :show="showModal"
      :project="selectedProject"
      @close="showModal = false"
      @saved="showModal = false"
    />
  </div>
</template>
