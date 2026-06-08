<script setup lang="ts">
import { Mic } from '@lucide/vue'

const route = useRoute()
const { t } = useI18n()
const { showVoice } = useAppState()

const tabs = computed(() => [
  { to: '/',         label: t('nav.today'),    icon: 'today'    },
  { to: '/projects', label: t('nav.projects'), icon: 'projects' },
  { to: '/routines', label: t('nav.routines'), icon: 'routines' },
])

function isActive(path: string) {
  if (path === '/') return route.path === '/'
  return route.path.startsWith(path)
}
</script>

<template>
  <!-- Floating mic FAB + bottom nav bar -->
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

      <!-- Nav bar: 4-column grid with center gap for FAB -->
      <nav
        class="grid border-t border-border"
        style="grid-template-columns: 1fr 1fr 76px 1fr;
               background: color-mix(in oklab, var(--card) 92%, transparent);
               backdrop-filter: blur(16px);
               height: var(--nav-height);
               padding: 10px 14px 10px;"
      >
        <!-- Today -->
        <NuxtLink
          :to="tabs[0].to"
          class="flex flex-col items-center justify-center gap-[3px] transition-colors"
          :class="isActive(tabs[0].to) ? 'text-primary' : 'text-muted-foreground'"
        >
          <LayoutNavIcon :name="tabs[0].icon" :active="isActive(tabs[0].to)" />
          <span class="text-[10.5px] font-bold tracking-[0.01em]">{{ tabs[0].label }}</span>
        </NuxtLink>

        <!-- Projects -->
        <NuxtLink
          :to="tabs[1].to"
          class="flex flex-col items-center justify-center gap-[3px] transition-colors"
          :class="isActive(tabs[1].to) ? 'text-primary' : 'text-muted-foreground'"
        >
          <LayoutNavIcon :name="tabs[1].icon" :active="isActive(tabs[1].to)" />
          <span class="text-[10.5px] font-bold tracking-[0.01em]">{{ tabs[1].label }}</span>
        </NuxtLink>

        <!-- Center gap for FAB -->
        <span />

        <!-- Routines -->
        <NuxtLink
          :to="tabs[2].to"
          class="flex flex-col items-center justify-center gap-[3px] transition-colors"
          :class="isActive(tabs[2].to) ? 'text-primary' : 'text-muted-foreground'"
        >
          <LayoutNavIcon :name="tabs[2].icon" :active="isActive(tabs[2].to)" />
          <span class="text-[10.5px] font-bold tracking-[0.01em]">{{ tabs[2].label }}</span>
        </NuxtLink>
      </nav>
    </div>
  </div>
</template>
