<script setup lang="ts">
import {usePwa} from "~/composables/usePwa";

const { isOnline, needRefresh, updateBlocked, updating, updateFailed, update, dismissUpdate } = usePwa()
const { t } = useI18n()

const visible = computed(() => !isOnline.value || needRefresh.value)
const updateText = computed(() => {
  if (updateBlocked.value) return t('pwa.update_blocked')
  if (updateFailed.value) return t('pwa.update_failed')
  return t('pwa.update_available')
})
</script>

<template>
  <Transition
    enter-active-class="transition-transform duration-300 ease-out"
    enter-from-class="-translate-y-full"
    enter-to-class="translate-y-0"
    leave-active-class="transition-transform duration-200 ease-in"
    leave-from-class="translate-y-0"
    leave-to-class="-translate-y-full"
  >
    <div
      v-if="visible"
      class="fixed top-0 inset-x-0 z-[100] flex flex-col gap-0 pointer-events-none"
    >
      <!-- Offline banner -->
      <Transition
        enter-active-class="transition-all duration-200"
        enter-from-class="opacity-0 -translate-y-2"
        enter-to-class="opacity-100 translate-y-0"
        leave-active-class="transition-all duration-150"
        leave-from-class="opacity-100 translate-y-0"
        leave-to-class="opacity-0 -translate-y-2"
      >
        <div
          v-if="!isOnline"
          class="pointer-events-auto w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-destructive/95 text-destructive-foreground text-base"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="shrink-0">
            <line x1="1" y1="1" x2="23" y2="23"/>
            <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"/>
            <path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"/>
            <path d="M10.71 5.05A16 16 0 0 1 22.56 9"/>
            <path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88"/>
            <path d="M8.53 16.11a6 6 0 0 1 6.95 0"/>
            <line x1="12" y1="20" x2="12.01" y2="20"/>
          </svg>
          {{ t('pwa.offline') }}
        </div>
      </Transition>

      <!-- Update available banner -->
      <Transition
        enter-active-class="transition-all duration-200"
        enter-from-class="opacity-0 -translate-y-2"
        enter-to-class="opacity-100 translate-y-0"
        leave-active-class="transition-all duration-150"
        leave-from-class="opacity-100 translate-y-0"
        leave-to-class="opacity-0 -translate-y-2"
      >
        <div
          v-if="needRefresh"
          class="pointer-events-auto w-full flex items-center justify-between gap-3 px-4 py-2.5 bg-primary/95 text-primary-foreground text-base"
        >
          <div class="flex items-center gap-2" role="status">
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="shrink-0">
              <polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/>
              <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>
            </svg>
            <span>{{ updateText }}</span>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button
              class="text-xs font-semibold underline-offset-2 hover:underline opacity-80 hover:opacity-100 transition-opacity"
              @click="dismissUpdate"
            >{{ t('common.cancel') }}</button>
            <button
              class="text-xs font-semibold bg-white/20 hover:bg-white/30 rounded-lg px-3 py-1.5 transition-colors"
              :disabled="updating"
              @click="update"
            >{{ updating ? t('pwa.updating') : t('pwa.update_now') }}</button>
          </div>
        </div>
      </Transition>
    </div>
  </Transition>
</template>
