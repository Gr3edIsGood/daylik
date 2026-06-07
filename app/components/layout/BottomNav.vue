<script setup lang="ts">
import { Home, Layers, Users, BookOpen, Settings } from '@lucide/vue'

const emit = defineEmits<{ openSettings: [] }>()
const route = useRoute()
const { t } = useI18n()

const tabs = computed(() => [
  { to: '/',         label: t('nav.today'),    icon: Home     },
  { to: '/projects', label: t('nav.projects'), icon: Layers   },
  { to: '/people',   label: t('nav.people'),   icon: Users    },
  { to: '/library',  label: t('nav.library'),  icon: BookOpen },
])

function isActive(path: string) {
  if (path === '/') return route.path === '/'
  return route.path.startsWith(path)
}
</script>

<template>
  <nav
    class="fixed bottom-0 left-0 right-0 z-40 border-t border-border bg-card/95 backdrop-blur"
    style="padding-bottom: env(safe-area-inset-bottom); height: calc(var(--nav-height) + env(safe-area-inset-bottom))"
  >
    <div class="flex items-stretch h-[var(--nav-height)]">
      <NuxtLink
        v-for="tab in tabs"
        :key="tab.to"
        :to="tab.to"
        class="flex-1 flex flex-col items-center justify-center gap-1 transition-colors"
        :class="isActive(tab.to) ? 'text-primary' : 'text-muted-foreground hover:text-foreground'"
      >
        <component :is="tab.icon" :size="22" :stroke-width="isActive(tab.to) ? 2.2 : 1.8" />
        <span class="text-[10px] font-medium">{{ tab.label }}</span>
      </NuxtLink>

      <!-- Settings -->
      <button
        class="flex-1 flex flex-col items-center justify-center gap-1 text-muted-foreground hover:text-foreground transition-colors"
        @click="emit('openSettings')"
      >
        <Settings :size="22" :stroke-width="1.8" />
        <span class="text-[10px] font-medium">{{ t('settings.title') }}</span>
      </button>
    </div>
  </nav>
</template>
