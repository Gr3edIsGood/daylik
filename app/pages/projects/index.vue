<script setup lang="ts">
import { Plus, MoreHorizontal } from '@lucide/vue'
import { useProjectsStore } from '~/stores/projects'
import { useTasksStore }    from '~/stores/tasks'
import type { Project }     from '~/types'
import { PROJECT_COLORS, PROJECT_ICONS } from '~/types'

const projectsStore = useProjectsStore()
const tasksStore    = useTasksStore()
const { t }         = useI18n()
const isDesktop     = useIsDesktop()

const showModal       = ref(false)
const selectedProject = ref<Project | null>(null)
const importError     = ref('')
const importing       = ref(false)

const tab    = ref<'project' | 'retainer'>('project')
const filter = ref<'active' | 'paused' | 'completed' | 'all'>('active')

const filterOptions = computed(() => [
  { value: 'active',    label: t('project.statuses.active')    },
  { value: 'paused',    label: t('project.statuses.paused')    },
  { value: 'completed', label: t('project.statuses.completed') },
  { value: 'all',       label: t('routines.all')               },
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
const progress  = (id: string) => {
  const tot = openCount(id) + doneCount(id)
  return tot ? doneCount(id) / tot : 0
}

// Exclude inbox (ID starts with 'inbox-') then filter by current tab type
const nonInbox = computed(() =>
  projectsStore.items.filter(p => !p.id.startsWith('inbox') && (p.type ?? 'project') === tab.value),
)
const displayedProjects = computed(() => {
  if (filter.value === 'all') return nonInbox.value
  return nonInbox.value.filter(p => p.status === filter.value)
})
// Inbox ID is 'inbox-{userId}' — match by name
const inboxProject = computed(() => projectsStore.items.find(p => p.name === 'Inbox' && p.id.startsWith('inbox')))
</script>

<template>
  <!-- ═══════════════════════════════════════════════════════════
       DESKTOP — DScreen with card grid
       ═══════════════════════════════════════════════════════════ -->
  <template v-if="isDesktop">
    <div class="d-screen-wrap">
      <div class="d-screen-header">
        <div class="d-screen-header-inner" style="max-width: 1320px;">
          <div style="flex: 1; min-width: 0;">
            <div class="d-subtitle">{{ t('projects.count', { n: nonInbox.length }) }}</div>
            <h1 class="d-title">{{ t('nav.projects') }}</h1>
          </div>
          <button class="d-btn-surface" :disabled="importing" :title="t('projects.import_project')" @click="triggerImport">
            <div v-if="importing" class="spinner" style="width:16px;height:16px;" />
            <svg v-else width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>
            </svg>
          </button>
          <button class="d-btn-primary" @click="openCreate">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>
            {{ t('act.newProject') }}
          </button>
        </div>
      </div>

      <div class="d-screen-body">
        <div style="max-width: 1320px; margin: 0 auto; width: 100%;">
          <!-- Type + Status filters row -->
          <div style="display: flex; align-items: center; gap: 16px; margin-bottom: 20px; flex-wrap: wrap;">
            <!-- Type tab -->
            <div class="d-segmented" style="max-width: 260px;">
              <button class="d-segmented-btn" :class="tab === 'project' ? 'd-segmented-btn--active' : ''" @click="tab = 'project'">{{ t('projects.tab_projects') }}</button>
              <button class="d-segmented-btn" :class="tab === 'retainer' ? 'd-segmented-btn--active' : ''" @click="tab = 'retainer'">{{ t('projects.tab_retainers') }}</button>
            </div>
            <!-- Status filter -->
            <div class="d-segmented" style="max-width: 420px;">
              <button
                v-for="opt in filterOptions" :key="opt.value"
                class="d-segmented-btn" :class="filter === opt.value ? 'd-segmented-btn--active' : ''"
                @click="filter = (opt.value as any)"
              >{{ opt.label }}</button>
            </div>
          </div>
          <p v-if="importError" style="color: var(--destructive); font-size: 13px; margin-bottom: 12px;">{{ importError }}</p>

          <!-- Inbox card -->
          <div
            v-if="inboxProject"
            class="d-proj-card"
            style="display:flex;align-items:center;gap:13px;margin-bottom:16px;padding:16px 18px;cursor:pointer;"
            @click="navigateTo(`/projects/${inboxProject!.id}`)"
          >
            <div style="width:48px;height:48px;border-radius:14px;display:grid;place-items:center;font-size:22px;flex:none;background:var(--secondary);border:1px solid var(--border)">📥</div>
            <div style="flex:1;min-width:0">
              <div style="font-size:17px;font-weight:700;">{{ t('projects.inbox') }}</div>
              <div style="font-size:13px;color:var(--muted-foreground);margin-top:2px;">{{ openCount(inboxProject!.id) }} {{ t('projects.open') }}</div>
            </div>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color:var(--muted-foreground);flex:none"><path d="M9 5l7 7-7 7"/></svg>
          </div>

          <!-- Empty -->
          <div v-if="!displayedProjects.length" style="text-align: center; padding: 60px 0;">
            <p style="font-size: 48px; margin-bottom: 12px;">🗂️</p>
            <p style="font-weight: 700; font-size: 16px; margin-bottom: 6px;">{{ tab === 'retainer' ? t('projects.empty_retainers') : t('projects.empty_projects') }}</p>
            <p style="font-size: 14px; color: var(--muted-foreground); margin-bottom: 18px; max-width: 280px; margin-inline: auto;">{{ tab === 'retainer' ? t('projects.empty_hint_retainer') : t('projects.empty_hint_project') }}</p>
            <button class="d-btn-primary" style="margin: 0 auto;" @click="openCreate">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>
              {{ t('act.newProject') }}
            </button>
          </div>

          <!-- Card grid -->
          <div v-else style="display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px;">
            <div
              v-for="p in displayedProjects" :key="p.id"
              class="d-proj-card"
              style="cursor:pointer"
              @click="navigateTo(`/projects/${p.id}`)"
            >
              <div style="display: flex; align-items: center; gap: 13px; margin-bottom: 16px;">
                <div
                  style="width: 48px; height: 48px; border-radius: 14px; display: grid; place-items: center; font-size: 22px; flex: none;"
                  :style="{ background: `color-mix(in oklab, ${p.color} 16%, var(--card))`, border: `1px solid color-mix(in oklab, ${p.color} 28%, transparent)` }"
                >{{ p.icon }}</div>
                <div style="flex: 1; min-width: 0;">
                  <div style="display: flex; align-items: center; gap: 8px;">
                    <span style="font-size: 17px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">{{ p.name }}</span>
                    <svg v-if="p.status === 'paused'" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--muted-foreground)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex: none;">
                      <rect x="7" y="5" width="3.5" height="14" rx="1"/><rect x="13.5" y="5" width="3.5" height="14" rx="1"/>
                    </svg>
                  </div>
                  <div style="font-size: 13px; color: var(--muted-foreground); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">{{ p.description || '—' }}</div>
                </div>
                <button
                  class="d-btn-surface"
                  style="width:34px;height:34px;border-radius:10px;flex:none"
                  @click.stop="openEdit(p, $event)"
                >
                  <MoreHorizontal :size="15" />
                </button>
              </div>
              <div style="display: flex; justify-content: space-between; font-size: 13px; font-weight: 600; margin-bottom: 8px;">
                <span style="color: var(--muted-foreground);">
                  <strong style="color: var(--foreground);">{{ openCount(p.id) }}</strong> {{ t('projects.open') }} ·
                  <strong style="color: var(--foreground);">{{ doneCount(p.id) }}</strong> {{ t('projects.done') }}
                </span>
                <span :style="{ color: p.color }">{{ Math.round(progress(p.id) * 100) }}%</span>
              </div>
              <div style="height: 6px; border-radius: 99px; overflow: hidden; background: var(--ring-track);">
                <div style="height: 100%; border-radius: 99px; transition: width .6s cubic-bezier(.2,.8,.2,1);"
                  :style="{ width: Math.round(progress(p.id) * 100) + '%', background: p.color }" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <ModalsProjectModal :show="showModal" :project="selectedProject" @close="showModal = false" @saved="showModal = false" />
  </template>

  <!-- ═══════════════════════════════════════════════════════════
       MOBILE — sticky header + list
       ═══════════════════════════════════════════════════════════ -->
  <template v-else>
    <div class="pb-nav">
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
              :disabled="importing" :title="t('projects.import_project')" @click="triggerImport"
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
        <!-- Type tab -->
        <div class="flex gap-1 p-1 rounded-[13px] bg-secondary border border-border mb-2">
          <button
            class="flex-1 px-2 py-[7px] rounded-[9px] text-[12.5px] font-semibold transition-all"
            :class="tab === 'project' ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground'"
            :style="tab === 'project' ? 'box-shadow: var(--shadow-card)' : ''"
            @click="tab = 'project'"
          >{{ t('projects.tab_projects') }}</button>
          <button
            class="flex-1 px-2 py-[7px] rounded-[9px] text-[12.5px] font-semibold transition-all"
            :class="tab === 'retainer' ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground'"
            :style="tab === 'retainer' ? 'box-shadow: var(--shadow-card)' : ''"
            @click="tab = 'retainer'"
          >{{ t('projects.tab_retainers') }}</button>
        </div>
        <!-- Status filter -->
        <div class="flex gap-1 p-1 rounded-[13px] bg-secondary border border-border">
          <button
            v-for="opt in filterOptions" :key="opt.value"
            class="flex-1 px-2 py-[7px] rounded-[9px] text-[12.5px] font-semibold transition-all"
            :class="filter === opt.value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground'"
            :style="filter === opt.value ? 'box-shadow: var(--shadow-card)' : ''"
            @click="filter = (opt.value as any)"
          >{{ opt.label }}</button>
        </div>
        <p v-if="importError" class="text-xs text-destructive mt-2">{{ importError }}</p>
      </div>

      <div class="px-[18px] py-3">
        <div
          v-if="inboxProject"
          class="flex items-center gap-3 px-3 py-[11px] rounded-[15px] border border-border bg-card mb-3 cursor-pointer"
          style="box-shadow: var(--shadow-card)"
          @click="navigateTo(`/projects/${inboxProject!.id}`)"
        >
          <div class="w-[46px] h-[46px] rounded-[14px] flex items-center justify-center text-xl flex-none bg-secondary border border-border">📥</div>
          <div class="flex-1 min-w-0">
            <p class="font-bold text-[16.5px]">{{ t('projects.inbox') }}</p>
            <p class="text-[12.5px] text-muted-foreground">{{ openCount(inboxProject!.id) }} {{ t('projects.open') }}</p>
          </div>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-muted-foreground"><path d="M9 5l7 7-7 7"/></svg>
        </div>

        <div v-if="!displayedProjects.length" class="text-center py-14 animate-[fade-in_.4s_both]">
          <p class="text-5xl mb-3">🗂️</p>
          <p class="font-bold text-base mb-1">{{ tab === 'retainer' ? t('projects.empty_retainers') : t('projects.empty_projects') }}</p>
          <p class="text-sm text-muted-foreground mb-5 max-w-[260px] mx-auto leading-relaxed">{{ tab === 'retainer' ? t('projects.empty_hint_retainer') : t('projects.empty_hint_project') }}</p>
          <UiButton @click="openCreate"><Plus :size="16" class="mr-1" />{{ tab === 'retainer' ? t('projects.create_retainer') : t('projects.create_project') }}</UiButton>
        </div>

        <div class="flex flex-col gap-[11px]">
          <button
            v-for="(p, i) in displayedProjects" :key="p.id"
            class="text-left p-4 rounded-[20px] bg-card border border-border w-full"
            :style="`box-shadow: var(--shadow-card); animation: pop-in .35s ${i * 0.04}s both`"
            @click="navigateTo(`/projects/${p.id}`)"
          >
            <div class="flex items-center gap-[13px] mb-[14px]">
              <div class="w-[46px] h-[46px] rounded-[14px] grid place-items-center text-xl flex-none"
                :style="{ background: `color-mix(in oklab, ${p.color} 16%, var(--card))`, border: `1px solid color-mix(in oklab, ${p.color} 28%, transparent)` }"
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
                <button v-if="p.id !== 'inbox'" class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border bg-secondary" @click="openEdit(p, $event)">
                  <MoreHorizontal :size="16" />
                </button>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="text-muted-foreground"><path d="M9 5l7 7-7 7"/></svg>
              </div>
            </div>
            <div class="flex justify-between text-[12.5px] font-semibold mb-[7px]">
              <span class="text-muted-foreground">
                <strong class="text-foreground">{{ openCount(p.id) }}</strong> {{ t('projects.open') }} ·
                <strong class="text-foreground">{{ doneCount(p.id) }}</strong> {{ t('projects.done') }}
              </span>
              <span :style="{ color: p.color }">{{ Math.round(progress(p.id) * 100) }}%</span>
            </div>
            <div class="h-[6px] rounded-full overflow-hidden" style="background: var(--ring-track)">
              <div class="h-full rounded-full" :style="{ width: `${Math.round(progress(p.id) * 100)}%`, background: p.color, transition: 'width .6s cubic-bezier(.2,.8,.2,1)' }" />
            </div>
          </button>
        </div>
      </div>

      <ModalsProjectModal :show="showModal" :project="selectedProject" @close="showModal = false" @saved="showModal = false" />
    </div>
  </template>
</template>

<style scoped>
.d-screen-wrap { display: flex; flex-direction: column; height: 100%; overflow: hidden; }
.d-screen-header { padding: 26px 38px 0; flex-shrink: 0; }
.d-screen-header-inner { margin: 0 auto; width: 100%; display: flex; align-items: flex-end; gap: 16px; }
.d-subtitle { font-size: 13px; font-weight: 600; color: var(--primary); letter-spacing: .02em; margin-bottom: 4px; }
.d-title { margin: 0; font-size: 30px; font-weight: 800; letter-spacing: -.025em; line-height: 1.05; }
.d-screen-body { flex: 1; min-height: 0; overflow-y: auto; padding: 22px 38px 44px; }
.d-btn-primary {
  display: flex; align-items: center; gap: 8px; padding: 12px 18px; border-radius: 13px;
  background: var(--primary); color: var(--primary-foreground);
  font-size: 15px; font-weight: 600; white-space: nowrap; flex-shrink: 0; transition: opacity .15s;
}
.d-btn-primary:hover { opacity: 0.88; }
.d-btn-surface {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  width: 42px; height: 42px; border-radius: 13px;
  background: var(--card); color: var(--foreground);
  border: 1px solid var(--input); flex-shrink: 0; transition: background .15s;
}
.d-btn-surface:hover { background: var(--secondary); }
.d-segmented { display: flex; gap: 4px; padding: 4px; background: var(--secondary); border: 1px solid var(--border); border-radius: 13px; }
.d-segmented-btn { flex: 1; padding: 7px 12px; border-radius: 9px; font-size: 12.5px; font-weight: 600; color: var(--muted-foreground); transition: all .15s; white-space: nowrap; }
.d-segmented-btn--active { background: var(--card); color: var(--foreground); box-shadow: var(--shadow-card); }
.d-proj-card {
  background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-card, 20px);
  box-shadow: var(--shadow-card); display: block; text-align: left; padding: 18px;
  cursor: pointer; transition: transform .16s, box-shadow .16s;
}
.d-proj-card:hover { transform: translateY(-2px); box-shadow: var(--shadow-pop); }
</style>
