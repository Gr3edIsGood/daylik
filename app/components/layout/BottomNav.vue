<script setup lang="ts">
import { Mic, Users, BookOpen } from '@lucide/vue'

const route = useRoute()
const { t } = useI18n()
const { showVoice } = useAppState()
const { navConfig } = useNavConfig()

const coreTabs = computed(() => [
  { to: '/',         label: t('nav.today'),    icon: 'today'    },
  { to: '/projects', label: t('nav.projects'), icon: 'projects' },
  { to: '/routines', label: t('nav.routines'), icon: 'routines' },
])

const extraTabs = computed(() => {
  const tabs = []
  if (navConfig.value.showPeople)  tabs.push({ to: '/people',  label: t('nav.people'),  icon: 'people'  })
  if (navConfig.value.showLibrary) tabs.push({ to: '/library', label: t('nav.library'), icon: 'library' })
  if (navConfig.value.showFinance) tabs.push({ to: '/finance', label: t('nav.finance'), icon: 'finance' })
  return tabs
})

// All visible tabs: core + optionals
const allTabs = computed(() => [...coreTabs.value, ...extraTabs.value])

function isActive(path: string) {
  if (path === '/') return route.path === '/'
  return route.path.startsWith(path)
}
</script>

<template>
  <div class="fixed bottom-0 left-0 right-0 z-40" style="padding-bottom: env(safe-area-inset-bottom)">
    <div class="relative">
      <!-- Floating mic FAB centered above nav bar -->
      <button
        aria-label="Voice capture"
        class="absolute left-1/2 -translate-x-1/2 -translate-y-[26px] z-10
               w-[60px] h-[60px] rounded-full bg-primary text-primary-foreground
               grid place-items-center transition-transform active:scale-90"
        style="box-shadow: 0 8px 24px color-mix(in oklab, var(--primary) 50%, transparent), 0 0 0 5px var(--background)"
        @click="showVoice = true"
      >
        <Mic :size="26" />
      </button>

      <!-- Nav bar -->
      <nav
        class="flex items-stretch border-t border-border"
        style="background: color-mix(in oklab, var(--card) 92%, transparent);
               backdrop-filter: blur(16px);
               height: var(--nav-height);"
      >
        <!-- Render all tabs; insert 76px center gap after the 2nd tab -->
        <template v-for="(tab, i) in allTabs" :key="tab.to">
          <!-- FAB gap spacer after 2nd item -->
          <span v-if="i === 2" class="flex-none" style="width: 76px" />

          <NuxtLink
            :to="tab.to"
            class="flex-1 min-w-0 flex flex-col items-center justify-center gap-[3px] px-1 transition-colors"
            :class="isActive(tab.to) ? 'text-primary' : 'text-muted-foreground'"
          >
            <!-- People & Library use Lucide icons; core tabs use NavIcon SVGs -->
            <Users    v-if="tab.icon === 'people'"  :size="23" :stroke-width="isActive(tab.to) ? 2.4 : 2" />
            <BookOpen v-else-if="tab.icon === 'library'" :size="23" :stroke-width="isActive(tab.to) ? 2.4 : 2" />
            <LayoutNavIcon v-else :name="tab.icon" :active="isActive(tab.to)" />
            <span class="text-[10.5px] font-bold tracking-[0.01em] truncate max-w-full">{{ tab.label }}</span>
          </NuxtLink>
        </template>
      </nav>
    </div>
  </div>
</template>
