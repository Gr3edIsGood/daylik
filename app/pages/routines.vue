<script setup lang="ts">
import { Plus } from '@lucide/vue'
import { useRoutinesStore } from '~/stores/routines'
import type { Routine } from '~/types'

const store     = useRoutinesStore()
const { t }     = useI18n()
const isDesktop = useIsDesktop()

const showModal = ref(false)
const selected  = ref<Routine | null>(null)

function openNew()            { selected.value = null; showModal.value = true }
function openEdit(r: Routine) { selected.value = r; showModal.value = true }

const active = computed(() => store.items.filter(r => r.active))
const paused = computed(() => store.items.filter(r => !r.active))

// Today's completed set (for desktop checkmarks)
const completedToday = computed(() => store.completedToday)

// Day dots for desktop grid cards (mon=M, tue=T … sun=S)
const DAY_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const DAY_SHORT = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
function dayDots(days: string[]) {
  return DAY_ORDER.map((d, i) => ({ on: days.includes(d), label: DAY_SHORT[i] }))
}
</script>

<template>
  <!-- ═══════════════════════════════════════════════════════════
       DESKTOP — DScreen with card grid
       ═══════════════════════════════════════════════════════════ -->
  <template v-if="isDesktop">
    <div class="d-screen-wrap">
      <div class="d-screen-header">
        <div class="d-screen-header-inner" style="max-width: 1060px;">
          <div style="flex: 1; min-width: 0;">
            <div class="d-subtitle">{{ t('routines.activeCount', { n: active.length }) }}</div>
            <h1 class="d-title">{{ t('nav.routines') }}</h1>
          </div>
          <button class="d-btn-primary" @click="openNew">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>
            {{ t('act.newRoutine') }}
          </button>
        </div>
      </div>

      <div class="d-screen-body">
        <div style="max-width: 1060px; margin: 0 auto; width: 100%;">

          <!-- Empty state -->
          <div v-if="!store.items.length" style="text-align: center; padding: 60px 0;">
            <p style="font-size: 48px; margin-bottom: 12px;">🔁</p>
            <p style="font-weight: 700; font-size: 16px; margin-bottom: 6px;">{{ t('routines.empty') }}</p>
            <p style="font-size: 14px; color: var(--muted-foreground); margin-bottom: 18px; max-width: 280px; margin-inline: auto;">{{ t('routines.empty_hint') }}</p>
            <button class="d-btn-primary" style="margin: 0 auto;" @click="openNew">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>
              {{ t('act.newRoutine') }}
            </button>
          </div>

          <!-- Active grid -->
          <div v-if="active.length" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 12px;">
            <div v-for="r in active" :key="r.id" class="d-routine-card" @click="openEdit(r)">
              <div style="flex: 1; min-width: 0;">
                <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 9px;">
                  <span style="font-size: 15.5px; font-weight: 600;">{{ r.title }}</span>
                  <svg v-if="completedToday.has(r.id)" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--st-done-fg)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M20 6L9 17l-5-5"/>
                  </svg>
                </div>
                <div style="display: flex; align-items: center; gap: 10px;">
                  <div style="display: flex; gap: 4px;">
                    <span
                      v-for="(d, i) in dayDots(r.repeatDays)" :key="i"
                      style="width: 19px; height: 19px; border-radius: 99px; display: grid; place-items: center; font-size: 10px; font-weight: 700;"
                      :style="d.on
                        ? 'background: var(--accent); color: var(--primary);'
                        : 'background: transparent; color: var(--muted-foreground); opacity: 0.4;'"
                    >{{ d.label }}</span>
                  </div>
                  <span v-if="r.preferredTime" style="font-size: 12px; color: var(--muted-foreground); font-weight: 600;">· {{ r.preferredTime }}</span>
                </div>
              </div>
              <button class="d-toggle d-toggle--on" @click.stop="store.toggleActive(r.id)">
                <span class="d-toggle-thumb" />
              </button>
            </div>
          </div>

          <!-- Paused section -->
          <template v-if="paused.length">
            <div style="display: flex; align-items: center; gap: 8px; margin: 26px 2px 13px;">
              <h3 style="margin: 0; font-size: 14px; font-weight: 700; letter-spacing: .02em; color: var(--foreground);">{{ t('routines.paused') }}</h3>
              <span style="font-size: 12px; font-weight: 700; color: var(--muted-foreground); background: var(--secondary); border-radius: 99px; padding: 2px 9px; border: 1px solid var(--border);">{{ paused.length }}</span>
            </div>
            <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 12px;">
              <div v-for="r in paused" :key="r.id" class="d-routine-card" style="opacity: 0.7;" @click="openEdit(r)">
                <div style="flex: 1; min-width: 0;">
                  <div style="font-size: 15.5px; font-weight: 600; margin-bottom: 9px;">{{ r.title }}</div>
                  <div style="display: flex; align-items: center; gap: 10px;">
                    <div style="display: flex; gap: 4px;">
                      <span
                        v-for="(d, i) in dayDots(r.repeatDays)" :key="i"
                        style="width: 19px; height: 19px; border-radius: 99px; display: grid; place-items: center; font-size: 10px; font-weight: 700;"
                        :style="d.on
                          ? 'background: var(--input); color: var(--muted-foreground);'
                          : 'background: transparent; color: var(--muted-foreground); opacity: 0.4;'"
                      >{{ d.label }}</span>
                    </div>
                    <span v-if="r.preferredTime" style="font-size: 12px; color: var(--muted-foreground); font-weight: 600;">· {{ r.preferredTime }}</span>
                  </div>
                </div>
                <button class="d-toggle d-toggle--off" @click.stop="store.toggleActive(r.id)">
                  <span class="d-toggle-thumb" />
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>
    </div>

    <ModalsRoutineModal :show="showModal" :routine="selected" @close="showModal = false" @saved="showModal = false" />
  </template>

  <!-- ═══════════════════════════════════════════════════════════
       MOBILE
       ═══════════════════════════════════════════════════════════ -->
  <template v-else>
    <div class="pb-nav">
      <div
        class="sticky top-0 z-30 px-[18px] flex items-center gap-3"
        style="padding-top: calc(8px + env(safe-area-inset-top)); padding-bottom: 16px;
               background: color-mix(in oklab, var(--background) 92%, transparent);
               backdrop-filter: blur(12px);"
      >
        <div class="flex-1">
          <div class="text-[12.5px] font-semibold text-primary tracking-[0.02em] mb-0.5">
            {{ t('routines.activeCount', { n: active.length }) }}
          </div>
          <h1 class="text-[26px] font-extrabold tracking-tight leading-none" style="letter-spacing: -0.02em">
            {{ t('routines.title') }}
          </h1>
        </div>
        <button class="w-9 h-9 rounded-[11px] grid place-items-center text-muted-foreground border border-border" @click="openNew">
          <Plus :size="18" />
        </button>
      </div>

      <div class="px-[18px]">
        <div v-if="!store.items.length" class="text-center py-14 animate-[fade-in_.4s_both]">
          <p class="text-5xl mb-3">🔁</p>
          <p class="font-bold text-base mb-1">{{ t('routines.empty') }}</p>
          <p class="text-sm text-muted-foreground mb-5 max-w-[260px] mx-auto leading-relaxed">{{ t('routines.empty_hint') }}</p>
          <UiButton @click="openNew"><Plus :size="16" class="mr-1" />{{ t('routines.add') }}</UiButton>
        </div>

        <div v-if="active.length" class="flex flex-col gap-[9px]">
          <RoutineRow v-for="r in active" :key="r.id" :routine="r" @click="openEdit(r)" @toggle="store.toggleActive(r.id)" />
        </div>

        <template v-if="paused.length">
          <UiSectionHeader :count="paused.length" class="mt-[22px] mb-[11px]">
            {{ t('routines.paused') }}
          </UiSectionHeader>
          <div class="flex flex-col gap-[9px]">
            <RoutineRow v-for="r in paused" :key="r.id" :routine="r" @click="openEdit(r)" @toggle="store.toggleActive(r.id)" />
          </div>
        </template>
      </div>

      <div class="h-6" />

      <ModalsRoutineModal :show="showModal" :routine="selected" @close="showModal = false" @saved="showModal = false" />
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
  display: flex; align-items: center; gap: 10px; padding: 12px 18px; border-radius: 13px;
  background: var(--primary); color: var(--primary-foreground);
  font-size: 15px; font-weight: 600; white-space: nowrap; flex-shrink: 0; transition: opacity .15s;
}
.d-btn-primary:hover { opacity: 0.88; }
.d-routine-card {
  background: var(--card); border: 1px solid var(--border);
  border-radius: var(--radius-card, 20px); box-shadow: var(--shadow-card);
  display: flex; align-items: center; gap: 14px;
  padding: 16px 18px; cursor: pointer; transition: border-color .15s;
}
.d-routine-card:hover { border-color: var(--input); }
.d-toggle {
  width: 46px; height: 28px; border-radius: 99px; padding: 3px;
  display: flex; align-items: center; flex-shrink: 0; transition: background .2s;
}
.d-toggle--on  { background: var(--primary); justify-content: flex-end; }
.d-toggle--off { background: var(--border); justify-content: flex-start; }
.d-toggle-thumb { width: 22px; height: 22px; border-radius: 99px; background: white; box-shadow: 0 1px 3px rgba(0,0,0,.25); }
</style>
