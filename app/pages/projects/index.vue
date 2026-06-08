<script setup lang="ts">
import { Plus, MoreHorizontal, RefreshCw, Upload } from '@lucide/vue'
import { useProjectsStore } from '~/stores/projects'
import { useTasksStore }    from '~/stores/tasks'
import type { Project }     from '~/types'
import { PROJECT_COLORS, PROJECT_ICONS } from '~/types'

const projectsStore = useProjectsStore()
const tasksStore    = useTasksStore()
const { t }         = useI18n()

const showModal       = ref(false)
const selectedProject = ref<Project | null>(null)
const activeTab       = ref<'project' | 'retainer'>('project')
const importError     = ref('')
const importing       = ref(false)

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
      // Avoid name clash — append "(imported)" if a project with same name exists
      const exists = projectsStore.items.find(p => p.name.toLowerCase() === proj.name.toLowerCase())
      const name   = exists ? `${proj.name} (imported)` : proj.name
      const created = await projectsStore.add({
        name,
        description:  proj.description,
        color:        proj.color || PROJECT_COLORS[0],
        icon:         proj.icon  || PROJECT_ICONS[0],
        status:       proj.status || 'active',
        type:         proj.type  || 'project',
      })
      for (const task of payload.tasks) {
        await tasksStore.add({
          projectId:   created.id,
          title:       task.title,
          description: task.description,
          status:      task.status   || 'todo',
          priority:    task.priority || 'medium',
          dueDate:     task.dueDate,
          dueTime:     task.dueTime,
          labels:      task.labels   || [],
          notifyTimes: task.notifyTimes || [],
        })
      }
      await navigateTo(`/projects/${created.id}`)
    }
    catch (err: any) {
      importError.value = err.message || 'Import failed'
    }
    finally {
      importing.value = false
    }
  }
  input.click()
}

const openCount  = (id: string) => tasksStore.openByProject(id).length
const doneCount  = (id: string) => tasksStore.completedByProject(id).length
const progress   = (id: string) => {
  const t = openCount(id) + doneCount(id)
  return t ? doneCount(id) / t : 0
}

const statusColor: Record<string, string> = {
  active: '#22c55e', paused: '#f59e0b', completed: '#94a3b8',
}

const displayedProjects = computed(() =>
  projectsStore.items.filter((p) => p.id !== 'inbox' && (p.type ?? 'project') === activeTab.value),
)
const inboxProject = computed(() => projectsStore.items.find((p) => p.id === 'inbox'))
</script>

<template>
  <div class="pb-nav">
    <!-- Header -->
    <div class="sticky top-0 z-30 bg-background/90 backdrop-blur border-b border-border px-4 pt-safe pb-4">
      <div class="flex items-center justify-between mb-3">
        <h1 class="text-xl font-semibold">{{ t('projects.title') }}</h1>
        <div class="flex items-center gap-2">
          <UiButton size="icon-sm" variant="ghost" :disabled="importing" title="Import project from JSON" @click="triggerImport">
            <div v-if="importing" class="spinner w-4 h-4" />
            <Upload v-else :size="16" />
          </UiButton>
          <UiButton size="sm" @click="openCreate">
            <Plus :size="14" /> {{ t('common.new') }}
          </UiButton>
        </div>
      </div>
      <p v-if="importError" class="text-xs text-destructive mb-2">{{ importError }}</p>
      <!-- Tabs: Projects vs Retainers -->
      <UiTabs v-model="activeTab">
        <UiTabsList class="w-full">
          <UiTabsTrigger value="project" class="flex-1">{{ t('projects.tab_projects') }}</UiTabsTrigger>
          <UiTabsTrigger value="retainer" class="flex-1">
            <RefreshCw :size="12" class="mr-1" />{{ t('projects.tab_retainers') }}
          </UiTabsTrigger>
        </UiTabsList>
      </UiTabs>
    </div>

    <div class="px-4 py-5">
      <!-- Inbox (always shown) -->
      <div
        v-if="inboxProject"
        class="flex items-center gap-3 px-3 py-2.5 rounded-xl border bg-card mb-4 cursor-pointer active:bg-muted"
        @click="navigateTo('/projects/inbox')"
      >
        <div class="w-9 h-9 rounded-lg flex items-center justify-center text-lg flex-shrink-0 bg-slate-100">
          📥
        </div>
        <div class="flex-1 min-w-0">
          <p class="font-medium text-sm">{{ t('projects.inbox') }}</p>
          <p class="text-xs text-muted-foreground">{{ openCount('inbox') }} {{ t('projects.open') }}</p>
        </div>
      </div>

      <!-- Empty state -->
      <div v-if="!displayedProjects.length" class="text-center py-12">
        <p class="text-4xl mb-3">{{ activeTab === 'retainer' ? '🔄' : '📂' }}</p>
        <p class="font-semibold mb-1">{{ activeTab === 'retainer' ? t('projects.empty_retainers') : t('projects.empty_projects') }}</p>
        <p class="text-sm text-muted-foreground mb-4">
          {{ activeTab === 'retainer' ? t('projects.empty_hint_retainer') : t('projects.empty_hint_project') }}
        </p>
        <UiButton @click="openCreate">
          {{ activeTab === 'retainer' ? t('projects.create_retainer') : t('projects.create_project') }}
        </UiButton>
      </div>

      <!-- Project / Retainer cards -->
      <div class="space-y-3">
        <div
          v-for="p in displayedProjects"
          :key="p.id"
          class="rounded-xl border bg-card p-4 cursor-pointer active:bg-muted"
          @click="navigateTo(`/projects/${p.id}`)"
        >
          <div class="flex items-center gap-3 mb-3">
            <div
              class="w-10 h-10 rounded-xl flex items-center justify-center text-xl flex-shrink-0"
              :style="{ background: p.color + '22' }"
            >{{ p.icon }}</div>

            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-2">
                <p class="font-semibold truncate">{{ p.name }}</p>
                <span
                  class="w-1.5 h-1.5 rounded-full flex-shrink-0"
                  :style="{ background: statusColor[p.status] }"
                />
              </div>
              <p v-if="p.client" class="text-xs text-muted-foreground">{{ p.client }}</p>
            </div>

            <UiButton
              v-if="p.id !== 'inbox'"
              size="icon-sm"
              variant="ghost"
              class="flex-shrink-0"
              @click="openEdit(p, $event)"
            >
              <MoreHorizontal :size="16" />
            </UiButton>
          </div>

          <UiProgress :model-value="progress(p.id) * 100" class="h-1.5 mb-2" />

          <div class="flex items-center gap-4 text-xs text-muted-foreground">
            <span><strong class="text-foreground">{{ openCount(p.id) }}</strong> {{ t('projects.open') }}</span>
            <span><strong class="text-foreground">{{ doneCount(p.id) }}</strong> {{ t('projects.done') }}</span>
            <span v-if="p.retainerRate" class="ml-auto font-medium text-foreground">
              ${{ p.retainerRate.toLocaleString() }}/{{ p.billingCycle ?? 'mo' }}
            </span>
          </div>
        </div>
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
