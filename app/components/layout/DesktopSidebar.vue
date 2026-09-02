<script setup lang="ts">
import { useTasksStore }    from '~/stores/tasks'
import { useProjectsStore } from '~/stores/projects'
import { useRoutinesStore } from '~/stores/routines'

const route          = useRoute()
const { t }          = useI18n()
const { showVoice, showSettings, showNewTask } = useAppState()
const { navConfig }  = useNavConfig()
const tasksStore     = useTasksStore()
const projectsStore  = useProjectsStore()
const routinesStore  = useRoutinesStore()

// Badge counts
const dueCount       = computed(() => tasksStore.dueToday?.length ?? 0)
const activeProjects = computed(() => projectsStore.items.filter(p => p.status === 'active').length)
const activeRoutines = computed(() => routinesStore.items.filter(r => r.active).length)

const navItems = computed(() => {
  const items = [
    { path: '/',         icon: 'today',    label: t('nav.today'),    badge: dueCount.value       },
    { path: '/projects', icon: 'projects', label: t('nav.projects'), badge: activeProjects.value },
    { path: '/routines', icon: 'routines', label: t('nav.routines'), badge: activeRoutines.value },
  ]
  if (navConfig.value.showPeople)  items.push({ path: '/people',  icon: 'people',  label: t('nav.people'),  badge: 0 })
  if (navConfig.value.showLibrary) items.push({ path: '/library', icon: 'library', label: t('nav.library'), badge: 0 })
  if (navConfig.value.showFinance) items.push({ path: '/finance', icon: 'finance', label: t('nav.finance'), badge: 0 })
  return items
})

function isActive(path: string) {
  if (path === '/') return route.path === '/'
  return route.path.startsWith(path)
}
</script>

<template>
  <aside class="d-sidebar">
    <!-- Brand -->
    <div class="d-brand">
      <span class="d-brand-icon">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M20 6L9 17l-5-5"/>
        </svg>
      </span>
      <span class="d-brand-name">daylik</span>
    </div>

    <!-- Primary actions -->
    <div class="d-actions">
      <button class="d-btn-primary" @click="showVoice = true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="9" y="3" width="6" height="11" rx="3"/>
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>
        </svg>
        {{ t('act.voiceAdd') }}
      </button>
      <button class="d-btn-surface" @click="showNewTask = true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 5v14M5 12h14"/>
        </svg>
        {{ t('act.newTask') }}
      </button>
    </div>

    <!-- Divider -->
    <div class="d-divider" />

    <!-- Nav items -->
    <nav class="d-nav">
      <NuxtLink
        v-for="item in navItems"
        :key="item.path"
        :to="item.path"
        class="d-nav-item"
        :class="isActive(item.path) ? 'd-nav-item--active' : 'd-nav-item--idle'"
      >
        <LayoutNavIcon :name="item.icon" :active="isActive(item.path)" :size="20" />
        <span class="d-nav-label">{{ item.label }}</span>
        <span
          v-if="item.badge > 0"
          class="d-nav-badge"
          :class="isActive(item.path) ? 'd-nav-badge--active' : 'd-nav-badge--idle'"
        >{{ item.badge }}</span>
      </NuxtLink>
    </nav>

    <!-- Spacer -->
    <div style="flex: 1;" />

    <!-- Settings -->
    <button class="d-settings-btn" @click="showSettings = true">
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/>
        <circle cx="12" cy="12" r="3"/>
      </svg>
      <span style="flex: 1; text-align: left;">{{ t('settings.title') }}</span>
    </button>
  </aside>
</template>

<style scoped>
.d-sidebar {
  width: 252px;
  flex: none;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--card);
  border-right: 1px solid var(--border);
  padding: 20px 14px 16px;
}

/* Brand */
.d-brand {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 2px 6px 18px;
}
.d-brand-icon {
  width: 36px;
  height: 36px;
  border-radius: 11px;
  flex: none;
  background: var(--primary);
  display: grid;
  place-items: center;
  box-shadow: 0 6px 16px color-mix(in oklab, var(--primary) 40%, transparent);
}
.d-brand-name {
  font-size: 21px;
  font-weight: 800;
  letter-spacing: -0.03em;
}

/* Primary actions */
.d-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 16px;
}
.d-btn-primary {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  padding: 12px 18px;
  border-radius: 13px;
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: 15px;
  font-weight: 600;
  transition: opacity .15s;
}
.d-btn-primary:hover { opacity: 0.88; }

.d-btn-surface {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  padding: 12px 18px;
  border-radius: 13px;
  background: var(--card);
  color: var(--foreground);
  border: 1px solid var(--input);
  font-size: 15px;
  font-weight: 600;
  transition: background .15s;
}
.d-btn-surface:hover { background: var(--secondary); }

/* Divider */
.d-divider {
  height: 1px;
  background: var(--border);
  margin: 2px 6px 12px;
}

/* Nav */
.d-nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.d-nav-item {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 12px;
  border-radius: 11px;
  font-size: 14.5px;
  font-weight: 600;
  text-decoration: none;
  transition: background .15s, color .15s;
}
.d-nav-item--active {
  background: var(--accent);
  color: var(--primary);
}
.d-nav-item--idle {
  background: transparent;
  color: var(--muted-foreground);
}
.d-nav-item--idle:hover {
  background: var(--secondary);
}
.d-nav-label { flex: 1; }

.d-nav-badge {
  font-size: 12px;
  font-weight: 700;
  min-width: 22px;
  text-align: center;
  padding: 1px 7px;
  border-radius: 99px;
}
.d-nav-badge--active {
  background: var(--primary);
  color: var(--primary-foreground);
}
.d-nav-badge--idle {
  background: var(--secondary);
  color: var(--muted-foreground);
  border: 1px solid var(--border);
}

/* Settings */
.d-settings-btn {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 12px;
  border-radius: 11px;
  color: var(--muted-foreground);
  font-weight: 600;
  font-size: 14px;
  background: transparent;
  transition: background .15s;
}
.d-settings-btn:hover { background: var(--secondary); }
</style>
