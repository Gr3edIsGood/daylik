<script setup lang="ts">
import { Plus, Upload } from '@lucide/vue'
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

const tab    = ref<'project' | 'retainer'>('project')
const filter = ref<'active' | 'paused' | 'completed' | 'all'>('active')

const tabOptions = computed(() => [
  { value: 'project'  as const, label: t('projects.tab_projects') },
  { value: 'retainer' as const, label: t('projects.tab_retainers') },
])

const filterOptions = computed(() => [
  { value: 'active'    as const, label: t('projects.filter.active')    },
  { value: 'paused'    as const, label: t('projects.filter.paused')    },
  { value: 'completed' as const, label: t('projects.filter.completed') },
  { value: 'all'       as const, label: t('projects.filter.all')       },
])

function openCreate()              { selectedProject.value = null; showModal.value = true }
function openEdit(p: Project)      { selectedProject.value = p; showModal.value = true }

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
        throw new Error(t('projects.import_invalid'))
      }
      const proj   = payload.project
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
    catch (err: any) { importError.value = err.message || t('projects.import_failed') }
    finally { importing.value = false }
  }
  input.click()
}

const openCount = (id: string) => tasksStore.openByProject(id).length
const doneCount = (id: string) => tasksStore.completedByProject(id).length

// The inbox has its own row above the list
const nonInbox = computed(() =>
  projectsStore.items.filter(p => !isInbox(p) && (p.type ?? 'project') === tab.value),
)
const displayedProjects = computed(() => {
  if (filter.value === 'all') return nonInbox.value
  return nonInbox.value.filter(p => p.status === filter.value)
})
const inboxProject = computed(() => projectsStore.items.find(isInbox))
</script>

<template>
  <LayoutPageShell
    :title="t('projects.title')"
    :subtitle="nonInbox.length ? t('projects.count', { n: nonInbox.length }, nonInbox.length) : undefined"
  >
    <template #actions>
      <button class="icon-btn" :disabled="importing" :aria-label="t('projects.import_project')" :title="t('projects.import_project')" @click="triggerImport">
        <span v-if="importing" class="spinner" />
        <Upload v-else :size="20" />
      </button>
      <button class="icon-btn" :aria-label="t('act.newProject')" :title="t('act.newProject')" @click="openCreate">
        <Plus :size="22" />
      </button>
    </template>

    <template #toolbar>
      <div class="tab-strip mt-3">
        <button v-for="opt in tabOptions" :key="opt.value" :aria-pressed="tab === opt.value" @click="tab = opt.value">{{ opt.label }}</button>
      </div>
      <div class="tab-strip">
        <button v-for="opt in filterOptions" :key="opt.value" :aria-pressed="filter === opt.value" @click="filter = opt.value">{{ opt.label }}</button>
      </div>
      <p v-if="importError" role="alert" class="mt-3 text-destructive">{{ importError }}</p>
    </template>

    <ul v-if="inboxProject || displayedProjects.length" class="rows">
      <ProjectRow
        v-if="inboxProject"
        :project="inboxProject"
        :open="openCount(inboxProject.id)"
        :done="doneCount(inboxProject.id)"
      />
      <ProjectRow
        v-for="p in displayedProjects"
        :key="p.id"
        :project="p"
        :open="openCount(p.id)"
        :done="doneCount(p.id)"
        editable
        @edit="openEdit(p)"
      />
    </ul>

    <EmptyState
      v-if="!displayedProjects.length"
      :title="tab === 'retainer' ? t('projects.empty_retainers') : t('projects.empty_projects')"
      :hint="tab === 'retainer' ? t('projects.empty_hint_retainer') : t('projects.empty_hint_project')"
    >
      <UiButton @click="openCreate">{{ tab === 'retainer' ? t('projects.create_retainer') : t('projects.create_project') }}</UiButton>
    </EmptyState>

    <ModalsProjectModal :show="showModal" :project="selectedProject" @close="showModal = false" @saved="showModal = false" />
  </LayoutPageShell>
</template>
