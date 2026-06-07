<script setup lang="ts">
const route = useRoute()
const { t } = useI18n()

const open = ref(false)

// Hide on auth page
const visible = computed(() => route.path !== '/auth')

function close() {
  open.value = false
}
</script>

<template>
  <Teleport to="body">
    <template v-if="visible">
      <!-- Floating bubble button -->
      <Transition
        enter-active-class="transition-all duration-200 ease-out"
        enter-from-class="opacity-0 scale-75"
        enter-to-class="opacity-100 scale-100"
        leave-active-class="transition-all duration-150 ease-in"
        leave-from-class="opacity-100 scale-100"
        leave-to-class="opacity-0 scale-75"
      >
        <button
          v-if="!open"
          class="fixed z-50 w-14 h-14 rounded-full bg-primary text-primary-foreground shadow-xl flex items-center justify-center hover:bg-primary/90 active:scale-95 transition-transform"
          style="bottom: calc(var(--nav-height) + env(safe-area-inset-bottom) + 16px); right: 16px"
          :title="t('voice.tap_to_speak')"
          @click="open = true"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
            <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
            <line x1="12" y1="19" x2="12" y2="23"/>
            <line x1="8" y1="23" x2="16" y2="23"/>
          </svg>
        </button>
      </Transition>

      <!-- Full-screen overlay -->
      <Transition
        enter-active-class="transition-all duration-300 ease-out"
        enter-from-class="opacity-0 translate-y-full"
        enter-to-class="opacity-100 translate-y-0"
        leave-active-class="transition-all duration-250 ease-in"
        leave-from-class="opacity-100 translate-y-0"
        leave-to-class="opacity-0 translate-y-full"
      >
        <div
          v-if="open"
          class="fixed inset-0 z-50 bg-background flex flex-col"
          style="padding-bottom: calc(env(safe-area-inset-bottom))"
        >
          <!-- Header -->
          <div class="sticky top-0 bg-background/90 backdrop-blur border-b border-border px-4 pt-safe pb-4 flex items-center justify-between">
            <h2 class="text-lg font-semibold">{{ t('voice.title') }}</h2>
            <button
              class="w-8 h-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              @click="close"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          </div>

          <!-- Voice capture content -->
          <div class="flex-1 overflow-y-auto">
            <VoiceCapture @done="close" @cancel="close" />
          </div>
        </div>
      </Transition>
    </template>
  </Teleport>
</template>
